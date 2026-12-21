create extension if not exists btree_gist;

create table public.shops (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  slug text not null unique,
  timezone text not null default 'Africa/Lusaka',
  owner_phone text not null,
  created_at timestamptz not null default now()
);

insert into public.shops (id, name, slug, owner_phone)
values (
  '10000000-0000-4000-8000-000000000001',
  'High Stars Barbershop',
  'high-stars-barbershop',
  '+260975559060'
)
on conflict (slug) do nothing;

create table public.profiles (
  id uuid primary key references auth.users(id) on delete cascade,
  shop_id uuid not null references public.shops(id),
  display_name text,
  phone text,
  role text not null default 'customer'
    check (role in ('customer', 'barber', 'owner')),
  created_at timestamptz not null default now(),
  unique (shop_id, id)
);

create table public.barbers (
  id uuid primary key default gen_random_uuid(),
  shop_id uuid not null references public.shops(id) on delete cascade,
  profile_id uuid,
  name text not null,
  active boolean not null default true,
  sort_order integer not null default 0,
  created_at timestamptz not null default now(),
  unique (shop_id, id),
  foreign key (shop_id, profile_id)
    references public.profiles(shop_id, id)
);

create table public.services (
  id uuid primary key default gen_random_uuid(),
  shop_id uuid not null references public.shops(id) on delete cascade,
  name text not null,
  description text not null default '',
  duration_min integer not null check (duration_min between 5 and 240),
  price integer not null check (price >= 0),
  active boolean not null default true,
  display_order integer not null default 0,
  created_at timestamptz not null default now(),
  unique (shop_id, id),
  unique (shop_id, name)
);

create table public.barber_services (
  shop_id uuid not null references public.shops(id) on delete cascade,
  barber_id uuid not null,
  service_id uuid not null,
  primary key (shop_id, barber_id, service_id),
  foreign key (shop_id, barber_id)
    references public.barbers(shop_id, id) on delete cascade,
  foreign key (shop_id, service_id)
    references public.services(shop_id, id) on delete cascade
);

create table public.working_hours (
  id uuid primary key default gen_random_uuid(),
  shop_id uuid not null references public.shops(id) on delete cascade,
  barber_id uuid,
  weekday smallint not null check (weekday between 0 and 6),
  opens_at time,
  closes_at time,
  closed boolean not null default false,
  check (
    (closed and opens_at is null and closes_at is null)
    or (
      not closed
      and opens_at is not null
      and closes_at is not null
      and closes_at > opens_at
      and extract(minute from opens_at)::integer % 15 = 0
      and extract(second from opens_at) = 0
    )
  ),
  foreign key (shop_id, barber_id)
    references public.barbers(shop_id, id) on delete cascade
);

create unique index working_hours_shop_day
  on public.working_hours (shop_id, weekday) where barber_id is null;
create unique index working_hours_barber_day
  on public.working_hours (shop_id, barber_id, weekday) where barber_id is not null;

create table public.time_off (
  id uuid primary key default gen_random_uuid(),
  shop_id uuid not null references public.shops(id) on delete cascade,
  barber_id uuid,
  starts_at timestamptz not null,
  ends_at timestamptz not null,
  reason text not null default '',
  check (ends_at > starts_at),
  foreign key (shop_id, barber_id)
    references public.barbers(shop_id, id) on delete cascade
);

create table public.bookings (
  id uuid primary key default gen_random_uuid(),
  shop_id uuid not null references public.shops(id) on delete cascade,
  customer_id uuid references public.profiles(id) on delete set null,
  barber_id uuid not null,
  service_id uuid not null,
  customer_name text not null,
  customer_phone text not null,
  starts_at timestamptz not null,
  ends_at timestamptz not null,
  status text not null default 'pending'
    check (status in (
      'pending', 'confirmed', 'in_progress', 'completed', 'cancelled', 'no_show'
    )),
  schedule_version integer not null default 1 check (schedule_version > 0),
  notification_consent boolean not null default false,
  guest_token_hash text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  check (ends_at > starts_at),
  foreign key (shop_id, barber_id)
    references public.barbers(shop_id, id),
  foreign key (shop_id, service_id)
    references public.services(shop_id, id),
  unique (shop_id, id),
  unique (guest_token_hash)
);

