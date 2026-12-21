begin;

select plan(3);

insert into public.shops (id, name, slug, owner_phone)
values (
  '30000000-0000-4000-8000-000000000001',
  'Booking test shop',
  'booking-test-shop',
  '+260975559000'
);

insert into public.services (id, shop_id, name, duration_min, price)
values (
  '40000000-0000-4000-8000-000000000001',
  '30000000-0000-4000-8000-000000000001',
  'Test cut',
  30,
  50
);

insert into public.barbers (id, shop_id, name)
values (
  '50000000-0000-4000-8000-000000000001',
  '30000000-0000-4000-8000-000000000001',
  'Test barber'
);

insert into public.barber_services (shop_id, barber_id, service_id)
values (
  '30000000-0000-4000-8000-000000000001',
  '50000000-0000-4000-8000-000000000001',
  '40000000-0000-4000-8000-000000000001'
);

insert into public.working_hours (shop_id, weekday, opens_at, closes_at, closed)
values (
  '30000000-0000-4000-8000-000000000001',
  1,
  '09:00',
  '11:00',
  false
);

select is(
  (select count(*) from public.available_slots(
    '30000000-0000-4000-8000-000000000001',
    date '2030-01-07',
    '40000000-0000-4000-8000-000000000001',
    '50000000-0000-4000-8000-000000000001'
  )),
  7::bigint,
  '30-minute service offers seven 15-minute-start slots in two open hours'
);

insert into public.bookings (
  shop_id, barber_id, service_id, customer_name, customer_phone, starts_at, ends_at, status
)
values (
  '30000000-0000-4000-8000-000000000001',
  '50000000-0000-4000-8000-000000000001',
  '40000000-0000-4000-8000-000000000001',
  'Test customer',
  '+260975559001',
  '2030-01-07 09:00:00+02',
  '2030-01-07 09:30:00+02',
  'confirmed'
);

select is(
  (select count(*) from public.available_slots(
    '30000000-0000-4000-8000-000000000001',
    date '2030-01-07',
    '40000000-0000-4000-8000-000000000001',
    '50000000-0000-4000-8000-000000000001'
  )),
  5::bigint,
  'booked interval removes every overlapping start time'
);

select throws_ok(
  $$
    insert into public.bookings (
      shop_id, barber_id, service_id, customer_name, customer_phone, starts_at, ends_at, status
    )
    values (
      '30000000-0000-4000-8000-000000000001',
      '50000000-0000-4000-8000-000000000001',
      '40000000-0000-4000-8000-000000000001',
      'Second customer',
      '+260975559002',
      '2030-01-07 09:15:00+02',
      '2030-01-07 09:45:00+02',
      'pending'
    )
  $$,
  '23P01',
  'overlapping appointments for one barber are rejected by the database'
);

select * from finish();
rollback;
