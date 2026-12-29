create table public.pool_sessions (
  id uuid primary key default gen_random_uuid(),
  table_id uuid not null references public.tables(id) on delete restrict,
  session_type text not null check (session_type in ('WalkIn')),
  customer_name text not null default 'Walk-in',
  currency text not null check (currency in ('USD', 'SLSH')),
  payment_method text not null check (payment_method in ('Zaad', 'eDahab', 'Cash')),
  total_amount numeric(10, 2) check (total_amount >= 0),
  deposit_amount numeric(10, 2) check (deposit_amount >= 0),
  duration_minutes integer not null check (duration_minutes between 1 and 1440),
  started_at timestamptz not null default now(),
  ended_at timestamptz,
  status text not null default 'Active' check (status in ('Active', 'Ended')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  check (ended_at is null or ended_at >= started_at),
  check ((status = 'Active' and ended_at is null) or (status = 'Ended' and ended_at is not null))
);


create index pool_sessions_active_table_idx
  on public.pool_sessions (table_id)
  where status = 'Active';
create index pool_sessions_created_at_idx
  on public.pool_sessions (created_at);

alter table public.pool_sessions enable row level security;

create policy "Owners manage pool sessions"
  on public.pool_sessions for all
  to authenticated
  using (public.is_owner())
  with check (public.is_owner());

grant select, insert, update, delete on public.pool_sessions to authenticated;
grant select, insert, update, delete on public.pool_sessions to service_role;
