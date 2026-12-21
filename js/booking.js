import { getShop, getSupabase, formatLusakaDateTime, getLusakaDate, lusakaDateTime, invokeFunction } from './supabase.js';
import { getServicesOrFallback, priceLabel } from './services.js';

const form = document.getElementById('booking-form');
const message = document.getElementById('booking-message');
const serviceSelect = document.getElementById('service');
const barberSelect = document.getElementById('barber');
const dateInput = document.getElementById('date');
const timeSelect = document.getElementById('time');
const submitButton = document.getElementById('submit-booking');
const fallbackWrap = document.getElementById('fallback-wrap');
const fallbackLink = document.getElementById('whatsapp-fallback');
const bookingState = { services: [], barbers: [], shop: null, online: false, management: null, preferences: null };

function setMessage(text, kind = '') {
  message.textContent = text;
  message.className = `form-message${kind ? ` ${kind}` : ''}`;
}

function selectOption(select, value, label) {
  const option = document.createElement('option');
  option.value = value;
  option.textContent = label;
  select.append(option);
  return option;
}

function updateWhatsAppFallback() {
  const service = bookingState.services.find((item) => item.id === serviceSelect.value);
  const date = dateInput.value || 'a date that works for me';
  const time = timeSelect.selectedOptions[0]?.textContent || 'the next available time';
  const text = `Hello High Stars Barbershop! I would like to request an appointment.%0AName: ${encodeURIComponent(document.getElementById('name').value || 'New customer')}%0APhone: ${encodeURIComponent(document.getElementById('phone').value || '')}%0AService: ${encodeURIComponent(service?.name || 'Please advise')}%0ADate: ${encodeURIComponent(date)}%0ATime: ${encodeURIComponent(time)}`;
  fallbackLink.href = `https://wa.me/${bookingState.shop?.owner_phone?.replace(/\D/g, '') || '260975559060'}?text=${text}`;
}

async function loadServices() {
  const result = await getServicesOrFallback();
  bookingState.services = result.services;
  bookingState.online = result.online;
  serviceSelect.replaceChildren(selectOption(serviceSelect, '', 'Choose service'));
  result.services.forEach((service) => {
    selectOption(serviceSelect, service.id, `${service.name} · ${priceLabel(service.price)} · ${service.duration_min} min`);
  });
  const requested = new URLSearchParams(location.search).get('service');
  const match = result.services.find((service) =>
    service.id === requested || requested?.toLowerCase().startsWith(service.name.toLowerCase())
  );
  if (match) serviceSelect.value = match.id;
  if (!result.online) {
    fallbackWrap.hidden = false;
    setMessage('Live services and availability could not be reached. The listed services are a saved fallback; message High Stars to confirm current prices and a time.', 'warning');
  } else {
    try {
      bookingState.shop = await getShop();
      const client = await getSupabase();
      const { data, error } = await client
        .from('barbers')
        .select('id,name')
        .eq('shop_id', bookingState.shop.id)
        .eq('active', true)
        .order('sort_order')
        .order('name');
      if (error) throw error;
      bookingState.barbers = data;
      const { data: { session } } = await client.auth.getSession();
      if (session?.user) {
        const [profileResult, preferencesResult] = await Promise.all([
          client.from('profiles').select('display_name,phone').eq('id', session.user.id).single(),
          client.from('customer_preferences')
            .select('preferred_service_id,preferred_barber_id')
            .eq('shop_id', bookingState.shop.id)
            .eq('customer_id', session.user.id)
            .maybeSingle()
        ]);
        if (profileResult.error) throw profileResult.error;
        if (preferencesResult.error) throw preferencesResult.error;
        bookingState.preferences = preferencesResult.data;
        document.getElementById('name').value = profileResult.data.display_name || '';
        document.getElementById('phone').value = profileResult.data.phone || session.user.phone || '';
        if (!match && bookingState.preferences?.preferred_service_id
          && result.services.some((service) => service.id === bookingState.preferences.preferred_service_id)) {
          serviceSelect.value = bookingState.preferences.preferred_service_id;
        }
      }
    } catch (error) {
      bookingState.online = false;
      fallbackWrap.hidden = false;
      setMessage(error.message || 'Could not load the barber list.', 'error');
    }
  }
  updateBarberOptions();
  if (bookingState.preferences?.preferred_barber_id
    && bookingState.barbers.some((barber) => barber.id === bookingState.preferences.preferred_barber_id)) {
    barberSelect.value = bookingState.preferences.preferred_barber_id;
  }
}

function updateBarberOptions() {
  const previous = barberSelect.value;
  barberSelect.replaceChildren(selectOption(barberSelect, '', 'Any available barber'));
  bookingState.barbers.forEach((barber) => selectOption(barberSelect, barber.id, barber.name));
  if (bookingState.barbers.some((barber) => barber.id === previous)) barberSelect.value = previous;
  barberSelect.disabled = !bookingState.online;
}