alter table public.bookings
  add constraint bookings_no_overlap
  exclude using gist (
    shop_id with =,
    barber_id with =,
    tstzrange(starts_at, ends_at, '[)') with &&
  )
  where (status in ('pending', 'confirmed', 'in_progress'));

create index bookings_customer_schedule
  on public.bookings (shop_id, customer_id, starts_at desc);
create index bookings_barber_schedule
  on public.bookings (shop_id, barber_id, starts_at);

do $$
begin
  if not exists (
    select 1
    from pg_publication_tables
    where pubname = 'supabase_realtime'
      and schemaname = 'public'
      and tablename = 'bookings'
  ) then
    alter publication supabase_realtime add table public.bookings;
  end if;
  if not exists (
    select 1
    from pg_publication_tables
    where pubname = 'supabase_realtime'
      and schemaname = 'public'
      and tablename = 'services'
  ) then
    alter publication supabase_realtime add table public.services;
  end if;
end;
$$;

create table public.booking_rate_limits (
  shop_id uuid not null references public.shops(id) on delete cascade,
  key_hash text not null,
  window_started_at timestamptz not null,
  hit_count integer not null check (hit_count > 0),
  primary key (shop_id, key_hash)
);

create table public.notification_log (
  id uuid primary key default gen_random_uuid(),
  shop_id uuid not null references public.shops(id) on delete cascade,
  booking_id uuid not null,
  schedule_version integer not null,
  kind text not null check (kind in ('booking_confirmed', 'reminder_24h', 'reminder_2h')),
  status text not null default 'queued'
    check (status in ('queued', 'sent', 'failed')),
  provider text,
  error_message text,
  attempted_at timestamptz not null default now(),
  sent_at timestamptz,
  foreign key (shop_id, booking_id)
    references public.bookings(shop_id, id) on delete cascade,
  unique (booking_id, kind, schedule_version)
);

create or replace function public.set_updated_at()
returns trigger
language plpgsql
set search_path = public, pg_temp
as $$
begin
  new.updated_at = now();
  return new;
end;
$$;

create trigger bookings_set_updated_at
before update on public.bookings
for each row execute function public.set_updated_at();

create or replace function public.enqueue_booking_confirmation()
returns trigger
language plpgsql
security definer
set search_path = public, pg_temp
as $$
begin
  if new.status = 'confirmed' and new.notification_consent then
    if tg_op = 'INSERT' then
      insert into public.notification_log (shop_id, booking_id, kind, schedule_version)
      values (new.shop_id, new.id, 'booking_confirmed', new.schedule_version)
      on conflict (booking_id, kind, schedule_version) do nothing;
    elsif old.status is distinct from 'confirmed' then
      insert into public.notification_log (shop_id, booking_id, kind, schedule_version)
      values (new.shop_id, new.id, 'booking_confirmed', new.schedule_version)
      on conflict (booking_id, kind, schedule_version) do nothing;
    end if;
  end if;
  return new;
end;
$$;

create trigger bookings_enqueue_confirmation_insert
after insert on public.bookings
for each row execute function public.enqueue_booking_confirmation();
create trigger bookings_enqueue_confirmation_update
after update of status on public.bookings
for each row execute function public.enqueue_booking_confirmation();

create table public.customer_preferences (
  shop_id uuid not null references public.shops(id) on delete cascade,
  customer_id uuid not null,
  preferred_service_id uuid,
  preferred_barber_id uuid,
  updated_at timestamptz not null default now(),
  primary key (shop_id, customer_id),
  foreign key (shop_id, customer_id)
    references public.profiles(shop_id, id) on delete cascade,
  foreign key (shop_id, preferred_service_id)
    references public.services(shop_id, id),
  foreign key (shop_id, preferred_barber_id)
    references public.barbers(shop_id, id)
);

create trigger customer_preferences_set_updated_at
before update on public.customer_preferences
for each row execute function public.set_updated_at();

create or replace function public.create_customer_profile()
returns trigger
language plpgsql
security definer
set search_path = public, pg_temp
as $$
begin
  insert into public.profiles (id, shop_id, display_name, phone)
  values (
    new.id,
    '10000000-0000-4000-8000-000000000001',
    coalesce(new.raw_user_meta_data ->> 'name', ''),
    new.phone
  )
  on conflict (id) do nothing;
  return new;
end;
$$;

