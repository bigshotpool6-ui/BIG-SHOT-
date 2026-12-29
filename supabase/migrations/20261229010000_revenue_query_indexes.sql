create index if not exists bookings_revenue_cash_idx
  on public.bookings (status, payment_method, currency)
  where payment_method = 'Cash';

create index if not exists pool_sessions_revenue_cash_idx
  on public.pool_sessions (status, payment_method, ended_at)
  where payment_method = 'Cash';
