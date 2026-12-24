begin;
create table if not exists public.schools (
  id uuid primary key default gen_random_uuid(),
  name text not null unique check (char_length(name) between 1 and 60),
  active boolean not null default true
);
create table if not exists public.couriers (
  id uuid primary key default gen_random_uuid(),
  school_id uuid not null references public.schools(id),
  building text not null check (normalize_building(building) is not distinct from building),
  name text not null check (char_length(name) between 1 and 24),
  username text not null unique check (username ~ '^[a-z0-9_-]{3,40}$'),
  password_hash text not null,
  enabled boolean not null default false,
  online boolean not null default false,
  payment_path text,
  created_at timestamptz not null default now(),
  unique (id,school_id,building)
);
create index if not exists courier_school_all on public.couriers(school_id);
create unique index if not exists courier_active_route on public.couriers(school_id,building) where enabled;
create table if not exists public.courier_sessions (
  token_hash text primary key,
  courier_id uuid not null references public.couriers(id),
  expires_at timestamptz not null
);
create index if not exists courier_sessions_owner on public.courier_sessions(courier_id);
alter table public.orders add column if not exists school_id uuid references public.schools(id);
alter table public.orders add column if not exists school_name text;
alter table public.orders add column if not exists courier_id uuid;
alter table public.orders add column if not exists courier_name text;
alter table public.orders add column if not exists payment_code_path text;
alter table public.orders add column if not exists delivery_accepted_at timestamptz;
do $$ begin
  if not exists(select 1 from pg_constraint where conrelid='public.orders'::regclass and conname='orders_courier_route') then
    alter table public.orders add constraint orders_courier_route foreign key(courier_id, school_id, building) references public.couriers(id, school_id, building);
    alter table public.orders add constraint orders_scoped_payment check (
      (school_id is null and courier_id is null and payment_code_path is null) or
      (school_id is not null and building is not null and courier_id is not null and payment_code_path is not null and school_name is not null and courier_name is not null)
    );
  end if;
end $$;
create index if not exists orders_courier_created on public.orders(courier_id,created_at desc,id desc) where courier_id is not null;
create index if not exists orders_school_created on public.orders(school_id,created_at desc) where school_id is not null;
alter table public.schools enable row level security;
alter table public.couriers enable row level security;
alter table public.courier_sessions enable row level security;
revoke all on public.schools, public.couriers, public.courier_sessions from public,anon,authenticated;
grant select,insert,update,delete on public.schools, public.couriers, public.courier_sessions to service_role;

-- Uses the existing server-side price and item rules. Payment and dispatch scope are
-- snapped in the same transaction; a replacement QR only applies to new orders.
create or replace function public.create_pickup_order_v4(
  p_customer_id uuid,p_request_id uuid,p_service text,p_name text,p_building text,p_room text,
  p_phone text,p_items jsonb,p_expected_amount integer,p_is_test boolean,p_school_id uuid,p_allow_legacy boolean default false
) returns jsonb language plpgsql security invoker set search_path=public as $$
declare s site_settings; o orders; b text; r text; item jsonb; clean_items jsonb:='[]'::jsonb;
  c customers; campus schools; runner couriers; code text; location text; item_note text; heavy boolean; locker boolean;
  normal_count integer:=0; heavy_count integer:=0; normal_amount integer:=0;
  rain_amount integer:=0; heavy_amount integer:=0; price integer; breakdown jsonb;