create trigger on_auth_user_created
after insert on auth.users
for each row execute function public.create_customer_profile();

create or replace function public.anonymize_deleted_customer()
returns trigger
language plpgsql
security definer
set search_path = public, pg_temp
as $$
begin
  update public.bookings
  set customer_name = 'Deleted customer',
      customer_phone = 'deleted',
      notification_consent = false,
      guest_token_hash = null
  where customer_id = old.id;
  return old;
end;
$$;

create trigger anonymize_deleted_customer_bookings
before delete on public.profiles
for each row execute function public.anonymize_deleted_customer();

create or replace function public.is_shop_owner(target_shop_id uuid)
returns boolean
language sql
stable
security definer
set search_path = public, pg_temp
as $$
  select exists (
    select 1
    from public.profiles p
    where p.id = auth.uid()
      and p.shop_id = target_shop_id
      and p.role = 'owner'
  );
$$;

create or replace function public.is_shop_barber(target_shop_id uuid, target_barber_id uuid)
returns boolean
language sql
stable
security definer
set search_path = public, pg_temp
as $$
  select exists (
    select 1
    from public.barbers b
    where b.id = target_barber_id
      and b.shop_id = target_shop_id
      and b.profile_id = auth.uid()
  );
$$;

create or replace function public.available_slots(
  p_shop_id uuid,
  p_date date,
  p_service_id uuid,
  p_barber_id uuid default null
)
returns table (
  barber_id uuid,
  barber_name text,
  slot_start timestamptz,
  slot_end timestamptz
)
language sql
stable
security definer
set search_path = public, pg_temp
as $$
  with shop as (
    select timezone
    from public.shops
    where id = p_shop_id
  ),
  service as (
    select s.id, s.shop_id, s.duration_min
    from public.services s
    where s.id = p_service_id
      and s.shop_id = p_shop_id
      and s.active
  ),
  barber_schedule as (
    select
      b.id as barber_id,
      b.name as barber_name,
      svc.duration_min,
      h.opens_at,
      h.closes_at,
      h.closed,
      shop.timezone
    from public.barbers b
    join public.barber_services bs
      on bs.shop_id = b.shop_id and bs.barber_id = b.id
    join service svc
      on svc.shop_id = bs.shop_id and svc.id = bs.service_id
    cross join shop
    cross join lateral (
      select wh.opens_at, wh.closes_at, wh.closed
      from public.working_hours wh
      where wh.shop_id = b.shop_id
        and wh.weekday = extract(dow from p_date)::smallint
        and (wh.barber_id = b.id or wh.barber_id is null)
      order by (wh.barber_id is not null) desc
      limit 1
    ) h
    where b.shop_id = p_shop_id
      and b.active
      and (p_barber_id is null or b.id = p_barber_id)
  ),
  candidates as (
    select
      bs.barber_id,
      bs.barber_name,
      slot.slot_start,
      slot.slot_start + make_interval(mins => bs.duration_min) as slot_end
    from barber_schedule bs
    cross join lateral generate_series(
      (p_date + bs.opens_at) at time zone bs.timezone,
      (p_date + bs.closes_at - make_interval(mins => bs.duration_min))
        at time zone bs.timezone,
      interval '15 minutes'
    ) as slot(slot_start)
    where not bs.closed
      and bs.opens_at is not null
      and bs.closes_at is not null
      and slot.slot_start > now()
      and not exists (
        select 1
        from public.time_off t
        where t.shop_id = p_shop_id
          and (t.barber_id is null or t.barber_id = bs.barber_id)
          and tstzrange(t.starts_at, t.ends_at, '[)')
            && tstzrange(slot.slot_start, slot.slot_start + make_interval(mins => bs.duration_min), '[)')
      )
      and not exists (
        select 1
        from public.bookings bk
        where bk.shop_id = p_shop_id
          and bk.barber_id = bs.barber_id
          and bk.status in ('pending', 'confirmed', 'in_progress')
          and tstzrange(bk.starts_at, bk.ends_at, '[)')
            && tstzrange(slot.slot_start, slot.slot_start + make_interval(mins => bs.duration_min), '[)')
      )
  )
  select c.barber_id, c.barber_name, c.slot_start, c.slot_end
  from candidates c
  order by c.slot_start, c.barber_name;
$$;

