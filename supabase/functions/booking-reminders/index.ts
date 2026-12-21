import { getAdminClient, handleOptions, jsonResponse } from '../_shared/http.ts';

type Reminder = {
  notification_id: string;
  customer_phone: string;
  customer_name: string;
  service_name: string;
  barber_name: string;
  starts_at: string;
  reminder_kind: string;
};

function localAppointmentTime(value: string): string {
  return new Intl.DateTimeFormat('en-ZM', {
    dateStyle: 'medium',
    timeStyle: 'short',
    timeZone: 'Africa/Lusaka',
  }).format(new Date(value));
}

async function sendWithProvider(provider: string, reminder: Reminder): Promise<void> {
  const appointmentTime = localAppointmentTime(reminder.starts_at);
  const message = reminder.reminder_kind === 'booking_confirmed'
    ? `Hello ${reminder.customer_name}, your ${reminder.service_name} appointment at High Stars Barbershop is confirmed for ${appointmentTime} with ${reminder.barber_name}.`
    : `Hello ${reminder.customer_name}, reminder: ${reminder.service_name} at High Stars Barbershop is ${appointmentTime} with ${reminder.barber_name}. Reply to this message if you need to change your appointment.`;

  if (provider === 'twilio') {
    const sid = Deno.env.get('TWILIO_ACCOUNT_SID');
    const token = Deno.env.get('TWILIO_AUTH_TOKEN');
    const from = Deno.env.get('TWILIO_FROM');
    if (!sid || !token || !from) throw new Error('Twilio credentials are not configured.');
    const body = new URLSearchParams({ To: reminder.customer_phone, From: from, Body: message });
    const response = await fetch(`https://api.twilio.com/2010-04-01/Accounts/${sid}/Messages.json`, {
      method: 'POST',
      headers: {
        Authorization: `Basic ${btoa(`${sid}:${token}`)}`,
        'Content-Type': 'application/x-www-form-urlencoded',
      },
      body,
    });
    if (!response.ok) throw new Error(`Twilio returned HTTP ${response.status}.`);
    return;
  }

  if (provider === 'africas_talking') {
    const username = Deno.env.get('AFRICAS_TALKING_USERNAME');
    const apiKey = Deno.env.get('AFRICAS_TALKING_API_KEY');
    if (!username || !apiKey) throw new Error("Africa's Talking credentials are not configured.");
    const body = new URLSearchParams({ username, to: reminder.customer_phone, message });
    const response = await fetch('https://api.africastalking.com/version1/messaging', {
      method: 'POST',
      headers: { apiKey, 'Content-Type': 'application/x-www-form-urlencoded' },
      body,
    });
    if (!response.ok) throw new Error(`Africa's Talking returned HTTP ${response.status}.`);
    return;
  }

  if (provider === 'whatsapp_cloud') {
    const phoneNumberId = Deno.env.get('WHATSAPP_CLOUD_PHONE_NUMBER_ID');
    const accessToken = Deno.env.get('WHATSAPP_CLOUD_ACCESS_TOKEN');
    const templateName = Deno.env.get('WHATSAPP_CLOUD_TEMPLATE_NAME');
    if (!phoneNumberId || !accessToken || !templateName) {
      throw new Error('WhatsApp Cloud API credentials and an approved template are required.');
    }
    const response = await fetch(`https://graph.facebook.com/v21.0/${phoneNumberId}/messages`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${accessToken}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        messaging_product: 'whatsapp',
        to: reminder.customer_phone.replace(/\D/g, ''),
        type: 'template',
        template: {
          name: templateName,
          language: { code: 'en' },
          components: [{
            type: 'body',
            parameters: [
              { type: 'text', text: reminder.customer_name },
              { type: 'text', text: reminder.service_name },
              { type: 'text', text: appointmentTime },
            ],
          }],
        },
      }),
    });
    if (!response.ok) throw new Error(`WhatsApp Cloud API returned HTTP ${response.status}.`);
    return;
  }

  throw new Error(`Unsupported SMS_PROVIDER: ${provider || '(not set)'}.`);
}

Deno.serve(async (request) => {
  const options = handleOptions(request);
  if (options) return options;
  if (request.method !== 'POST') return jsonResponse({ error: 'Method not allowed.' }, 405);
  const cronSecret = Deno.env.get('CRON_SECRET');
  if (!cronSecret || request.headers.get('authorization') !== `Bearer ${cronSecret}`) {
    return jsonResponse({ error: 'Unauthorized.' }, 401);
  }

  try {
    const admin = getAdminClient();
    const { data: reminders, error } = await admin.rpc('claim_due_reminders');
    if (error) throw error;
    const provider = Deno.env.get('SMS_PROVIDER') || '';
    let sent = 0;
    const failures: string[] = [];

    for (const reminder of reminders as Reminder[]) {
      try {
        await sendWithProvider(provider, reminder);
        const { error: updateError } = await admin.from('notification_log')
          .update({ status: 'sent', provider, sent_at: new Date().toISOString(), error_message: null })
          .eq('id', reminder.notification_id);
        if (updateError) throw updateError;
        sent += 1;
      } catch (sendError) {
        const detail = sendError instanceof Error ? sendError.message : 'Provider request failed.';
        const { error: updateError } = await admin.from('notification_log')
          .update({ status: 'failed', provider: provider || null, error_message: detail.slice(0, 500) })
          .eq('id', reminder.notification_id);
        if (updateError) console.error('Could not update notification log', updateError);
        failures.push(reminder.notification_id);
      }
    }

    return jsonResponse({ processed: (reminders || []).length, sent, failed: failures.length, failureIds: failures });
  } catch (error) {
    console.error('booking-reminders failed', error);
    return jsonResponse({ error: error instanceof Error ? error.message : 'Reminder dispatch failed.' }, 500);
  }
});
