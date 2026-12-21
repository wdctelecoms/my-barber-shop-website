import { getShop, getSupabase, formatLusakaDateTime, getLusakaDate, invokeFunction } from './supabase.js';
const adminMessage = document.getElementById('admin-message');
const adminLogin = document.getElementById('admin-login');
const adminContent = document.getElementById('admin-content');
const weekdayNames = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
let client;
let shop;
let services = [];
let barbers = [];
let bookingsChannel;

function showMessage(text, kind = '') {
  adminMessage.textContent = text;
  adminMessage.className = `form-message${kind ? ` ${kind}` : ''}`;
}

function addSelectOptions(select, items, label, value = '') {
  select.replaceChildren(new Option(label, ''));
  items.forEach((item) => select.add(new Option(item.name, item.id)));
  if (items.some((item) => item.id === value)) select.value = value;
}

function dayBounds(date) {
  return {
    start: new Date(`${date}T00:00:00+02:00`).toISOString(),
    end: new Date(new Date(`${date}T00:00:00+02:00`).getTime() + 24 * 60 * 60 * 1000).toISOString()
  };
}

function makeBookingCard(booking) {
  const card = document.createElement('article');
  card.className = 'card booking-card';
  const heading = document.createElement('h3');
  heading.textContent = `${booking.customer_name} · ${booking.service?.name || 'Service'}`;
  const detail = document.createElement('p');
  detail.textContent = `${formatLusakaDateTime(booking.starts_at)} · ${booking.barber?.name || 'Barber'} · ${booking.customer_phone}`;
  const badge = document.createElement('span');
  badge.className = `status-badge status-${booking.status}`;
  badge.textContent = booking.status.replace('_', ' ');
  card.append(heading, detail, badge);
  if (!['pending', 'confirmed', 'in_progress'].includes(booking.status)) return card;

  const actions = document.createElement('div');
  actions.className = 'booking-actions';
  const stateActions = booking.status === 'pending'
    ? [['confirmed', 'Confirm'], ['cancelled', 'Decline']]
    : booking.status === 'confirmed'
      ? [['in_progress', 'Start'], ['completed', 'Complete'], ['no_show', 'No-show']]
      : [['completed', 'Complete'], ['no_show', 'No-show']];
  stateActions.forEach(([status, label]) => {
    const button = document.createElement('button');
    button.type = 'button';
    button.className = label === 'Decline' || label === 'No-show' ? 'text-button' : 'bookthis';
    button.textContent = label;
    button.addEventListener('click', async () => {
      button.disabled = true;
      try {
        const { error } = await client.from('bookings').update({ status }).eq('id', booking.id);
        if (error) throw error;
        await loadToday();
      } catch (error) {
        showMessage(error.message || `Could not ${label.toLowerCase()} booking.`, 'error');
        button.disabled = false;
      }
    });
    actions.append(button);
  });
  card.append(actions);
  return card;
}

async function loadToday() {
  const date = getLusakaDate();
  const bounds = dayBounds(date);
  const { data, error } = await client.from('bookings')
    .select('id,customer_name,customer_phone,starts_at,status,service:services(name),barber:barbers(name)')
    .eq('shop_id', shop.id)
    .gte('starts_at', bounds.start)
    .lt('starts_at', bounds.end)
    .order('starts_at');
  if (error) throw error;
  const list = document.getElementById('today-bookings');
  list.replaceChildren();
  if (!data.length) list.textContent = 'No bookings for today.';
  data.forEach((booking) => list.append(makeBookingCard(booking)));
}

function renderServiceEditor() {
  const wrapper = document.getElementById('service-editor');
  wrapper.replaceChildren();
  services.forEach((service) => {
    const form = document.createElement('form');
    form.className = 'service-editor-row';
    const name = document.createElement('input');
    name.value = service.name;
    name.maxLength = 100;
    name.setAttribute('aria-label', 'Service name');
    const price = document.createElement('input');
    price.type = 'number';
    price.min = '0';
    price.step = '1';
    price.value = service.price;
    price.setAttribute('aria-label', 'Price in Kwacha');
    const duration = document.createElement('input');
    duration.type = 'number';
    duration.min = '5';
    duration.max = '240';
    duration.value = service.duration_min;
    duration.setAttribute('aria-label', 'Duration in minutes');
    const activeLabel = document.createElement('label');
    activeLabel.className = 'checkbox-label';
    const active = document.createElement('input');
    active.type = 'checkbox';
    active.checked = service.active;
    activeLabel.append(active, document.createTextNode('Active'));
    const save = document.createElement('button');
    save.type = 'submit';
    save.className = 'bookthis';
    save.textContent = 'Save';
    form.append(name, price, duration, activeLabel, save);
    form.addEventListener('submit', async (event) => {
      event.preventDefault();
      save.disabled = true;
      try {
        const { error } = await client.from('services').update({
          name: name.value.trim(),
          price: Number(price.value),
          duration_min: Number(duration.value),
          active: active.checked
        }).eq('id', service.id).eq('shop_id', shop.id);
        if (error) throw error;
        await loadCatalog();
        showMessage('Service updated.', 'success');
      } catch (error) {
        showMessage(error.message || 'Could not update service.', 'error');
      } finally {
        save.disabled = false;
      }
    });
    wrapper.append(form);
  });
}