create or replace function public.create_booking(
  p_shop_id uuid,
  p_service_id uuid,
  p_barber_id uuid,
  p_start_at timestamptz,
  p_customer_id uuid,
  p_customer_name text,
  p_customer_phone text,
  p_notification_consent boolean,
  p_guest_token_hash text,
  p_created_by_owner boolean default false
)
returns table (
  booking_id uuid,
  assigned_barber_id uuid,
  assigned_barber_name text,
  booking_status text,
  ends_at timestamptz
)
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  candidate record;
  new_booking_id uuid;
  new_status text;
  shop_timezone text;
begin
  if length(trim(p_customer_name)) not between 1 and 100
     or length(trim(p_customer_phone)) not between 7 and 32 then
    raise exception 'Invalid booking details' using errcode = '22023';
  end if;

  select timezone into shop_timezone
  from public.shops
  where id = p_shop_id;

  if shop_timezone is null then
    raise exception 'Shop not found' using errcode = '22023';
  end if;

  if p_start_at <= now()
     or extract(minute from p_start_at at time zone shop_timezone)::integer % 15 <> 0
     or extract(second from p_start_at at time zone shop_timezone) <> 0 then
    raise exception 'Choose a future 15-minute appointment slot' using errcode = '22023';
  end if;

  new_status := case when p_created_by_owner then 'confirmed' else 'pending' end;

  for candidate in
    select a.barber_id, a.barber_name, a.slot_end
    from public.available_slots(
      p_shop_id,
      (p_start_at at time zone shop_timezone)::date,
      p_service_id,
      p_barber_id
    ) a
    where a.slot_start = p_start_at
    order by a.barber_name
  loop
    begin
      insert into public.bookings (
        shop_id, customer_id, barber_id, service_id, customer_name,
        customer_phone, starts_at, ends_at, status, notification_consent,
        guest_token_hash
      )
      values (
        p_shop_id, p_customer_id, candidate.barber_id, p_service_id,
        trim(p_customer_name), trim(p_customer_phone), p_start_at,
        candidate.slot_end, new_status, p_notification_consent,
        p_guest_token_hash
      )
      returning id into new_booking_id;

      return query
      select new_booking_id, candidate.barber_id, candidate.barber_name,
        new_status, candidate.slot_end;
      return;
    exception when exclusion_violation then
      continue;
    end;
  end loop;

  raise exception 'That appointment slot is no longer available'
    using errcode = '23P01';
end;
$$;

create or replace function public.consume_booking_rate_limit(
  p_shop_id uuid,
  p_key_hash text
)
returns boolean
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  rate_count integer;
begin
  insert into public.booking_rate_limits (shop_id, key_hash, window_started_at, hit_count)
  values (p_shop_id, p_key_hash, now(), 1)
  on conflict (shop_id, key_hash) do update
    set window_started_at = case
      when public.booking_rate_limits.window_started_at < now() - interval '10 minutes'
        then now()
      else public.booking_rate_limits.window_started_at
    end,
    hit_count = case
      when public.booking_rate_limits.window_started_at < now() - interval '10 minutes'
        then 1
      else public.booking_rate_limits.hit_count + 1
    end
  returning hit_count into rate_count;

  return rate_count <= 8;
end;
$$;

create or replace function public.create_walkin_booking(
  p_shop_id uuid,
  p_service_id uuid,
  p_barber_id uuid,
  p_customer_name text,
  p_customer_phone text
)
returns table (
  booking_id uuid,
  assigned_barber_id uuid,
  assigned_barber_name text,
  booking_status text,
  starts_at timestamptz,
  ends_at timestamptz
)
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  service_duration integer;
  shop_timezone text;
  walkin_start timestamptz := now();
  local_start timestamp without time zone;
  candidate record;
  new_booking_id uuid;
