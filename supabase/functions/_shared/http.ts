import { createClient } from 'https://esm.sh/@supabase/supabase-js@2';
import type { SupabaseClient } from 'https://esm.sh/@supabase/supabase-js@2';

const corsHeaders = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, apikey, content-type, x-client-info',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
};

export function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...corsHeaders, 'Content-Type': 'application/json' },
  });
}

export function handleOptions(request: Request): Response | null {
  return request.method === 'OPTIONS'
    ? new Response('ok', { headers: corsHeaders })
    : null;
}

export function getAdminClient(): SupabaseClient {
  const url = Deno.env.get('SUPABASE_URL');
  const serviceKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY');
  if (!url || !serviceKey) throw new Error('Server booking configuration is incomplete.');
  return createClient(url, serviceKey, {
    auth: { autoRefreshToken: false, persistSession: false },
  });
}

export async function getRequestUser(request: Request, admin: SupabaseClient) {
  const authorization = request.headers.get('authorization');
  const token = authorization?.match(/^Bearer\s+(.+)$/i)?.[1];
  const anonKey = Deno.env.get('SUPABASE_ANON_KEY');
  if (!token || !anonKey || token === anonKey) return null;

  const url = Deno.env.get('SUPABASE_URL');
  if (!url) throw new Error('Server booking configuration is incomplete.');
  const userClient = createClient(url, anonKey, {
    global: { headers: { Authorization: \`Bearer \${token}\` } },
    auth: { autoRefreshToken: false, persistSession: false },
  });
  const { data, error } = await userClient.auth.getUser(token);
  if (error || !data.user) return null;
  return data.user;
}

export async function sha256(value: string): Promise<string> {
  const bytes = new TextEncoder().encode(value);
  const digest = await crypto.subtle.digest('SHA-256', bytes);
  return Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, '0')).join('');
}

export async function hmacRateKey(value: string): Promise<string> {
  const secret = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY');
  if (!secret) throw new Error('Server booking configuration is incomplete.');
  const key = await crypto.subtle.importKey(
    'raw',
    new TextEncoder().encode(secret),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign'],
  );
  const signature = await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(value));
  return Array.from(new Uint8Array(signature), (byte) => byte.toString(16).padStart(2, '0')).join('');
}

/**
 * Store Zambian phone numbers in one canonical E.164 format.
 * Local 0XXXXXXXXX and 260XXXXXXXXX forms are normalized to +260XXXXXXXXX.
 * Other international numbers must include their leading + country code.
 */
export function normalizedPhone(value: string): string {
  const compact = value.trim().replace(/[()\s-]/g, '');
  if (/^0[0-9]{9}$/.test(compact)) return \`+260\${compact.slice(1)}\`;
  if (/^260[0-9]{9}$/.test(compact)) return \`+\${compact}\`;
  if (/^\+260[0-9]{9}$/.test(compact)) return compact;
  if (/^\+[1-9][0-9]{6,14}$/.test(compact)) return compact;
  return '';
}