async function loadHours() {
  const { data, error } = await client.from('working_hours')
    .select('id,weekday,opens_at,closes_at,closed')
    .eq('shop_id', shop.id)
    .is('barber_id', null)
    .order('weekday');
  if (error) throw error;
  const rows = new Map(data.map((row) => [row.weekday, row]));
  const editor = document.getElementById('hours-editor');
  editor.replaceChildren();
  weekdayNames.forEach((weekday, index) => {
    const row = rows.get(index);
    const form = document.createElement('form');
    form.className = 'hours-row';
    const label = document.createElement('strong');
    label.textContent = weekday;
    const open = document.createElement('input');
    open.type = 'time';
    open.step = '900';
    open.value = row?.opens_at?.slice(0, 5) || '09:00';
    open.disabled = row?.closed ?? true;
    open.setAttribute('aria-label', `${weekday} opening time`);
    const close = document.createElement('input');
    close.type = 'time';
    close.value = row?.closes_at?.slice(0, 5) || '18:00';
    close.disabled = row?.closed ?? true;
    close.setAttribute('aria-label', `${weekday} closing time`);
    const closedLabel = document.createElement('label');
    closedLabel.className = 'checkbox-label';
    const closed = document.createElement('input');
    closed.type = 'checkbox';
    closed.checked = row?.closed ?? true;
    closedLabel.append(closed, document.createTextNode('Closed'));
    closed.addEventListener('change', () => {
      open.disabled = closed.checked;
      close.disabled = closed.checked;
    });
    const save = document.createElement('button');
    save.type = 'submit';
    save.className = 'bookthis';
    save.textContent = 'Save';
    form.append(label, open, close, closedLabel, save);
    form.addEventListener('submit', async (event) => {
      event.preventDefault();
      if (!closed.checked && close.value <= open.value) {
        showMessage(`Choose a closing time after opening on ${weekday}.`, 'error');
        return;
      }
      save.disabled = true;
      try {
        const values = {
          shop_id: shop.id,
          barber_id: null,
          weekday: index,
          opens_at: closed.checked ? null : open.value,
          closes_at: closed.checked ? null : close.value,
          closed: closed.checked
        };
        const { error: saveError } = row
          ? await client.from('working_hours').update(values).eq('id', row.id)
          : await client.from('working_hours').insert(values);
        if (saveError) throw saveError;
        showMessage(`${weekday} hours saved.`, 'success');
        await loadHours();
      } catch (error) {
        showMessage(error.message || 'Could not save shop hours.', 'error');
      } finally {
        save.disabled = false;
      }
    });
    editor.append(form);
  });
}

async function loadTimeOff() {
  const { data, error } = await client.from('time_off')
    .select('id,barber_id,starts_at,ends_at,reason,barber:barbers(name)')
    .eq('shop_id', shop.id)
    .gte('ends_at', new Date().toISOString())
    .order('starts_at');
  if (error) throw error;
  const list = document.getElementById('time-off-list');
  list.replaceChildren();
  if (!data.length) {
    list.textContent = 'No upcoming days off.';
    return;
  }
  data.forEach((timeOff) => {
    const row = document.createElement('article');
    row.className = 'booking-card';
    const text = document.createElement('p');
    const date = formatLusakaDateTime(timeOff.starts_at, { timeStyle: undefined });
    text.textContent = `${timeOff.barber?.name || 'Entire shop'} · ${date}${timeOff.reason ? ` · ${timeOff.reason}` : ''}`;
    const remove = document.createElement('button');
    remove.type = 'button';
    remove.className = 'text-button';
    remove.textContent = 'Remove';
    remove.addEventListener('click', async () => {
      remove.disabled = true;
      try {
        const { error: deleteError } = await client.from('time_off').delete().eq('id', timeOff.id);
        if (deleteError) throw deleteError;
        await loadTimeOff();
        showMessage('Day off removed.', 'success');
      } catch (deleteError) {
        showMessage(deleteError.message || 'Could not remove this day off.', 'error');
        remove.disabled = false;
      }
    });
    row.append(text, remove);
    list.append(row);
  });
}

async function loadCatalog() {
  const [serviceResult, barberResult] = await Promise.all([
    client.from('services').select('id,name,price,duration_min,active,display_order').eq('shop_id', shop.id).order('display_order'),
    client.from('barbers').select('id,name,active').eq('shop_id', shop.id).order('sort_order')
  ]);
  if (serviceResult.error) throw serviceResult.error;
  if (barberResult.error) throw barberResult.error;
  services = serviceResult.data;
  barbers = barberResult.data;
  renderServiceEditor();
  addSelectOptions(document.getElementById('walk-in-service'), services.filter((service) => service.active), 'Choose service');
  addSelectOptions(document.getElementById('walk-in-barber'), barbers.filter((barber) => barber.active), 'Any available barber');
  addSelectOptions(document.getElementById('time-off-barber'), barbers.filter((barber) => barber.active), 'Entire shop');
  const barberList = document.getElementById('barber-list');
  barberList.replaceChildren();
  if (!barbers.length) barberList.textContent = 'Add your first barber to make times available.';
  barbers.forEach((barber) => {
    const p = document.createElement('p');
    p.textContent = `${barber.name}${barber.active ? '' : ' (inactive)'}`;
    barberList.append(p);
  });
}