begin
  if length(trim(p_customer_name)) not between 1 and 100
     or length(trim(p_customer_phone)) not between 7 and 32 then
    raise exception 'Invalid walk-in details' using errcode = '22023';
  end if;

  select s.duration_min, sh.timezone
    into service_duration, shop_timezone
  from public.services s
  join public.shops sh on sh.id = s.shop_id
  where s.shop_id = p_shop_id
    and s.id = p_service_id
    and s.active;

  if not found then
    raise exception 'Service not found or inactive' using errcode = '22023';
  end if;

  local_start := walkin_start at time zone shop_timezone;

  for candidate in
    select b.id as barber_id, b.name as barber_name
    from public.barbers b
    join public.barber_services bs
      on bs.shop_id = b.shop_id and bs.barber_id = b.id
      and bs.service_id = p_service_id
    cross join lateral (
      select wh.opens_at, wh.closes_at, wh.closed
      from public.working_hours wh
      where wh.shop_id = b.shop_id
        and wh.weekday = extract(dow from local_start)::smallint
        and (wh.barber_id = b.id or wh.barber_id is null)
      order by (wh.barber_id is not null) desc
      limit 1
    ) hours
    where b.shop_id = p_shop_id
      and b.active
      and (p_barber_id is null or b.id = p_barber_id)
      and not hours.closed
      and local_start::time >= hours.opens_at
      and local_start + make_interval(mins => service_duration)
        <= local_start::date + hours.closes_at
      and not exists (
        select 1
        from public.time_off t
        where t.shop_id = p_shop_id
          and (t.barber_id is null or t.barber_id = b.id)
          and tstzrange(t.starts_at, t.ends_at, '[)')
            && tstzrange(walkin_start, walkin_start + make_interval(mins => service_duration), '[)')
      )
      and not exists (
        select 1
        from public.bookings bk
        where bk.shop_id = p_shop_id
          and bk.barber_id = b.id
          and bk.status in ('pending', 'confirmed', 'in_progress')
          and tstzrange(bk.starts_at, bk.ends_at, '[)')
            && tstzrange(walkin_start, walkin_start + make_interval(mins => service_duration), '[)')
      )
    order by b.sort_order, b.name
  loop
    begin
      insert into public.bookings (
        shop_id, barber_id, service_id, customer_name, customer_phone,
        starts_at, ends_at, status
      )
      values (
        p_shop_id, candidate.barber_id, p_service_id, trim(p_customer_name),
        trim(p_customer_phone), walkin_start,
        walkin_start + make_interval(mins => service_duration), 'in_progress'
      )
      returning id into new_booking_id;

      return query
      select new_booking_id, candidate.barber_id, candidate.barber_name,
        'in_progress'::text, walkin_start,
        walkin_start + make_interval(mins => service_duration);
      return;
    exception when exclusion_violation then
      continue;
    end;
  end loop;

  raise exception 'No barber is available to start this walk-in now'
    using errcode = '23P01';
end;
$$;

create or replace function public.manage_guest_booking(
  p_token_hash text,
  p_action text,
  p_new_start_at timestamptz default null
)
returns table (booking_id uuid, booking_status text, starts_at timestamptz, ends_at timestamptz)
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  current_booking public.bookings%rowtype;
  new_slot record;
  shop_timezone text;
begin
  select * into current_booking
  from public.bookings b
  where b.guest_token_hash = p_token_hash
    and b.customer_id is null
  for update;

  if not found or current_booking.status not in ('pending', 'confirmed') then
    raise exception 'Booking not found or no longer manageable' using errcode = 'P0002';
  end if;

  if p_action = 'cancel' then
    update public.bookings
      set status = 'cancelled'
      where id = current_booking.id;
  elsif p_action = 'reschedule'
    and p_new_start_at > now()
    and p_new_start_at <= now() + interval '90 days' then
    select timezone into shop_timezone
    from public.shops
    where id = current_booking.shop_id;

    update public.bookings
      set status = 'cancelled'
      where id = current_booking.id;

    select a.* into new_slot
    from public.available_slots(
      current_booking.shop_id,
      (p_new_start_at at time zone shop_timezone)::date,
      current_booking.service_id,
      current_booking.barber_id
    ) a
    where a.slot_start = p_new_start_at
    limit 1;

    if not found then
      raise exception 'That appointment slot is no longer available' using errcode = '23P01';
    end if;

    update public.bookings
      set starts_at = new_slot.slot_start,
          ends_at = new_slot.slot_end,
          schedule_version = schedule_version + 1,
          status = 'pending'
      where id = current_booking.id;
  else
    raise exception 'Unsupported booking action' using errcode = '22023';
  end if;

  return query
  select b.id, b.status, b.starts_at, b.ends_at
  from public.bookings b
  where b.id = current_booking.id;
end;
$$;