begin
  select * into c from customers where id=p_customer_id for update;
  if not found then raise exception 'INVALID_CUSTOMER'; end if;
  select * into o from orders where customer_id=p_customer_id and request_id=p_request_id;
  if found then return to_jsonb(o); end if;
  if c.phone is distinct from p_phone then raise exception 'INVALID_CUSTOMER'; end if;
  b:=normalize_building(p_building);
  r:=regexp_replace(btrim(normalize(p_room,NFKC)),'(宿舍|室)$','');
  if b is null or r is null or char_length(r) not between 1 and 20 or r !~ '^[[:alnum:]-]+$' then raise exception 'INVALID_ADDRESS'; end if;
  if p_service not in ('food','parcel') or p_service is null then raise exception 'INVALID_ITEMS'; end if;
  if p_items is null or jsonb_typeof(p_items)<>'array' then raise exception 'INVALID_ITEMS'; end if;
  if jsonb_array_length(p_items) not between 1 and 20 then raise exception 'INVALID_ITEMS'; end if;
  if p_service='food' and jsonb_array_length(p_items)<>1 then raise exception 'INVALID_ITEMS'; end if;
  for item in select value from jsonb_array_elements(p_items) loop
    if jsonb_typeof(item)<>'object' or jsonb_typeof(item->'pickup_code') is distinct from 'string'
      or jsonb_typeof(item->'location') is distinct from 'string'
      or jsonb_typeof(item->'note') is distinct from 'string'
      or jsonb_typeof(item->'is_heavy') is distinct from 'boolean'
      or jsonb_typeof(item->'is_locker') is distinct from 'boolean' then raise exception 'INVALID_ITEMS'; end if;
    code:=btrim(item->>'pickup_code');location:=btrim(item->>'location');item_note:=btrim(item->>'note');
    heavy:=(item->>'is_heavy')::boolean;locker:=(item->>'is_locker')::boolean;
    if char_length(code) not between 1 and 80 or char_length(location) not between 1 and 100
      or char_length(item_note)>300 or (locker and char_length(item_note)=0)
      or (p_service='food' and (heavy or locker)) then raise exception 'INVALID_ITEMS'; end if;
    if heavy then heavy_count:=heavy_count+1; else normal_count:=normal_count+1; end if;
    clean_items:=clean_items||jsonb_build_array(jsonb_build_object('pickup_code',code,'location',location,'note',item_note,'is_heavy',heavy,'is_locker',locker));
  end loop;
  select * into s from site_settings where id=1 for share;
  if not s.is_open then raise exception 'SHOP_CLOSED'; end if;
  if p_school_id is not null then
    if c.profile->>'school_id' is distinct from p_school_id::text or c.profile->>'building' is distinct from b
      or c.profile->>'room' is distinct from r or c.profile->>'name' is distinct from p_name then raise exception 'PROFILE_MISMATCH'; end if;
    select * into campus from schools where id=p_school_id and active for share;
    if not found then raise exception 'SCHOOL_UNAVAILABLE'; end if;
    select * into runner from couriers where school_id=campus.id and building=b and enabled and online and payment_path is not null for share;
    if not found then raise exception 'ROUTE_UNAVAILABLE'; end if;
  elsif not p_allow_legacy or exists(select 1 from schools) or c.profile->>'school_id' is not null then
    raise exception 'SCHOOL_REQUIRED';
  elsif s.payment_path is null then
    raise exception 'PAYMENT_NOT_READY';
  end if;
  if p_service='food' then
    price:=case when s.weather='rainy' then s.rainy_price else s.sunny_price end;
    breakdown:=null;
  else
    normal_amount:=case normal_count when 0 then 0 when 1 then 200 when 2 then 350 when 3 then 500 else 700+(normal_count-4)*200 end;
    rain_amount:=case when s.weather='rainy' then normal_count*100 else 0 end;
    heavy_amount:=heavy_count*500;
    price:=normal_amount+rain_amount+heavy_amount;
    breakdown:=jsonb_build_object('normal_count',normal_count,'heavy_count',heavy_count,'normal_amount',normal_amount,'rain_amount',rain_amount,'heavy_amount',heavy_amount,'total',price);
  end if;
  if p_expected_amount is distinct from price then raise exception 'PRICE_CHANGED'; end if;
  insert into orders(customer_id,request_id,service,name,dorm,building,room,phone,pickup_code,note,items,price_breakdown,amount,weather,is_test,school_id,school_name,courier_id,courier_name,payment_code_path)
  values(p_customer_id,p_request_id,p_service,p_name,b||' '||r||'室',b,r,p_phone,
    clean_items->0->>'pickup_code',clean_items->0->>'note',clean_items,breakdown,price,s.weather,coalesce(p_is_test,true),campus.id,campus.name,runner.id,runner.name,runner.payment_path)
  returning * into o;
  return to_jsonb(o);
end $$;

revoke all on function public.create_pickup_order_v4(uuid,uuid,text,text,text,text,text,jsonb,integer,boolean,uuid,boolean) from public,anon,authenticated;
grant execute on function public.create_pickup_order_v4(uuid,uuid,text,text,text,text,text,jsonb,integer,boolean,uuid,boolean) to service_role;

