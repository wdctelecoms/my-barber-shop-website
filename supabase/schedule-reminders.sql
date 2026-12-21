select cron.schedule(
  'high-stars-booking-reminders',
  '*/15 * * * *',
  $$
    select net.http_post(
      url := (
        select decrypted_secret
        from vault.decrypted_secrets
        where name = 'supabase_project_url'
      ) || '/functions/v1/booking-reminders',
      headers := jsonb_build_object(
        'Content-Type', 'application/json',
        'Authorization', 'Bearer ' || (
          select decrypted_secret
          from vault.decrypted_secrets
          where name = 'booking_cron_secret'
        )
      ),
      body := '{}'::jsonb
    );
  $$
);
