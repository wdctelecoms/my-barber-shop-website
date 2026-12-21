import { getAdminClient, getRequestUser, handleOptions, jsonResponse } from '../_shared/http.ts';

Deno.serve(async (request) => {
  const options = handleOptions(request);
  if (options) return options;
  if (request.method !== 'POST') return jsonResponse({ error: 'Method not allowed.' }, 405);

  try {
    const admin = getAdminClient();
    const user = await getRequestUser(request, admin);
    if (!user) return jsonResponse({ error: 'Sign in before deleting your account.' }, 401);
    const { data: profile, error: profileError } = await admin.from('profiles')
      .select('role')
      .eq('id', user.id)
      .single();
    if (profileError) throw profileError;
    if (profile.role !== 'customer') {
      return jsonResponse({ error: 'Owner and barber accounts must be removed by the shop administrator.' }, 403);
    }

    const { error } = await admin.auth.admin.deleteUser(user.id);
    if (error) throw error;
    return jsonResponse({ deleted: true });
  } catch (error) {
    console.error('delete-account failed', error);
    return jsonResponse({ error: error instanceof Error ? error.message : 'Account deletion failed.' }, 400);
  }
});
