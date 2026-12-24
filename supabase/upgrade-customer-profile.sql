-- 云端用户资料与多浏览器会话。手机号识别升级见 upgrade-phone-identity.sql。
alter table public.customers add column if not exists profile jsonb;
create table if not exists public.customer_sessions (
  token_hash text primary key,
  customer_id uuid not null references public.customers(id) on delete cascade,
  created_at timestamptz not null default now(),
  expires_at timestamptz not null
);
create index if not exists customer_sessions_customer on public.customer_sessions(customer_id);
alter table public.customer_sessions enable row level security;
revoke all on public.customer_sessions from anon,authenticated;
grant all on public.customer_sessions to service_role;