create or replace function public.manage_customer_booking(
  p_booking_id uuid,
  p_action text,
  p_new_start_at timestamptz default null
)
returns table (booking_id uuid, booking_status text, starts_at timestamptz, ends_at timestamptz)
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  current_booking public.bookings%rowtype;
  new_slot record;
  shop_timezone text;
begin
  select * into current_booking
  from public.bookings b
  where b.id = p_booking_id
    and b.customer_id = auth.uid()
  for update;

  if not found or current_booking.status not in ('pending', 'confirmed') then
    raise exception 'Booking not found or no longer manageable' using errcode = 'P0002';
  end if;

  if p_action = 'cancel' then
    update public.bookings
      set status = 'cancelled'
      where id = current_booking.id;
  elsif p_action = 'reschedule'
    and p_new_start_at > now()
    and p_new_start_at <= now() + interval '90 days' then
    select timezone into shop_timezone
    from public.shops
    where id = current_booking.shop_id;

    update public.bookings
      set status = 'cancelled'
      where id = current_booking.id;

    select a.* into new_slot
    from public.available_slots(
      current_booking.shop_id,
      (p_new_start_at at time zone shop_timezone)::date,
      current_booking.service_id,
      current_booking.barber_id
    ) a
    where a.slot_start = p_new_start_at
    limit 1;

    if not found then
      raise exception 'That appointment slot is no longer available' using errcode = '23P01';
    end if;

    update public.bookings
      set starts_at = new_slot.slot_start,
          ends_at = new_slot.slot_end,
          schedule_version = schedule_version + 1,
          status = 'pending'
      where id = current_booking.id;
  else
    raise exception 'Unsupported booking action' using errcode = '22023';
  end if;

  return query
  select b.id, b.status, b.starts_at, b.ends_at
  from public.bookings b
  where b.id = current_booking.id;
end;
$$;

create or replace function public.claim_due_reminders()
returns table (
  notification_id uuid,
  shop_id uuid,
  booking_id uuid,
  customer_phone text,
  customer_name text,
  service_name text,
  barber_name text,
  starts_at timestamptz,
  reminder_kind text,
  notification_consent boolean
)
language sql
security definer
set search_path = public, pg_temp
as $$
  with due as (
    select b.id as booking_id, b.shop_id, b.customer_phone, b.customer_name,
      s.name as service_name, br.name as barber_name, b.starts_at,
      b.notification_consent, b.schedule_version, n.kind
    from public.bookings b
    join public.services s on s.shop_id = b.shop_id and s.id = b.service_id
    join public.barbers br on br.shop_id = b.shop_id and br.id = b.barber_id
    join public.notification_log n
      on n.shop_id = b.shop_id and n.booking_id = b.id
      and n.schedule_version = b.schedule_version
    where b.status = 'confirmed'
      and b.notification_consent
      and n.kind = 'booking_confirmed'
      and (
        (n.status = 'queued' and n.attempted_at < now() - interval '10 minutes')
        or (n.status = 'failed' and n.attempted_at < now() - interval '30 minutes')
      )
    union all
    select b.id as booking_id, b.shop_id, b.customer_phone, b.customer_name,
      s.name as service_name, br.name as barber_name, b.starts_at,
      b.notification_consent, b.schedule_version,
      case
        when b.starts_at between now() + interval '23 hours'
          and now() + interval '24 hours 15 minutes' then 'reminder_24h'
        when b.starts_at between now() + interval '1 hour'
          and now() + interval '2 hours 15 minutes' then 'reminder_2h'
      end as kind
    from public.bookings b
    join public.services s on s.shop_id = b.shop_id and s.id = b.service_id
    join public.barbers br on br.shop_id = b.shop_id and br.id = b.barber_id
    where b.status = 'confirmed'
      and b.notification_consent
      and b.starts_at between now() + interval '1 hour'
        and now() + interval '24 hours 15 minutes'
      and not exists (
        select 1 from public.notification_log n
        where n.booking_id = b.id
          and n.schedule_version = b.schedule_version
          and n.kind = case
            when b.starts_at between now() + interval '23 hours'
              and now() + interval '24 hours 15 minutes' then 'reminder_24h'
            else 'reminder_2h'
          end
          and not (
            (n.status = 'queued' and n.attempted_at < now() - interval '10 minutes')
            or (n.status = 'failed' and n.attempted_at < now() - interval '30 minutes')
          )
      )
  ),
  inserted as (
    insert into public.notification_log (shop_id, booking_id, kind, schedule_version)
    select d.shop_id, d.booking_id, d.kind, d.schedule_version
    from due d
    on conflict (booking_id, kind, schedule_version) do update
      set status = 'queued',
          attempted_at = now(),
          error_message = null
      where (
        public.notification_log.status = 'failed'
        and public.notification_log.attempted_at < now() - interval '30 minutes'
      ) or (
        public.notification_log.status = 'queued'
        and public.notification_log.attempted_at < now() - interval '10 minutes'
      )
    returning id, shop_id, booking_id, kind, schedule_version
  )
  select i.id, d.shop_id, d.booking_id, d.customer_phone, d.customer_name,
    d.service_name, d.barber_name, d.starts_at, i.kind, d.notification_consent
  from inserted i
  join due d on d.booking_id = i.booking_id and d.kind = i.kind
    and d.schedule_version = i.schedule_version;
