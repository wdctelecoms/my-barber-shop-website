import { getServicesOrFallback, priceLabel } from './services.js';
import { getShop, getSupabase } from './supabase.js';

const container = document.getElementById('service-cards');
const status = document.getElementById('service-status');
const categoryLabels = ['DYE', 'CUT', 'LADIES', 'KIDS', 'COMBO', 'EXPRESS', 'SHAVE', 'SHAVE', 'LINE-UP', 'BOOKING'];

function renderServices(services) {
  container.replaceChildren();
  services.forEach((service, index) => {
    const card = document.createElement('article');
    card.className = 'card';
    if (service.name === 'Booking') {
      card.style.gridColumn = '1 / -1';
      card.style.textAlign = 'center';
    }

    const eyebrow = document.createElement('div');
    eyebrow.className = 'eyebrow';
    eyebrow.textContent = service.name === 'Booking'
      ? 'BOOKING'
      : `${String(index + 1).padStart(2, '0')} / ${categoryLabels[index] || 'SERVICE'}`;
    const heading = document.createElement('h3');
    heading.textContent = service.name;
    const description = document.createElement('p');
    description.textContent = service.description || `${service.duration_min} minute service.`;
    const price = document.createElement('b');
    price.className = 'price';
    price.textContent = priceLabel(service.price);
    const lineBreak = document.createElement('br');
    const link = document.createElement('a');
    link.className = 'bookthis';
    link.href = `booking.html?service=${encodeURIComponent(service.id)}`;
    link.textContent = service.name === 'Booking' ? 'Book Now' : 'Book This';
    card.append(eyebrow, heading, description, price, lineBreak, link);
    container.append(card);
  });
}

async function start() {
  const { services, online } = await getServicesOrFallback();
  renderServices(services);
  if (!online) {
    status.textContent = 'Showing saved service information. Reconnect or contact High Stars to confirm current availability.';
    status.className = 'form-message warning';
    return;
  }

  status.textContent = '';
  const [shop, client] = await Promise.all([getShop(), getSupabase()]);
  client.channel(`public-services-${shop.id}`)
    .on('postgres_changes', {
      event: '*',
      schema: 'public',
      table: 'services',
      filter: `shop_id=eq.${shop.id}`
    }, async () => {
      try {
        const updated = await getServicesOrFallback();
        renderServices(updated.services);
      } catch (error) {
        status.textContent = error.message || 'Services could not be refreshed.';
        status.className = 'form-message error';
      }
    })
    .subscribe();
}

start().catch((error) => {
  status.textContent = error.message || 'Services could not be loaded.';
  status.className = 'form-message error';
});