async function loadSlots() {
  timeSelect.disabled = true;
  timeSelect.replaceChildren(selectOption(timeSelect, '', 'Checking availability…'));
  fallbackWrap.hidden = true;
  if (!serviceSelect.value || !dateInput.value || !bookingState.online || !bookingState.shop) {
    timeSelect.replaceChildren(selectOption(timeSelect, '', 'Choose a service and date'));
    if (!bookingState.online) fallbackWrap.hidden = false;
    updateWhatsAppFallback();
    return;
  }

  try {
    const client = await getSupabase();
    const { data, error } = await client.rpc('available_slots', {
      p_shop_id: bookingState.shop.id,
      p_date: dateInput.value,
      p_service_id: serviceSelect.value,
      p_barber_id: barberSelect.value || null
    });
    if (error) throw error;
    timeSelect.replaceChildren(selectOption(timeSelect, '', data.length ? 'Choose an available time' : 'No times available'));
    data.forEach((slot) => {
      const option = selectOption(timeSelect, slot.slot_start, formatLusakaDateTime(slot.slot_start, { dateStyle: undefined }));
      option.dataset.barberId = slot.barber_id;
      option.dataset.barberName = slot.barber_name;
      option.dataset.end = slot.slot_end;
    });
    timeSelect.disabled = data.length === 0;
    if (!data.length) {
      setMessage('There are no available times for that date. Please try another day or contact High Stars.', 'warning');
      fallbackWrap.hidden = false;
    } else {
      setMessage('');
    }
  } catch (error) {
    timeSelect.replaceChildren(selectOption(timeSelect, '', 'Live availability unavailable'));
    fallbackWrap.hidden = false;
    setMessage(error.message || 'Could not check availability. You can still request a time on WhatsApp.', 'error');
  }
  updateWhatsAppFallback();
}

function makeCalendarFile(booking, serviceName, barberName) {
  const asIcsDate = (value) => new Date(value).toISOString().replace(/[-:]/g, '').replace(/\.\d{3}/, '');
  const details = `High Stars Barbershop - ${serviceName} with ${barberName}`;
  const content = [
    'BEGIN:VCALENDAR',
    'VERSION:2.0',
    'PRODID:-//High Stars Barbershop//Appointments//EN',
    'BEGIN:VEVENT',
    `UID:${booking.booking_id}@highstarbarbershop.vercel.app`,
    `DTSTAMP:${asIcsDate(new Date())}`,
    `DTSTART:${asIcsDate(booking.starts_at)}`,
    `DTEND:${asIcsDate(booking.ends_at)}`,
    `SUMMARY:${details}`,
    'LOCATION:Mtendere East, Lusaka, Zambia',
    'END:VEVENT',
    'END:VCALENDAR'
  ].join('\r\n');
  return URL.createObjectURL(new Blob([content], { type: 'text/calendar;charset=utf-8' }));
}

async function showManageBooking(token) {
  form.hidden = true;
  const section = document.getElementById('manage-booking');
  section.hidden = false;
  document.getElementById('manage-time').replaceChildren(new Option('Loading booking…', ''));
  try {
    const result = await invokeFunction('manage-guest-booking', { token, action: 'get' });
    bookingState.management = result.booking;
    const booking = result.booking;
    document.getElementById('manage-details').textContent =
      `${booking.service_name} with ${booking.barber_name} · ${formatLusakaDateTime(booking.starts_at)}`;
    const newDate = document.getElementById('manage-date');
    newDate.min = getLusakaDate();
    newDate.max = getLusakaDate(new Date(Date.now() + 90 * 24 * 60 * 60 * 1000));
    newDate.addEventListener('change', () => {
      loadManageSlots().catch((error) => {
        document.getElementById('manage-details').textContent =
          error.message || 'Could not load reschedule times.';
      });
    });
    document.getElementById('manage-time').dataset.loaded = 'true';
    document.getElementById('cancel-booking').addEventListener('click', () => manageGuest(token, 'cancel'));
    document.getElementById('reschedule-booking').addEventListener('click', () => manageGuest(token, 'reschedule'));
  } catch (error) {
    document.getElementById('manage-details').textContent = error.message || 'This link is invalid or has expired.';
  }
}

