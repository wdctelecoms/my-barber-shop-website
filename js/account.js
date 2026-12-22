import { getShop, getSupabase, formatLusakaDateTime, getLusakaDate } from './supabase.js';
import { priceLabel } from './services.js';

const loginForm = document.getElementById('login-form');
const accountMessage = document.getElementById('account-message');
const methodSelect = document.getElementById('login-method');
const contactInput = document.getElementById('login-contact');
const codeInput = document.getElementById('login-code');
const codeLabel = document.getElementById('code-label');
const loginLabel = document.getElementById('login-label');
const loginButton = document.getElementById('login-submit');
const accountContent = document.getElementById('account-content');
let codeSent = false;
let shop;
let bookingsChannel;
let customerId;

function showMessage(text, kind = '') {
  accountMessage.textContent = text;
  accountMessage.className = `form-message${kind ? ` ${kind}` : ''}`;
}

function updateContactField() {
  const phone = methodSelect.value === 'phone';
  loginLabel.textContent = phone ? 'Phone number' : 'Email address';
  contactInput.type = phone ? 'tel' : 'email';
  contactInput.autocomplete = phone ? 'tel' : 'email';
  contactInput.placeholder = phone ? '+260…' : 'you@example.com';
  if (!codeSent) contactInput.required = true;
}

async function loadCatalog() {
  const client = await getSupabase();
  const { data: services, error: serviceError } = await client
    .from('services')
    .select('id,name,price')
    .eq('shop_id', shop.id)
    .eq('active', true)
    .order('display_order');
  if (serviceError) throw serviceError;
  const { data: barbers, error: barberError } = await client
    .from('barbers')
    .select('id,name')
    .eq('shop_id', shop.id)
    .eq('active', true)
    .order('sort_order');
  if (barberError) throw barberError;

  const servicesSelect = document.getElementById('preferred-service');
  const barberSelect = document.getElementById('preferred-barber');
  servicesSelect.replaceChildren(new Option('No preference', ''));
  services.forEach((service) => {
    servicesSelect.add(new Option(`${service.name} · ${priceLabel(service.price)}`, service.id));
  });
  barberSelect.replaceChildren(new Option('No preference', ''));
  barbers.forEach((barber) => barberSelect.add(new Option(barber.name, barber.id)));
}

function makeBookingCard(booking, upcoming) {
  const card = document.createElement('article');
  card.className = 'card booking-card';
  const title = document.createElement('h3');
  title.textContent = booking.service?.name || 'Appointment';
  const details = document.createElement('p');
  details.textContent = `${formatLusakaDateTime(booking.starts_at)} · ${booking.barber?.name || 'Barber'} · ${booking.status.replace('_', ' ')}`;
  const status = document.createElement('span');
  status.className = `status-badge status-${booking.status}`;
  status.textContent = booking.status.replace('_', ' ');
  card.append(title, details, status);
  if (!upcoming || !['pending', 'confirmed'].includes(booking.status)) return card;

  const actions = document.createElement('div');
  actions.className = 'booking-actions';
  const date = document.createElement('input');
  date.type = 'date';
  date.min = getLusakaDate();
  date.max = getLusakaDate(new Date(Date.now() + 90 * 24 * 60 * 60 * 1000));
  date.setAttribute('aria-label', 'New appointment date');
  const times = document.createElement('select');
  times.disabled = true;
  times.setAttribute('aria-label', 'Available reschedule time');
  times.add(new Option('Choose a date first', ''));
  date.addEventListener('change', async () => {
    times.disabled = true;
    times.replaceChildren(new Option('Checking times…', ''));
    try {
      const client = await getSupabase();
      const { data, error } = await client.rpc('available_slots', {
        p_shop_id: shop.id,
        p_date: date.value,
        p_service_id: booking.service_id,
        p_barber_id: booking.barber_id
      });
      if (error) throw error;
      times.replaceChildren(new Option(data.length ? 'Choose a time' : 'No times available', ''));
      data.forEach((slot) => times.add(new Option(formatLusakaDateTime(slot.slot_start), slot.slot_start)));
      times.disabled = data.length === 0;
    } catch (error) {
      times.replaceChildren(new Option(error.message || 'Could not load times', ''));
    }
  });
  const reschedule = document.createElement('button');
  reschedule.className = 'bookthis';
  reschedule.type = 'button';
  reschedule.textContent = 'Request new time';
  reschedule.addEventListener('click', async () => {
    if (!times.value) {
      showMessage('Choose an available date and time first.', 'warning');
      return;
    }
    reschedule.disabled = true;
    try {
      const client = await getSupabase();
      const { error } = await client.rpc('manage_customer_booking', {
        p_booking_id: booking.id,
        p_action: 'reschedule',
        p_new_start_at: times.value
      });
      if (error) throw error;
      showMessage('Your new time is requested and pending confirmation.', 'success');
      await loadBookings();
    } catch (error) {
      showMessage(error.message || 'Could not reschedule this booking.', 'error');
    } finally {
      reschedule.disabled = false;
    }
  });
  const cancel = document.createElement('button');
  cancel.className = 'text-button';
  cancel.type = 'button';
  cancel.textContent = 'Cancel';
  cancel.addEventListener('click', async () => {
    if (!window.confirm('Cancel this appointment request?')) return;
    cancel.disabled = true;
    try {
      const client = await getSupabase();
      const { error } = await client.rpc('manage_customer_booking', {
        p_booking_id: booking.id,
        p_action: 'cancel'
      });
      if (error) throw error;
      await loadBookings();
    } catch (error) {
      showMessage(error.message || 'Could not cancel this booking.', 'error');
      cancel.disabled = false;
    }
  });
  actions.append(date, times, reschedule, cancel);
  card.append(actions);
  return card;
}

