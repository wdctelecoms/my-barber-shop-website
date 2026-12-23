# High Stars Barbershop

Static, multi-page website with a vanilla ES-module booking application. The
website keeps its existing HTML/CSS and uses Supabase for appointments and
owner-managed services. No framework or frontend build step is required.

## Phase 1 setup

### 1. Create Supabase project and apply the database migration

Use a Supabase project with the Africa/Lusaka shop timezone configured in the
seeded `shops` row. From the repository root:

```sh
supabase login
supabase link --project-ref YOUR_PROJECT_REF
supabase db push
```

The migration creates the Phase 1 tables, row-level security policies, booking
functions, indexes and the 10 seeded services. Appointment durations are
initial estimates (15–60 minutes) because durations were not supplied; review
and edit them in Owner Dashboard before publishing working hours. Prices and
the K350 “Booking” service are seeded unchanged. Working hours and barber
records start empty; no appointment slots appear until these are configured.

### 2. Configure authentication and create the owner

In Supabase Authentication:

- Enable Email OTP / magic links and set the site URL and redirect URL to your
  Vercel domain (for local preview, add the local Vercel dev URL).
- To enable phone OTP, configure an SMS provider and set the phone OTP rate
  limits in the Supabase Auth settings. Phone OTP is optional; email sign-in
  and guest booking are available without it.
- Keep the Auth signup and OTP rate limits enabled; booking requests are also
  limited server-side to 8 per 10 minutes per source IP and normalized phone.

Create the owner account using `account.html`, verify it, then use the Supabase
SQL editor to promote that Auth user. Replace the UUID with the owner's Auth
user ID:

```sql
update public.profiles
set role = 'owner'
where id = 'OWNER_AUTH_USER_UUID'
  and shop_id = '10000000-0000-4000-8000-000000000001';
```

Open `/admin.html`, add the active barber(s), verify service durations/prices,
and set shop hours and any days off. New barbers are assigned to all currently
active services. A walk-in can be started immediately only when an eligible
barber is open and free for the full service. Each appointment slot is
generated in `Africa/Lusaka` using working hours, service duration, time off
and existing appointments.

### 3. Deploy the booking Edge Functions

Configure custom secrets for the Supabase project (never in Vercel or browser
code):

```sh
supabase secrets set CRON_SECRET=REPLACE_WITH_RANDOM_SECRET SMS_PROVIDER=twilio
supabase functions deploy create-booking
supabase functions deploy manage-guest-booking
supabase functions deploy booking-reminders
supabase functions deploy delete-account
```

Supabase Edge Functions provide the project URL, anon key and service-role key
at runtime. The service-role key is used only by the server functions and must
never be placed in a `VITE_` variable, static file, or Vercel browser config.
The public anon key is returned by `/api/config` and is protected by RLS.

Guest bookings receive a random cancellation/reschedule capability token. Only
its SHA-256 hash is stored in the database. Authenticated bookings are linked
to the signed-in customer and managed in `account.html`. The WhatsApp action
opens a prefilled message to the owner; the customer taps Send in WhatsApp.
This keeps WhatsApp as the owner notification channel without exposing an API
credential.

### 4. Set up Vercel

Add these project environment variables in Vercel:

```text
SUPABASE_URL=https://YOUR_PROJECT_REF.supabase.co
SUPABASE_ANON_KEY=YOUR_PUBLIC_SUPABASE_ANON_KEY
```

Deploy the repository as a Vercel static site. The `api/config.js` serverless
route reads those variables and returns only the public URL and anon key. For
local development, install the Vercel CLI and run `vercel dev`; opening static
HTML directly from disk will not provide `/api/config`.

### 5. Configure scheduled reminders

The `booking-reminders` Edge Function sends consented booking confirmations
and reminders through the provider selected by `SMS_PROVIDER` (`twilio`,
`africas_talking`, or `whatsapp_cloud`). Add only the chosen provider's
credentials as Supabase Function secrets. WhatsApp Cloud requires an approved
appointment-update template configured with three body parameters: customer
name, service name and appointment time.

For example, set Twilio secrets with:

```sh
supabase secrets set TWILIO_ACCOUNT_SID=... TWILIO_AUTH_TOKEN=... TWILIO_FROM=...
```

Create two Supabase Vault secrets in the SQL editor, using the same project URL
and `CRON_SECRET` as the deployed Edge Function:

```sql
select vault.create_secret('https://YOUR_PROJECT_REF.supabase.co', 'supabase_project_url');
select vault.create_secret('YOUR_CRON_SECRET', 'booking_cron_secret');
```

Then run `supabase/schedule-reminders.sql` in the SQL editor. It schedules the
function every 15 minutes. Only confirmed bookings with notification consent
are eligible. Confirmation messages are queued when the owner confirms a
booking; 24-hour and 2-hour reminders are sent near their due times. Failed
attempts are logged and retried.

**Important:** a notification-consent checkbox is not proof that a phone number
belongs to the customer. Do not enable automated SMS/WhatsApp dispatch for
guest bookings until the deployed flow verifies phone ownership and stores
that verification. This repository currently supports email authentication
and guest booking without mandatory phone OTP.

### 6. Run database tests

Install the Supabase CLI, start/link a Supabase database, and run:

```sh
supabase test db
```

The pgTAP tests check 15-minute slot generation, availability after a booking,
and the database exclusion constraint that rejects overlapping appointments.

## Security and operations

- Every business table includes `shop_id`; RLS is enabled for every table.
- Public access is limited to active shop/service/barber information and
  available time slots. Customers can read their own profile and bookings;
  barbers can read their own schedule; owners manage their shop.
- Booking creation and guest booking management run through Edge Functions.
  Atomic database inserts plus a GiST exclusion constraint prevent concurrent
  double booking.
- Customer account deletion currently removes the Auth user. Do not represent
  this as full booking-data anonymization until the database-side deletion
  behavior is implemented and verified.
- `privacy.html` explains the contact and reminder data used by the site.
- `.env.example` lists variable names only. Put secrets in Supabase Function
  secrets; Vercel receives only the public URL and anon key.
- The service worker caches public static pages and assets only; it does not
  cache the admin or account pages, API responses, or Supabase booking data.
  HTML and application assets are refreshed from the network first, with
  cached public assets used only as an offline fallback.

## Owner decisions still required before opening public booking

Do not invent or silently publish these business settings:

1. Actual duration for each of the 10 services.
2. Whether the K350 “Booking” item is a deposit, a booking fee, or a service.
3. Active barber names and each barber's working days/hours.
4. Cancellation notice, and how long a pending request may remain unconfirmed.

Until these are confirmed, keep public appointment availability unpublished.
