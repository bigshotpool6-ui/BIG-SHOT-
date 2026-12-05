create or replace function public.is_valid_ussd_format(template text)
returns boolean
language sql
immutable
set search_path = public, pg_temp
as $$
  select template is not null
    and length(template) between 1 and 160
    and length(template) - length(replace(template, '{merchant}', '')) = length('{merchant}')
    and length(template) - length(replace(template, '{amount}', '')) = length('{amount}')
    and replace(replace(template, '{merchant}', ''), '{amount}', '') ~ '^[0-9*#]+$';
$$;

create table public.hall_settings (
  id boolean primary key default true check (id),
  hourly_rate_usd numeric(10, 2) not null check (hourly_rate_usd > 0),
  hourly_rate_slsh numeric(10, 2) check (hourly_rate_slsh > 0),
  zaad_merchant_usd text,
  zaad_merchant_slsh text,
  edahab_merchant_usd text,
  edahab_merchant_slsh text,
  zaad_ussd_format_usd text not null default '*880*{merchant}*{amount}#'
    check (public.is_valid_ussd_format(zaad_ussd_format_usd)),
  zaad_ussd_format_slsh text not null default '*880*{merchant}*{amount}#'
    check (public.is_valid_ussd_format(zaad_ussd_format_slsh)),
  edahab_ussd_format_usd text not null default '*110*{merchant}*{amount}#'
    check (public.is_valid_ussd_format(edahab_ussd_format_usd)),
  edahab_ussd_format_slsh text not null default '*110*{merchant}*{amount}#'
    check (public.is_valid_ussd_format(edahab_ussd_format_slsh)),
  updated_at timestamptz not null default now()
);

insert into public.hall_settings (id, hourly_rate_usd)
select true, coalesce(
  (select hourly_rate from public.tables order by name collate "C" limit 1),
  3.00
)
on conflict (id) do nothing;

update public.tables
set hourly_rate = (select hourly_rate_usd from public.hall_settings where id = true)
where hourly_rate is distinct from (select hourly_rate_usd from public.hall_settings where id = true);

alter table public.tables
  alter column hourly_rate type numeric(10, 2);

alter table public.bookings
  add column booking_type text not null default 'Fixed'
    check (booking_type in ('Fixed', 'Open')),
  add column currency text not null default 'USD'
    check (currency in ('USD', 'SLSH')),
  add column deposit_amount numeric(10, 2) check (deposit_amount > 0),
  add column session_started_at timestamptz,
  add column session_ended_at timestamptz,
  add column session_status text check (session_status in ('Active', 'Ended')),
  add column final_total numeric(10, 2) check (final_total >= 0);

do $$
declare
  constraint_record record;
begin
  for constraint_record in
    select conname
    from pg_constraint
    where conrelid = 'public.bookings'::regclass
      and contype = 'c'
      and pg_get_constraintdef(oid) like '%1440%'
  loop
    execute format('alter table public.bookings drop constraint %I', constraint_record.conname);
  end loop;
end;
$$;

alter table public.bookings
  add constraint bookings_fixed_end_by_midnight_check check (
    booking_type = 'Open'
    or extract(hour from start_time) * 60
      + extract(minute from start_time)
      + duration_hours * 60 <= 1440
  );

alter table public.bookings
  add constraint bookings_session_state_check check (
    (booking_type = 'Fixed'
      and deposit_amount is null
      and session_started_at is null
      and session_ended_at is null
      and session_status is null
      and final_total is null)
    or
    (booking_type = 'Open' and deposit_amount is not null and (
      (session_status is null and session_started_at is null and session_ended_at is null and final_total is null)
      or (session_status = 'Active' and session_started_at is not null and session_ended_at is null and final_total is null)
      or (session_status = 'Ended' and session_started_at is not null and session_ended_at is not null and final_total is not null)
    ))
  ),
  add constraint bookings_session_time_check check (
    session_ended_at is null or session_ended_at >= session_started_at
  );

create index bookings_active_open_sessions_idx
  on public.bookings (table_id)
  where booking_type = 'Open' and session_status = 'Active';

create or replace function public.sync_legacy_table_rate()
returns trigger
language plpgsql
set search_path = public, pg_temp
as $$
begin
  if new.hourly_rate_usd is distinct from old.hourly_rate_usd then
    update public.tables
    set hourly_rate = new.hourly_rate_usd
    where hourly_rate is distinct from new.hourly_rate_usd;
  end if;
  return new;
end;
$$;

create trigger hall_settings_sync_legacy_table_rate
after update of hourly_rate_usd on public.hall_settings
for each row execute function public.sync_legacy_table_rate();