$$;

alter table public.shops enable row level security;
alter table public.profiles enable row level security;
alter table public.barbers enable row level security;
alter table public.services enable row level security;
alter table public.barber_services enable row level security;
alter table public.working_hours enable row level security;
alter table public.time_off enable row level security;
alter table public.bookings enable row level security;
alter table public.customer_preferences enable row level security;
alter table public.booking_rate_limits enable row level security;
alter table public.notification_log enable row level security;

create policy "shops are publicly readable"
  on public.shops for select using (true);
create policy "owners update their shop"
  on public.shops for update to authenticated
  using (public.is_shop_owner(id)) with check (public.is_shop_owner(id));

create policy "customers and owners read profiles"
  on public.profiles for select to authenticated
  using (id = auth.uid() or public.is_shop_owner(shop_id));
create policy "users update their own profile"
  on public.profiles for update to authenticated
  using (id = auth.uid())
  with check (id = auth.uid() and role = 'customer');

create policy "active barbers are publicly readable"
  on public.barbers for select using (active or public.is_shop_owner(shop_id));
create policy "owners manage barbers"
  on public.barbers for all to authenticated
  using (public.is_shop_owner(shop_id))
  with check (public.is_shop_owner(shop_id));
create policy "active services are publicly readable"
  on public.services for select using (active or public.is_shop_owner(shop_id));
create policy "owners manage services"
  on public.services for all to authenticated
  using (public.is_shop_owner(shop_id))
  with check (public.is_shop_owner(shop_id));
create policy "barber services are publicly readable"
  on public.barber_services for select using (true);
create policy "owners manage barber services"
  on public.barber_services for all to authenticated
  using (public.is_shop_owner(shop_id))
  with check (public.is_shop_owner(shop_id));
create policy "working hours are publicly readable"
  on public.working_hours for select using (true);
create policy "owners manage working hours"
  on public.working_hours for all to authenticated
  using (public.is_shop_owner(shop_id))
  with check (public.is_shop_owner(shop_id));
create policy "barbers read own time off"
  on public.time_off for select to authenticated
  using (public.is_shop_owner(shop_id) or public.is_shop_barber(shop_id, barber_id));
create policy "owners manage time off"
  on public.time_off for all to authenticated
  using (public.is_shop_owner(shop_id))
  with check (public.is_shop_owner(shop_id));
create policy "customers read own bookings"
  on public.bookings for select to authenticated
  using (
    customer_id = auth.uid()
    or public.is_shop_owner(shop_id)
    or public.is_shop_barber(shop_id, barber_id)
  );
create policy "owners manage bookings"
  on public.bookings for all to authenticated
  using (public.is_shop_owner(shop_id))
  with check (public.is_shop_owner(shop_id));
create policy "customers and owners read preferences"
  on public.customer_preferences for select to authenticated
  using (customer_id = auth.uid() or public.is_shop_owner(shop_id));
create policy "customers manage their preferences"
  on public.customer_preferences for all to authenticated
  using (customer_id = auth.uid() or public.is_shop_owner(shop_id))
  with check (customer_id = auth.uid() or public.is_shop_owner(shop_id));
create policy "owners read notification log"
  on public.notification_log for select to authenticated
  using (public.is_shop_owner(shop_id));

revoke all on public.booking_rate_limits from anon, authenticated;
revoke all on public.notification_log from anon, authenticated;
revoke insert, delete on public.profiles from anon, authenticated;
revoke update on public.profiles from authenticated;
grant select on public.shops, public.barbers, public.services,
  public.barber_services, public.working_hours to anon, authenticated;
