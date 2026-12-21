import { getAdminClient, getRequestUser, handleOptions, hmacRateKey, jsonResponse, normalizedPhone, sha256 } from '../_shared/http.ts';

const uuidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const phonePattern = /^\+?[0-9]{7,15}$/;

Deno.serve(async (request) => {
  const options = handleOptions(request);
  if (options) return options;
  if (request.method !== 'POST') return jsonResponse({ error: 'Method not allowed.' }, 405);

  try {
    const body = await request.json();
    const shopId = String(body.shopId || '');
    const serviceId = String(body.serviceId || '');
    const barberId = body.barberId ? String(body.barberId) : null;
    const walkInNow = body.walkInNow === true;
    const startsAt = walkInNow ? null : new Date(body.startsAt);
    const name = String(body.name || '').trim();
    const phone = normalizedPhone(String(body.phone || '').trim());
    const notificationConsent = body.notificationConsent === true;
    const manual = body.manual === true;

    if (!uuidPattern.test(shopId) || !uuidPattern.test(serviceId)
      || (barberId && !uuidPattern.test(barberId))
    || (walkInNow && !manual)
    || (!walkInNow && (!startsAt || !Number.isFinite(startsAt.getTime())
      || startsAt.getTime() > Date.now() + 90 * 24 * 60 * 60 * 1000))
      || name.length < 1 || name.length > 100
      || !phonePattern.test(phone)) {
      return jsonResponse({ error: 'Enter a valid service, time, name and phone number.' }, 400);
    }

    const admin = getAdminClient();
    const user = await getRequestUser(request, admin);
    let ownerCreated = false;
    if (user) {
      const { data: profile, error: profileError } = await admin
        .from('profiles')
        .select('role,shop_id')
        .eq('id', user.id)
        .single();
      if (profileError || profile?.shop_id !== shopId) {
        return jsonResponse({ error: 'Your account does not belong to this shop.' }, 403);
      }
      ownerCreated = profile.role === 'owner' && manual;
    }
    if (manual) {
      if (!user) return jsonResponse({ error: 'Sign in as the shop owner to add a walk-in.' }, 401);
      const { data: profile, error: profileError } = await admin
        .from('profiles')
        .select('role,shop_id')
        .eq('id', user.id)
        .single();
      if (profileError || profile?.role !== 'owner' || profile.shop_id !== shopId) {
        return jsonResponse({ error: 'Owner access required.' }, 403);
      }
    }

    const ipAddress = request.headers.get('cf-connecting-ip')
      || request.headers.get('x-real-ip')
      || request.headers.get('x-forwarded-for')?.split(',')[0]?.trim();
    const rateKeys = [
      ...(ipAddress ? [`ip:${ipAddress}`] : []),
      `phone:${phone.toLowerCase()}`,
    ];
    if (!ownerCreated) {
      for (const key of rateKeys) {
        const keyHash = await hmacRateKey(`${shopId}:${key}`);
        const { data: allowed, error: rateError } = await admin.rpc('consume_booking_rate_limit', {
          p_shop_id: shopId,
          p_key_hash: keyHash,
        });
        if (rateError) throw rateError;
        if (!allowed) return jsonResponse({ error: 'Too many booking attempts. Please wait a few minutes and try again.' }, 429);
      }
    }

    if (walkInNow) {
      const { data: walkinData, error: walkinError } = await admin.rpc('create_walkin_booking', {
        p_shop_id: shopId,
        p_service_id: serviceId,
        p_barber_id: barberId,
        p_customer_name: name,
        p_customer_phone: phone,
      });
      if (walkinError) {
        const status = walkinError.code === '23P01' ? 409 : 400;
        return jsonResponse({ error: walkinError.message }, status);
      }
      const walkin = walkinData?.[0];
      if (!walkin) throw new Error('The walk-in could not be saved.');
      return jsonResponse({
        booking: {
          booking_id: walkin.booking_id,
          starts_at: walkin.starts_at,
          ends_at: walkin.ends_at,
          status: walkin.booking_status,
          barber_id: walkin.assigned_barber_id,
          barber_name: walkin.assigned_barber_name,
        },
      }, 201);
    }

    if (!startsAt) return jsonResponse({ error: 'Choose a valid appointment time.' }, 400);
    const guestToken = user ? null : Array.from(crypto.getRandomValues(new Uint8Array(32)),
      (byte) => byte.toString(16).padStart(2, '0')).join('');
    const guestTokenHash = guestToken ? await sha256(guestToken) : null;
    const { data, error } = await admin.rpc('create_booking', {
      p_shop_id: shopId,
      p_service_id: serviceId,
      p_barber_id: barberId,
      p_start_at: startsAt.toISOString(),
      p_customer_id: user?.id || null,
      p_customer_name: name,
      p_customer_phone: phone,
      p_notification_consent: notificationConsent,
      p_guest_token_hash: guestTokenHash,
      p_created_by_owner: ownerCreated,
    });
    if (error) {
      const status = error.code === '23P01' ? 409 : error.code === '42501' ? 403 : 400;
      return jsonResponse({ error: error.message || 'That appointment slot is no longer available.' }, status);
    }
    const created = data?.[0];
    if (!created) throw new Error('The booking request was not saved.');

    return jsonResponse({
      booking: {
        booking_id: created.booking_id,
        starts_at: startsAt.toISOString(),
        ends_at: created.ends_at,
        status: created.booking_status,
        barber_id: created.assigned_barber_id,
        barber_name: created.assigned_barber_name,
      },
      managementToken: guestToken,
    }, 201);
  } catch (error) {
    console.error('create-booking failed', error);
    return jsonResponse({ error: error instanceof Error ? error.message : 'The booking could not be saved.' }, 400);
  }
});
