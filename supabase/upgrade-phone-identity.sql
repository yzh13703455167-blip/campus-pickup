-- 按项目所有者明确要求：仅填写手机号即可恢复该号码资料与全部订单，无短信验证。
-- 这不是手机号所有权验证；业务数据仍只允许服务端访问。
alter table public.customers add column if not exists phone text check (phone is null or phone ~ '^1[3-9][0-9]{9}$');
create index if not exists customers_phone on public.customers(phone);
create index if not exists orders_phone_created on public.orders(phone,created_at desc,id desc);

-- 兼容旧浏览器身份，不删除、不改写历史订单。
update public.customers c set phone=coalesce(
  case when c.profile->>'phone' ~ '^1[3-9][0-9]{9}$' then c.profile->>'phone' end,
  (select o.phone from public.orders o where o.customer_id=c.id order by o.created_at desc,o.id desc limit 1)
) where c.phone is null;
create table if not exists public.phone_accounts (
  phone text primary key check (phone ~ '^1[3-9][0-9]{9}$'),
  customer_id uuid not null references public.customers(id),
  created_at timestamptz not null default now()
);
insert into public.phone_accounts(phone,customer_id)
select distinct on (phone) phone,id from public.customers where phone is not null
order by phone,(profile is not null) desc,created_at,id
on conflict(phone) do nothing;
alter table public.phone_accounts enable row level security;
revoke all on public.phone_accounts from anon,authenticated;
grant all on public.phone_accounts to service_role;

create or replace function public.phone_sign_in(p_phone text,p_token_hash text)
returns uuid language plpgsql security invoker set search_path=public as $$
declare owner_id uuid;
begin
  if p_phone is null or p_phone !~ '^1[3-9][0-9]{9}$' or p_token_hash is null or p_token_hash !~ '^[a-f0-9]{64}$' then raise exception 'INVALID_PHONE'; end if;
  perform pg_advisory_xact_lock(hashtextextended(p_phone,0));
  select customer_id into owner_id from phone_accounts where phone=p_phone;
  if owner_id is null then
    insert into customers(token_hash,phone) values(p_token_hash,p_phone) returning id into owner_id;
    insert into phone_accounts(phone,customer_id) values(p_phone,owner_id);
  end if;
  delete from customer_sessions where customer_id=owner_id and expires_at<now();
  insert into customer_sessions(token_hash,customer_id,expires_at) values(p_token_hash,owner_id,now()+interval '1 year');
  return owner_id;
end $$;
revoke all on function public.phone_sign_in(text,text) from public,anon,authenticated;
grant execute on function public.phone_sign_in(text,text) to service_role;

create or replace function public.change_order_state(p_order_id uuid, p_action text, p_customer_id uuid default null)
returns jsonb language plpgsql security definer set search_path = public as $$
declare o orders;
begin
  select * into o from orders where id=p_order_id for update;
  if not found then raise exception 'ORDER_NOT_FOUND'; end if;
  if p_action='mark_paid' then
    if p_customer_id is null or not (o.customer_id = p_customer_id or exists (select 1 from customers c where c.id=p_customer_id and c.phone=o.phone)) then raise exception 'ORDER_NOT_FOUND'; end if;
    if o.status='pending_payment' then
      update orders set status='pending_verification', updated_at=now() where id=o.id returning * into o;
    elsif o.status <> 'pending_verification' then raise exception 'INVALID_TRANSITION'; end if;
  elsif p_customer_id is not null then raise exception 'FORBIDDEN';
  elsif p_action='confirm_payment' then
    if o.status not in ('pending_payment','pending_verification') then raise exception 'INVALID_TRANSITION'; end if;
    update orders set status='pending_verification', payment_confirmed_at=coalesce(payment_confirmed_at,now()), updated_at=now()
    where id=o.id returning * into o;
  elsif p_action='complete' then
    if o.status <> 'pending_verification' or o.payment_confirmed_at is null then raise exception 'PAYMENT_UNCONFIRMED'; end if;
    update orders set status='completed',updated_at=now() where id=o.id returning * into o;
  elsif p_action='cancel' then
    if o.status not in ('pending_payment','pending_verification') then raise exception 'INVALID_TRANSITION'; end if;
    update orders set status='cancelled',updated_at=now() where id=o.id returning * into o;
  else raise exception 'INVALID_ACTION'; end if;
  return to_jsonb(o);
end $$;

