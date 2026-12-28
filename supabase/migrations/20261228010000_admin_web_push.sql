create table public.admin_push_subscriptions (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  endpoint text not null,
  subscription jsonb not null,
  created_at timestamptz not null default now(),
  unique (user_id, endpoint)
);

create table public.booking_time_up_push_deliveries (
  booking_id uuid not null references public.bookings(id) on delete cascade,
  subscription_id uuid not null references public.admin_push_subscriptions(id) on delete cascade,
  delivered_at timestamptz not null default now(),
  primary key (booking_id, subscription_id)
);

alter table public.admin_push_subscriptions enable row level security;
alter table public.booking_time_up_push_deliveries enable row level security;

grant select, insert, update, delete on public.admin_push_subscriptions to service_role;
grant select, insert, update, delete on public.booking_time_up_push_deliveries to service_role;