async function loadManageSlots() {
  const date = document.getElementById('manage-date').value;
  const select = document.getElementById('manage-time');
  select.disabled = true;
  select.replaceChildren(new Option('Choose a date to see times', ''));
  if (!date || !bookingState.management) return;
  const client = await getSupabase();
  const { data, error } = await client.rpc('available_slots', {
    p_shop_id: bookingState.management.shop_id,
    p_date: date,
    p_service_id: bookingState.management.service_id,
    p_barber_id: bookingState.management.barber_id
  });
  if (error) throw error;
  select.replaceChildren(new Option(data.length ? 'Choose an available time' : 'No times available', ''));
  data.forEach((slot) => selectOption(select, slot.slot_start, formatLusakaDateTime(slot.slot_start)));
  select.disabled = data.length === 0;
}

async function manageGuest(token, action) {
  const button = document.getElementById(action === 'cancel' ? 'cancel-booking' : 'reschedule-booking');
  button.disabled = true;
  try {
    const newStart = document.getElementById('manage-time').value;
    const result = await invokeFunction('manage-guest-booking', {
      token,
      action,
      newStart
    });
    document.getElementById('manage-details').textContent = action === 'cancel'
      ? 'Your booking has been cancelled.'
      : `Your new request is saved for ${formatLusakaDateTime(result.booking.starts_at)}. It is pending confirmation.`;
    document.querySelector('#manage-booking .actions').hidden = true;
  } catch (error) {
    document.getElementById('manage-details').textContent = error.message || 'The booking could not be updated.';
    button.disabled = false;
  }
}

async function submitBooking(event) {
  event.preventDefault();
  setMessage('');
  if (!form.reportValidity()) return;
  if (!bookingState.online) {
    fallbackWrap.hidden = false;
    updateWhatsAppFallback();
    setMessage('Online booking is unavailable. Use the WhatsApp link to request your appointment.', 'warning');
    return;
  }

  const selectedTime = timeSelect.selectedOptions[0];
  if (!selectedTime?.value) {
    setMessage('Choose one of the available appointment times.', 'error');
    return;
  }

  const service = bookingState.services.find((item) => item.id === serviceSelect.value);
  const guestName = document.getElementById('name').value.trim();
  const guestPhone = document.getElementById('phone').value.trim();
  if (!/^[+()\d\s-]{7,32}$/.test(guestPhone)) {
    setMessage('Enter a valid phone or WhatsApp number.', 'error');
    return;
  }

  const ownerTab = window.open('about:blank', '_blank');
  submitButton.disabled = true;
  submitButton.textContent = 'Saving request…';
  try {
    const result = await invokeFunction('create-booking', {
      shopId: bookingState.shop.id,
      serviceId: service.id,
      barberId: selectedTime.dataset.barberId,
      startsAt: selectedTime.value,
      name: guestName,
      phone: guestPhone,
      notificationConsent: document.getElementById('notification-consent').checked
    });
    const booking = result.booking;
    const barberName = selectedTime.dataset.barberName;
    const bookingDate = formatLusakaDateTime(booking.starts_at);
    document.getElementById('confirmation-details').textContent =
      `${service.name} · ${bookingDate} · ${barberName}. Your request is pending until High Stars confirms it.`;
    document.getElementById('calendar-link').href = makeCalendarFile(booking, service.name, barberName);
    document.getElementById('manage-link').href = result.managementToken
      ? `booking.html?manage=${encodeURIComponent(result.managementToken)}`
      : 'account.html';
    const ownerMessage = `Hello High Stars Barbershop! A booking request was saved.%0AName: ${encodeURIComponent(guestName)}%0APhone: ${encodeURIComponent(guestPhone)}%0AService: ${encodeURIComponent(service.name)}%0ADate/time: ${encodeURIComponent(bookingDate)}%0ABarber: ${encodeURIComponent(barberName)}%0AStatus: pending confirmation`;
    const whatsappUrl = `https://wa.me/${bookingState.shop.owner_phone.replace(/\D/g, '')}?text=${ownerMessage}`;
    document.getElementById('owner-whatsapp').href = whatsappUrl;
    if (ownerTab) ownerTab.location.href = whatsappUrl;
    form.hidden = true;
    document.getElementById('confirmation').hidden = false;
  } catch (error) {
    if (ownerTab) ownerTab.close();
    setMessage(error.message || 'Your booking could not be saved. Please try WhatsApp.', 'error');
    fallbackWrap.hidden = false;
    updateWhatsAppFallback();
  } finally {
    submitButton.disabled = false;
    submitButton.textContent = 'Request appointment';
  }
}

serviceSelect.addEventListener('change', loadSlots);
barberSelect.addEventListener('change', loadSlots);
dateInput.addEventListener('change', loadSlots);
dateInput.min = getLusakaDate();
dateInput.max = getLusakaDate(new Date(Date.now() + 90 * 24 * 60 * 60 * 1000));
form.addEventListener('submit', submitBooking);
form.addEventListener('input', updateWhatsAppFallback);
loadServices();
const managementToken = new URLSearchParams(location.search).get('manage');
if (managementToken) showManageBooking(managementToken);
