import { getAdminClient, handleOptions, hmacRateKey, jsonResponse, sha256 } from '../_shared/http.ts';

Deno.serve(async (request) => {
  const options = handleOptions(request);
  if (options) return options;
  if (request.method !== 'POST') return jsonResponse({ error: 'Method not allowed.' }, 405);

  try {
    const body = await request.json();
    const token = String(body.token || '');
    const action = String(body.action || '');
    if (!/^[a-f0-9]{64}$/i.test(token) || !['get', 'cancel', 'reschedule'].includes(action)) {
      return jsonResponse({ error: 'This booking link is invalid.' }, 400);
    }

    const admin = getAdminClient();
    const tokenHash = await sha256(token);
    const { data: target, error: targetError } = await admin.from('bookings')
      .select('id,shop_id,customer_phone,status')
      .eq('guest_token_hash', tokenHash)
      .is('customer_id', null)
      .single();
    if (targetError || !target || !['pending', 'confirmed'].includes(target.status)) {
      return jsonResponse({ error: 'This booking link is invalid or the booking is no longer active.' }, 404);
    }

    const ipAddress = request.headers.get('cf-connecting-ip')
      || request.headers.get('x-real-ip')
      || request.headers.get('x-forwarded-for')?.split(',')[0]?.trim();
    const rateKeys = [
      ...(ipAddress ? [`ip:${ipAddress}`] : []),
      `phone:${target.customer_phone.toLowerCase()}`,
    ];
    for (const key of rateKeys) {
      const { data: allowed, error: rateError } = await admin.rpc('consume_booking_rate_limit', {
        p_shop_id: target.shop_id,
        p_key_hash: await hmacRateKey(`${target.shop_id}:${key}`),
      });
      if (rateError) throw rateError;
      if (!allowed) return jsonResponse({ error: 'Too many booking requests. Please wait a few minutes and try again.' }, 429);
    }

    if (action === 'get') {
      const { data: booking, error } = await admin.from('bookings')
        .select('id,shop_id,service_id,barber_id,starts_at,ends_at,status,service:services(name),barber:barbers(name)')
        .eq('guest_token_hash', tokenHash)
        .is('customer_id', null)
        .single();
      if (error || !booking || !['pending', 'confirmed'].includes(booking.status)) {
        return jsonResponse({ error: 'This booking link is invalid or the booking is no longer active.' }, 404);
      }
      return jsonResponse({
        booking: {
          ...booking,
          service_name: booking.service?.name,
          barber_name: booking.barber?.name,
        },
      });
    }

    const newStart = body.newStart ? new Date(body.newStart) : null;
    if (action === 'reschedule' && (!newStart || !Number.isFinite(newStart.getTime()))) {
      return jsonResponse({ error: 'Choose a new available date and time.' }, 400);
    }
    const { data, error } = await admin.rpc('manage_guest_booking', {
      p_token_hash: tokenHash,
      p_action: action,
      p_new_start_at: newStart?.toISOString() || null,
    });
    if (error) return jsonResponse({ error: error.message }, error.code === 'P0002' ? 404 : 409);
    return jsonResponse({ booking: data?.[0] });
  } catch (error) {
    console.error('manage-guest-booking failed', error);
    return jsonResponse({ error: error instanceof Error ? error.message : 'The booking could not be updated.' }, 400);
  }
});
