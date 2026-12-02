create extension if not exists pgcrypto;

create table public.tables (
  id uuid primary key default gen_random_uuid(),
  name text not null unique,
  hourly_rate numeric(8, 2) not null default 3.00 check (hourly_rate > 0),
  status text not null default 'Available' check (status in ('Available', 'Maintenance')),
  walk_in_occupied boolean not null default false,
  created_at timestamptz not null default now()
);

create table public.bookings (
  id uuid primary key default gen_random_uuid(),
  table_id uuid not null references public.tables(id) on delete restrict,
  customer_name text not null check (length(trim(customer_name)) between 1 and 100),
  customer_phone text not null check (length(trim(customer_phone)) between 5 and 30),
  booking_date date not null,
  start_time time not null,
  duration_hours integer not null check (duration_hours between 1 and 12),
  total_amount numeric(10, 2) not null check (total_amount > 0),
  payment_method text not null check (payment_method in ('Zaad', 'eDahab')),
  status text not null default 'Pending' check (status in ('Pending', 'Confirmed', 'Cancelled')),
  created_at timestamptz not null default now(),
  check (extract(second from start_time) = 0),
  check (
    extract(hour from start_time) * 60
      + extract(minute from start_time)
      + duration_hours * 60 <= 1440
  )
);

insert into public.tables (name) values
  ('Table 1'), ('Table 2'), ('Table 3'), ('Table 4'), ('Table 5'),
  ('Table 6'), ('Table 7'), ('Table 8'), ('Table 9'), ('Table 10')
on conflict (name) do nothing;

create index bookings_table_date_status_idx on public.bookings (table_id, booking_date, status);
create index bookings_date_idx on public.bookings (booking_date);

create or replace function public.prevent_booking_overlap()
returns trigger
language plpgsql
set search_path = public, pg_temp
as $$
declare
  booking_details_changed boolean;
begin
  if new.status in ('Pending', 'Confirmed') then
    if tg_op = 'INSERT' then
      booking_details_changed := true;
    else
      booking_details_changed :=
        new.table_id is distinct from old.table_id
        or new.booking_date is distinct from old.booking_date
        or new.start_time is distinct from old.start_time
        or new.duration_hours is distinct from old.duration_hours
        or new.total_amount is distinct from old.total_amount;
    end if;
    if booking_details_changed then
      if extract(hour from new.start_time) * 60
        + extract(minute from new.start_time)
        + new.duration_hours * 60 > 1440 then
        raise exception using
          errcode = '22023',
          message = 'The booking must end by midnight.';
      end if;
      if not exists (
        select 1
        from public.tables t
        where t.id = new.table_id
          and t.status = 'Available'
          and not t.walk_in_occupied
          and new.total_amount = round(t.hourly_rate * new.duration_hours, 2)
      ) then
        raise exception using
          errcode = '22023',
          message = 'The table is unavailable or the booking amount is incorrect.';
      end if;
    end if;
    perform pg_advisory_xact_lock(hashtextextended(new.table_id::text || new.booking_date::text, 0));
    if exists (
      select 1
      from public.bookings b
      where b.table_id = new.table_id
        and b.booking_date = new.booking_date
        and b.status in ('Pending', 'Confirmed')
        and b.id is distinct from new.id
        and (extract(hour from new.start_time) * 60 + extract(minute from new.start_time))
          < (extract(hour from b.start_time) * 60 + extract(minute from b.start_time) + b.duration_hours * 60)
        and (extract(hour from b.start_time) * 60 + extract(minute from b.start_time))
          < (extract(hour from new.start_time) * 60 + extract(minute from new.start_time) + new.duration_hours * 60)
    ) then
      raise exception using
        errcode = '23P01',
        message = 'This table is already booked for the selected time slot.';
    end if;
  end if;
  return new;
end;
$$;

create trigger bookings_prevent_overlap
before insert or update of table_id, booking_date, start_time, duration_hours, status
on public.bookings
for each row execute function public.prevent_booking_overlap();

create or replace function public.is_owner()
returns boolean
language sql
stable
set search_path = public, pg_temp
as $$
  select coalesce(auth.jwt() -> 'app_metadata' ->> 'role', '') = 'owner';
$$;

alter table public.tables enable row level security;
alter table public.bookings enable row level security;

create policy "Anyone can view tables"
  on public.tables for select
  to anon, authenticated
  using (true);

create policy "Owners manage tables"
  on public.tables for all
  to authenticated
  using (public.is_owner())
  with check (public.is_owner());

create policy "Anyone can create pending bookings"
  on public.bookings for insert
  to anon, authenticated
  with check (status = 'Pending');

create policy "Owners view bookings"
  on public.bookings for select
  to authenticated
  using (public.is_owner());

create policy "Owners manage bookings"
  on public.bookings for update
  to authenticated
  using (public.is_owner())
  with check (public.is_owner());

grant select on public.tables to anon, authenticated;
grant insert on public.bookings to anon, authenticated;
grant select, update on public.bookings to authenticated;
grant insert, update, delete on public.tables to authenticated;
grant select, update on public.tables to service_role;
grant select, insert, update on public.bookings to service_role;