grant select on public.profiles, public.time_off, public.bookings,
  public.customer_preferences, public.notification_log to authenticated;
grant insert, update, delete on public.barbers, public.services,
  public.barber_services, public.working_hours, public.time_off,
  public.bookings, public.shops to authenticated;
grant insert, update on public.customer_preferences to authenticated;

grant execute on function public.available_slots(uuid, date, uuid, uuid)
  to anon, authenticated;
grant execute on function public.create_booking(
  uuid, uuid, uuid, timestamptz, uuid, text, text, boolean, text, boolean
) to service_role;
grant execute on function public.consume_booking_rate_limit(uuid, text)
  to service_role;
grant execute on function public.create_walkin_booking(uuid, uuid, uuid, text, text)
  to service_role;
grant execute on function public.manage_guest_booking(text, text, timestamptz)
  to service_role;
grant execute on function public.manage_customer_booking(uuid, text, timestamptz)
  to authenticated;
grant execute on function public.claim_due_reminders() to service_role;
revoke all on function public.create_booking(
  uuid, uuid, uuid, timestamptz, uuid, text, text, boolean, text, boolean
) from public, anon, authenticated;
revoke all on function public.consume_booking_rate_limit(uuid, text)
  from public, anon, authenticated;
revoke all on function public.create_walkin_booking(uuid, uuid, uuid, text, text)
  from public, anon, authenticated;
revoke all on function public.manage_guest_booking(text, text, timestamptz)
  from public, anon, authenticated;
revoke all on function public.claim_due_reminders()
  from public, anon, authenticated;
revoke all on function public.manage_customer_booking(uuid, text, timestamptz)
  from public, anon;
grant execute on function public.manage_customer_booking(uuid, text, timestamptz)
  to authenticated;

revoke all on public.booking_rate_limits, public.notification_log from anon, authenticated;
grant select on public.notification_log to authenticated;
grant all on public.booking_rate_limits, public.notification_log to service_role;
grant all on public.shops, public.profiles, public.barbers, public.services,
  public.barber_services, public.working_hours, public.time_off, public.bookings,
  public.customer_preferences
  to service_role;

insert into public.services (shop_id, id, name, description, duration_min, price, display_order)
values
  ('10000000-0000-4000-8000-000000000001', '20000000-0000-4000-8000-000000000001', 'Black Dye', 'Professional black hair dye service.', 45, 50, 1),
  ('10000000-0000-4000-8000-000000000001', '20000000-0000-4000-8000-000000000002', 'Men Hair Cut', 'Clean and tailored haircut for men.', 30, 50, 2),
  ('10000000-0000-4000-8000-000000000001', '20000000-0000-4000-8000-000000000003', 'Ladies Hair Cut', 'Neat and stylish haircut for ladies.', 45, 70, 3),
  ('10000000-0000-4000-8000-000000000001', '20000000-0000-4000-8000-000000000004', 'Children Hair Cut', 'Neat haircut for children.', 30, 30, 4),
  ('10000000-0000-4000-8000-000000000001', '20000000-0000-4000-8000-000000000005', 'Black Dye + Hair Cut', 'Black dye combined with a professional haircut.', 60, 80, 5),
  ('10000000-0000-4000-8000-000000000001', '20000000-0000-4000-8000-000000000006', 'Express Service', 'Fast grooming service for clients on the move.', 30, 80, 6),
  ('10000000-0000-4000-8000-000000000001', '20000000-0000-4000-8000-000000000007', 'Shaving + Lining', 'Clean shave finished with a sharp line-up.', 30, 30, 7),
  ('10000000-0000-4000-8000-000000000001', '20000000-0000-4000-8000-000000000008', 'Shaving Only', 'Clean and professional shaving service.', 20, 20, 8),
  ('10000000-0000-4000-8000-000000000001', '20000000-0000-4000-8000-000000000009', 'Lining Only', 'Sharp and precise hairline finish.', 15, 20, 9),
  ('10000000-0000-4000-8000-000000000001', '20000000-0000-4000-8000-000000000010', 'Booking', 'Reserve your appointment with High Stars Barbershop.', 60, 350, 10)
on conflict (shop_id, name) do nothing;