async function loadBookings() {
  const client = await getSupabase();
  const now = new Date().toISOString();
  const columns = 'id,service_id,barber_id,starts_at,ends_at,status,service:services(name),barber:barbers(name)';
  const [upcoming, past] = await Promise.all([
    client.from('bookings').select(columns).gte('starts_at', now).neq('status', 'cancelled').order('starts_at'),
    client.from('bookings').select(columns).lt('starts_at', now).order('starts_at', { ascending: false }).limit(50)
  ]);
  if (upcoming.error) throw upcoming.error;
  if (past.error) throw past.error;
  const upcomingList = document.getElementById('upcoming-bookings');
  const pastList = document.getElementById('past-bookings');
  upcomingList.replaceChildren();
  pastList.replaceChildren();
  if (!upcoming.data.length) upcomingList.textContent = 'No upcoming bookings.';
  if (!past.data.length) pastList.textContent = 'No past bookings yet.';
  upcoming.data.forEach((booking) => upcomingList.append(makeBookingCard(booking, true)));
  past.data.forEach((booking) => pastList.append(makeBookingCard(booking, false)));
}

async function showAccount(user) {
  loginForm.hidden = true;
  accountContent.hidden = false;
  customerId = user.id;
  try {
    const client = await getSupabase();
    const { data: profile, error } = await client
      .from('profiles')
      .select('role,shop_id,display_name,phone')
      .eq('id', user.id)
      .single();
    if (error) throw error;
    if (new URLSearchParams(location.search).get('next') === 'admin.html'
      && profile.role === 'owner'
      && profile.shop_id === shop.id) {
      location.replace('admin.html');
      return;
    }
    await loadCatalog();
    const { data: preferences, error: preferencesError } = await client
      .from('customer_preferences')
      .select('preferred_service_id,preferred_barber_id')
      .eq('shop_id', shop.id)
      .eq('customer_id', user.id)
      .maybeSingle();
    if (preferencesError) throw preferencesError;
    document.getElementById('preferred-service').value = preferences?.preferred_service_id || '';
    document.getElementById('preferred-barber').value = preferences?.preferred_barber_id || '';
    await loadBookings();
    if (bookingsChannel) await client.removeChannel(bookingsChannel);
    bookingsChannel = client.channel(`customer-bookings-${customerId}`)
      .on('postgres_changes', {
        event: '*',
        schema: 'public',
        table: 'bookings',
        filter: `customer_id=eq.${customerId}`
      }, () => {
        loadBookings().catch((loadError) => showMessage(loadError.message, 'error'));
      })
      .subscribe((status) => {
        if (status === 'CHANNEL_ERROR' || status === 'TIMED_OUT') {
          showMessage('Live booking updates are unavailable; refresh to see changes.', 'warning');
        }
      });
  } catch (error) {
    showMessage(error.message || 'Could not load your account.', 'error');
  }
}