create or replace function public.enforce_global_table_rate()
returns trigger
language plpgsql
set search_path = public, pg_temp
as $$
begin
  new.hourly_rate := (select hourly_rate_usd from public.hall_settings where id = true);
  return new;
end;
$$;

create trigger tables_use_global_hourly_rate
before insert or update of hourly_rate on public.tables
for each row execute function public.enforce_global_table_rate();

create or replace function public.protect_booking_session_fields()
returns trigger
language plpgsql
set search_path = public, pg_temp
as $$
declare
  session_fields_changed boolean;
begin
  if tg_op = 'INSERT' then
    session_fields_changed :=
      new.session_started_at is not null
      or new.session_ended_at is not null
      or new.session_status is not null
      or new.final_total is not null;
  else
    session_fields_changed :=
      new.session_started_at is distinct from old.session_started_at
      or new.session_ended_at is distinct from old.session_ended_at
      or new.session_status is distinct from old.session_status
      or new.final_total is distinct from old.final_total;
  end if;

  if session_fields_changed
    and coalesce(auth.role(), '') <> 'service_role'
    and not public.is_owner() then
    raise exception using
      errcode = '42501',
      message = 'Only the hall owner can manage Open Table session records.';
  end if;
  return new;
end;
$$;

create trigger bookings_protect_session_fields
before insert or update of session_started_at, session_ended_at, session_status, final_total
on public.bookings
for each row execute function public.protect_booking_session_fields();

drop trigger if exists bookings_prevent_overlap on public.bookings;

create or replace function public.prevent_booking_overlap()
returns trigger
language plpgsql
set search_path = public, pg_temp
as $$
declare
  booking_details_changed boolean;
  configured_rate numeric(10, 2);
  booking_start timestamp;
  booking_end timestamp;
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
        or new.total_amount is distinct from old.total_amount
        or new.booking_type is distinct from old.booking_type
        or new.currency is distinct from old.currency
        or new.deposit_amount is distinct from old.deposit_amount;
    end if;

    perform pg_advisory_xact_lock(hashtextextended(new.table_id::text, 0));

    if booking_details_changed then
      select case new.currency
        when 'USD' then hourly_rate_usd
        when 'SLSH' then hourly_rate_slsh
      end
      into configured_rate
      from public.hall_settings
      where id = true;

      if configured_rate is null
        or new.total_amount <> round(configured_rate * new.duration_hours, 2)
        or (new.booking_type = 'Open' and (
          new.duration_hours <> 1
          or new.deposit_amount <> round(configured_rate, 2)
        ))
        or (new.booking_type = 'Fixed' and new.deposit_amount is not null) then
        raise exception using
          errcode = '22023',
          message = 'The booking amount or currency is incorrect.';
      end if;

      if not exists (
        select 1
        from public.tables t
        where t.id = new.table_id
          and t.status = 'Available'
          and not t.walk_in_occupied
      ) then
        raise exception using
          errcode = '22023',
          message = 'The table is unavailable.';
      end if;

    end if;

    if exists (
      select 1
      from public.bookings active_session
      where active_session.table_id = new.table_id
        and active_session.id is distinct from new.id
        and active_session.status = 'Confirmed'
        and active_session.booking_type = 'Open'
        and active_session.session_status = 'Active'
    ) then
      raise exception using
        errcode = '23P01',
        message = 'This table has an active open session.';
    end if;

    booking_start := new.booking_date + new.start_time;
    booking_end := case
      when new.booking_type = 'Open' then new.booking_date + interval '1 day'
      else booking_start + new.duration_hours * interval '1 hour'
    end;

    if exists (
      select 1
      from public.bookings b
      where b.table_id = new.table_id
        and b.status in ('Pending', 'Confirmed')
        and b.id is distinct from new.id
        and not (b.booking_type = 'Open' and b.session_status = 'Ended')
        and booking_start < (
          case
            when b.booking_type = 'Open' then b.booking_date + interval '1 day'
            else b.booking_date + b.start_time + b.duration_hours * interval '1 hour'
          end
        )
        and (b.booking_date + b.start_time) < booking_end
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
before insert or update of table_id, booking_date, start_time, duration_hours, total_amount, booking_type, currency, deposit_amount, status
on public.bookings
for each row execute function public.prevent_booking_overlap();

alter table public.hall_settings enable row level security;

create policy "Anyone can view hall settings"
  on public.hall_settings for select
  to anon, authenticated
  using (true);

create policy "Owners manage hall settings"
  on public.hall_settings for all
  to authenticated
  using (public.is_owner())
  with check (public.is_owner());

grant select on public.hall_settings to anon, authenticated;
grant update on public.hall_settings to authenticated;
grant select, insert, update on public.hall_settings to service_role;
