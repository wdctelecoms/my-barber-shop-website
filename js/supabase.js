const shopSlug = 'high-stars-barbershop';
let clientPromise;
let shopPromise;

export async function getSupabase() {
  if (!clientPromise) {
    clientPromise = (async () => {
      const response = await fetch('/api/config', { cache: 'no-store' });
      if (!response.ok) throw new Error('Booking services are not configured yet.');
      const config = await response.json();
      if (!config.url || !config.anonKey) {
        throw new Error('Booking services are not configured yet.');
      }

      const { createClient } = await import(
        'https://esm.sh/@supabase/supabase-js@2'
      );
      return createClient(config.url, config.anonKey, {
        auth: {
          autoRefreshToken: true,
          persistSession: true,
          detectSessionInUrl: true
        }
      });
    })().catch((error) => {
      clientPromise = undefined;
      throw error;
    });
  }
  return clientPromise;
}

export async function getShop() {
  if (!shopPromise) {
    shopPromise = (async () => {
      const client = await getSupabase();
      const { data, error } = await client
        .from('shops')
        .select('id,name,timezone,owner_phone')
        .eq('slug', shopSlug)
        .single();
      if (error) throw error;
      return data;
    })().catch((error) => {
      shopPromise = undefined;
      throw error;
    });
  }
  return shopPromise;
}

export async function invokeFunction(name, body) {
  const client = await getSupabase();
  const { data, error } = await client.functions.invoke(name, { body });
  if (error) {
    let message = error.message;
    if (error.context instanceof Response) {
      try {
        const payload = await error.context.clone().json();
        if (typeof payload?.error === 'string') message = payload.error;
      } catch {
        message = error.message;
      }
    }
    throw new Error(message || 'The request could not be completed.');
  }
  if (data?.error) throw new Error(data.error);
  return data;
}

export function getLusakaDate(date = new Date()) {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Africa/Lusaka',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit'
  }).format(date);
}

export function lusakaDateTime(date, time) {
  return new Date(`${date}T${time}:00+02:00`).toISOString();
}

export function formatLusakaDateTime(value, options = {}) {
  return new Intl.DateTimeFormat('en-ZM', {
    dateStyle: 'medium',
    timeStyle: 'short',
    timeZone: 'Africa/Lusaka',
    ...options
  }).format(new Date(value));
}