async function addBarber(event) {
  event.preventDefault();
  const nameInput = document.getElementById('barber-name');
  const name = nameInput.value.trim();
  if (!name) return;
  try {
    const { data: barber, error } = await client.from('barbers')
      .insert({ shop_id: shop.id, name })
      .select('id')
      .single();
    if (error) throw error;
    const activeServices = services.filter((service) => service.active);
    if (activeServices.length) {
      const { error: mappingError } = await client.from('barber_services').insert(
        activeServices.map((service) => ({
          shop_id: shop.id,
          barber_id: barber.id,
          service_id: service.id
        }))
      );
      if (mappingError) throw mappingError;
    }
    nameInput.value = '';
    await loadCatalog();
    showMessage('Barber added and assigned to all active services.', 'success');
  } catch (error) {
    showMessage(error.message || 'Could not add barber.', 'error');
  }
}

async function addTimeOff(event) {
  event.preventDefault();
  const date = document.getElementById('time-off-date').value;
  const barberId = document.getElementById('time-off-barber').value || null;
  if (!date) return;
  const start = new Date(`${date}T00:00:00+02:00`);
  const end = new Date(start.getTime() + 24 * 60 * 60 * 1000);
  try {
    const { error } = await client.from('time_off').insert({
      shop_id: shop.id,
      barber_id: barberId,
      starts_at: start.toISOString(),
      ends_at: end.toISOString(),
      reason: document.getElementById('time-off-reason').value.trim()
    });
    if (error) throw error;
    showMessage('Day off saved.', 'success');
    await loadTimeOff();
  } catch (error) {
    showMessage(error.message || 'Could not save this day off.', 'error');
  }
}

async function addWalkIn(event) {
  event.preventDefault();
  try {
    const result = await invokeFunction('create-booking', {
      shopId: shop.id,
      serviceId: document.getElementById('walk-in-service').value,
      barberId: document.getElementById('walk-in-barber').value || null,
      name: document.getElementById('walk-in-name').value.trim(),
      phone: document.getElementById('walk-in-phone').value.trim(),
      notificationConsent: false,
      manual: true,
      walkInNow: true
    });
    showMessage(`Walk-in added for ${formatLusakaDateTime(result.booking.starts_at)}.`, 'success');
    event.target.reset();
    await loadToday();
  } catch (error) {
    showMessage(error.message || 'Could not add walk-in.', 'error');
  }
}

async function start() {
  client = await getSupabase();
  shop = await getShop();
  const { data: { session }, error: sessionError } = await client.auth.getSession();
  if (sessionError) throw sessionError;
  if (!session) {
    adminLogin.hidden = false;
    return;
  }
  const { data: profile, error } = await client.from('profiles')
    .select('role,shop_id')
    .eq('id', session.user.id)
    .single();
  if (error) throw error;
  if (profile.role !== 'owner' || profile.shop_id !== shop.id) {
    adminLogin.innerHTML = '<h2>Owner access required</h2><p>This account does not have owner permissions for this shop.</p><a class="btn primary" href="account.html">My account</a>';
    return;
  }
  adminLogin.hidden = true;
  adminContent.hidden = false;
  await Promise.all([loadToday(), loadCatalog(), loadHours(), loadTimeOff()]);
  if (bookingsChannel) await client.removeChannel(bookingsChannel);
  bookingsChannel = client.channel(`owner-bookings-${shop.id}`)
    .on('postgres_changes', {
      event: '*',
      schema: 'public',
      table: 'bookings',
      filter: `shop_id=eq.${shop.id}`
    }, () => {
      loadToday().catch((loadError) => showMessage(loadError.message, 'error'));
    })
    .subscribe((status) => {
      if (status === 'CHANNEL_ERROR' || status === 'TIMED_OUT') {
        showMessage('Live booking updates are unavailable; refresh to see the latest bookings.', 'warning');
      }
    });
}

document.getElementById('barber-form').addEventListener('submit', addBarber);
document.getElementById('time-off-form').addEventListener('submit', addTimeOff);
document.getElementById('walk-in-form').addEventListener('submit', addWalkIn);
document.getElementById('admin-sign-out').addEventListener('click', async () => {
  const { error } = await client.auth.signOut();
  if (error) showMessage(error.message, 'error');
  else location.reload();
});
document.getElementById('time-off-date').min = getLusakaDate();
start().catch((error) => showMessage(error.message || 'The owner dashboard could not load.', 'error'));