create or replace function public.manage_courier_order(p_order_id uuid,p_action text,p_courier_id uuid default null,p_is_test boolean default null)
returns jsonb language plpgsql security invoker set search_path=public as $$
declare o orders; runner couriers;
begin
  if p_courier_id is not null then
    select * into runner from couriers where id=p_courier_id and enabled for share;
    if not found then raise exception 'FORBIDDEN'; end if;
  end if;
  select * into o from orders where id=p_order_id for update;
  if not found then raise exception 'ORDER_NOT_FOUND'; end if;
  if p_courier_id is not null and
    ((o.courier_id,o.school_id,o.building) is distinct from (runner.id,runner.school_id,runner.building) or o.is_test is distinct from p_is_test) then raise exception 'ORDER_NOT_FOUND'; end if;
  if p_courier_id is null and o.courier_id is null then
    return change_order_state(p_order_id,p_action,null);
  end if;
  if p_action='confirm_payment' then
    if p_courier_id is null then raise exception 'COURIER_PAYMENT_ONLY'; end if;
    if o.status<>'pending_verification' then raise exception 'INVALID_TRANSITION'; end if;
    update orders set payment_confirmed_at=coalesce(payment_confirmed_at,now()),updated_at=now() where id=o.id returning * into o;
  elsif p_action='accept' then
    if p_courier_id is null then raise exception 'FORBIDDEN'; end if;
    if o.status<>'pending_verification' or o.payment_confirmed_at is null then raise exception 'PAYMENT_UNCONFIRMED'; end if;
    update orders set delivery_accepted_at=coalesce(delivery_accepted_at,now()),updated_at=now() where id=o.id returning * into o;
  elsif p_action='complete' then
    if p_courier_id is null then raise exception 'FORBIDDEN'; end if;
    if o.delivery_accepted_at is null then raise exception 'DELIVERY_UNACCEPTED'; end if;
    if o.status='completed' then return to_jsonb(o); end if;
    if o.status<>'pending_verification' or o.payment_confirmed_at is null then raise exception 'INVALID_TRANSITION'; end if;
    update orders set status='completed',updated_at=now() where id=o.id returning * into o;
  elsif p_action='cancel' and p_courier_id is null then
    return change_order_state(p_order_id,p_action,null);
  else raise exception 'FORBIDDEN'; end if;
  return to_jsonb(o);
end $$;
revoke all on function public.manage_courier_order(uuid,text,uuid,boolean) from public,anon,authenticated;
grant execute on function public.manage_courier_order(uuid,text,uuid,boolean) to service_role;

-- Lock the same courier row used by checkout before revoking processing access.
create or replace function public.set_courier_access(p_courier_id uuid,p_enabled boolean,p_password_hash text)
returns boolean language plpgsql security invoker set search_path=public as $$
declare runner couriers;
begin
  select * into runner from couriers where id=p_courier_id for update;
  if not found then return false; end if;
  if p_enabled=false and exists(select 1 from orders where courier_id=runner.id and status in ('pending_payment','pending_verification')) then
    raise exception 'COURIER_HAS_OPEN_ORDERS';
  end if;
  update couriers set enabled=coalesce(p_enabled,enabled),online=case when p_enabled=false then false else online end,
    password_hash=coalesce(p_password_hash,password_hash) where id=runner.id;
  if p_enabled=false or p_password_hash is not null then delete from courier_sessions where courier_id=runner.id; end if;
  return true;
end $$;
revoke all on function public.set_courier_access(uuid,boolean,text) from public,anon,authenticated;
grant execute on function public.set_courier_access(uuid,boolean,text) to service_role;

create or replace function public.courier_income(p_courier_id uuid,p_is_test boolean)
returns jsonb language sql stable security invoker set search_path=public as $$
  select jsonb_build_object('amount',coalesce(sum(amount),0),'count',count(*))
  from orders where courier_id=p_courier_id and is_test=p_is_test and payment_confirmed_at is not null
    and status in ('pending_verification','completed');
$$;
revoke all on function public.courier_income(uuid,boolean) from public,anon,authenticated;
grant execute on function public.courier_income(uuid,boolean) to service_role;
create or replace function public.admin_income_summary(p_at timestamptz default now())
returns jsonb language sql stable security invoker set search_path=public as $$
  with boundaries as (
    select
      date_trunc('day',p_at at time zone 'Asia/Shanghai') at time zone 'Asia/Shanghai' as day_start,
      date_trunc('week',p_at at time zone 'Asia/Shanghai') at time zone 'Asia/Shanghai' as week_start,
      date_trunc('month',p_at at time zone 'Asia/Shanghai') at time zone 'Asia/Shanghai' as month_start
  ), receipts as (
    select amount,payment_confirmed_at from orders
    where status in ('pending_verification','completed')
      and is_test=false and courier_id is null
      and payment_confirmed_at is not null and payment_confirmed_at<=p_at
  )
  select jsonb_build_object(
    'day',jsonb_build_object('amount',coalesce(sum(amount) filter(where payment_confirmed_at>=day_start),0),'count',count(*) filter(where payment_confirmed_at>=day_start)),
    'week',jsonb_build_object('amount',coalesce(sum(amount) filter(where payment_confirmed_at>=week_start),0),'count',count(*) filter(where payment_confirmed_at>=week_start)),
    'month',jsonb_build_object('amount',coalesce(sum(amount) filter(where payment_confirmed_at>=month_start),0),'count',count(*) filter(where payment_confirmed_at>=month_start)),
    'total',jsonb_build_object('amount',coalesce(sum(amount),0),'count',count(*)),
    'timezone','Asia/Shanghai','as_of',p_at
  ) from receipts cross join boundaries;
$$;

revoke all on function public.admin_income_summary(timestamptz) from public,anon,authenticated;
grant execute on function public.admin_income_summary(timestamptz) to service_role;

commit;