methodSelect.addEventListener('change', updateContactField);
methodSelect.addEventListener('change', () => {
  codeSent = false;
  codeInput.hidden = true;
  codeLabel.hidden = true;
  codeInput.required = false;
  loginButton.textContent = 'Send sign-in code';
});
loginForm.addEventListener('submit', async (event) => {
  event.preventDefault();
  showMessage('');
  loginButton.disabled = true;
  try {
    const client = await getSupabase();
    const contact = contactInput.value.trim();
    if (codeSent && methodSelect.value === 'phone') {
      const { error } = await client.auth.verifyOtp({
        [methodSelect.value]: contact,
        token: codeInput.value.trim(),
        type: methodSelect.value === 'phone' ? 'sms' : 'email'
      });
      if (error) throw error;
      codeSent = false;
      const { data } = await client.auth.getUser();
      await showAccount(data.user);
      return;
    }

    const { error } = await client.auth.signInWithOtp({
      [methodSelect.value]: contact,
      options: {
        shouldCreateUser: true,
        emailRedirectTo: location.href
      }
    });
    if (error) throw error;
    if (methodSelect.value === 'phone') {
      codeSent = true;
      codeInput.hidden = false;
      codeLabel.hidden = false;
      codeInput.required = true;
      loginButton.textContent = 'Verify code';
      showMessage(`A one-time code was sent to ${contact}.`, 'success');
    } else {
      loginButton.textContent = 'Resend sign-in link';
      showMessage(`Check ${contact} and open the secure sign-in link.`, 'success');
    }
  } catch (error) {
    showMessage(error.message || 'Sign-in could not be completed.', 'error');
  } finally {
    loginButton.disabled = false;
  }
});

document.getElementById('sign-out').addEventListener('click', async () => {
  const client = await getSupabase();
  const { error } = await client.auth.signOut();
  if (error) showMessage(error.message, 'error');
  else location.reload();
});

document.getElementById('preferences-form').addEventListener('submit', async (event) => {
  event.preventDefault();
  try {
    const client = await getSupabase();
    const { data: userData, error: userError } = await client.auth.getUser();
    if (userError) throw userError;
    const { error } = await client.from('customer_preferences').upsert({
      shop_id: shop.id,
      customer_id: userData.user.id,
      preferred_service_id: document.getElementById('preferred-service').value || null,
      preferred_barber_id: document.getElementById('preferred-barber').value || null
    }, { onConflict: 'shop_id,customer_id' });
    if (error) throw error;
    showMessage('Your preferences have been saved.', 'success');
  } catch (error) {
    showMessage(error.message || 'Could not save your preferences.', 'error');
  }
});

document.getElementById('delete-account').addEventListener('click', async () => {
  if (!window.confirm('Permanently delete your customer account? This cannot be undone.')) return;
  try {
    const client = await getSupabase();
    const { error } = await client.functions.invoke('delete-account', { body: {} });
    if (error) throw error;
    await client.auth.signOut();
    location.href = 'index.html';
  } catch (error) {
    showMessage(error.message || 'Account deletion failed. Please contact High Stars.', 'error');
  }
});

async function start() {
  const client = await getSupabase();
  shop = await getShop();
  const { data: { session }, error } = await client.auth.getSession();
  if (error) throw error;
  if (session?.user) await showAccount(session.user);
  else updateContactField();

  client.auth.onAuthStateChange((_event, sessionState) => {
    if (sessionState?.user && accountContent.hidden) showAccount(sessionState.user);
  });
}

start().catch((error) => showMessage(error.message || 'Account service is unavailable.', 'error'));
