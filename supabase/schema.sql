-- 在 Supabase SQL Editor 中一次执行。可重复运行，不会覆盖现有订单、密码和设置。
create table if not exists public.site_settings (
  id integer primary key default 1 check (id = 1),
  site_name text not null default '校园代取' check (char_length(site_name) between 1 and 24),
  is_open boolean not null default true,
  weather text not null default 'sunny' check (weather in ('sunny','rainy')),
  sunny_price integer not null default 200 check (sunny_price between 1 and 100000),
  rainy_price integer not null default 300 check (rainy_price between 1 and 100000),
  payment_path text,
  admin_password_hash text,
  auth_version integer not null default 1,
  updated_at timestamptz not null default now()
);
insert into public.site_settings(id) values (1) on conflict do nothing;

create table if not exists public.customers (
  id uuid primary key default gen_random_uuid(),
  token_hash text not null unique,
  created_at timestamptz not null default now()
);
create table if not exists public.admin_sessions (
  token_hash text primary key,
  auth_version integer not null,
  expires_at timestamptz not null,
  created_at timestamptz not null default now()
);
create table if not exists public.rate_limits (
  key text primary key,
  hits integer not null default 1,
  reset_at timestamptz not null
);
create table if not exists public.orders (
  id uuid primary key default gen_random_uuid(),
  customer_id uuid not null references public.customers(id),
  request_id uuid not null,
  service text not null check (service in ('food','parcel')),
  name text not null check (char_length(name) between 1 and 24),
  dorm text not null check (char_length(dorm) between 1 and 40),
  phone text not null check (phone ~ '^1[3-9][0-9]{9}$'),
  pickup_code text not null check (char_length(pickup_code) between 1 and 80),
  note text not null default '' check (char_length(note) <= 300),
  amount integer not null check (amount between 1 and 100000),
  weather text not null check (weather in ('sunny','rainy')),
  status text not null default 'pending_payment' check (status in ('pending_payment','pending_verification','completed','cancelled')),
  payment_confirmed_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (customer_id, request_id)
);
create index if not exists orders_customer_created on public.orders(customer_id, created_at desc);
create index if not exists orders_created on public.orders(created_at desc);

-- 浏览器不能通过 Supabase REST 直接读取或写入任何业务表。
alter table public.site_settings enable row level security;
alter table public.customers enable row level security;
alter table public.orders enable row level security;
alter table public.admin_sessions enable row level security;
alter table public.rate_limits enable row level security;
revoke all on public.site_settings, public.customers, public.orders, public.admin_sessions, public.rate_limits from anon, authenticated;
grant all on public.site_settings, public.customers, public.orders, public.admin_sessions, public.rate_limits to service_role;

-- 分布式持久限流；Netlify 多实例和重新部署均不会清空。
create or replace function public.take_rate_limit(p_key text, p_limit integer, p_seconds integer)
returns boolean language plpgsql security definer set search_path = public as $$
declare n integer;
begin
  delete from rate_limits where reset_at < now() - interval '1 day';
  insert into rate_limits as r (key,hits,reset_at) values (p_key,1,now() + make_interval(secs => p_seconds))
  on conflict (key) do update set
    hits = case when r.reset_at <= now() then 1 else r.hits + 1 end,
    reset_at = case when r.reset_at <= now() then now() + make_interval(secs => p_seconds) else r.reset_at end
  returning hits into n;
  return n <= p_limit;
end $$;

-- 锁住设置行，防止暂停营业或改价与创建订单发生竞态。
-- 重试使用同一个 request_id，绝不会生成重复订单。
create or replace function public.create_pickup_order(
  p_customer_id uuid, p_request_id uuid, p_service text, p_name text, p_dorm text,
  p_phone text, p_pickup_code text, p_note text, p_expected_amount integer
) returns jsonb language plpgsql security definer set search_path = public as $$
declare s site_settings; o orders; price integer;
begin
  perform 1 from customers where id = p_customer_id for update;
  if not found then raise exception 'INVALID_CUSTOMER'; end if;
  select * into o from orders where customer_id=p_customer_id and request_id=p_request_id;
  if found then return to_jsonb(o); end if;
  select * into s from site_settings where id=1 for share;
  if not s.is_open then raise exception 'SHOP_CLOSED'; end if;
  if s.payment_path is null then raise exception 'PAYMENT_NOT_READY'; end if;
  price := case when s.weather='rainy' then s.rainy_price else s.sunny_price end;
  if p_expected_amount is distinct from price then raise exception 'PRICE_CHANGED'; end if;
  insert into orders(customer_id,request_id,service,name,dorm,phone,pickup_code,note,amount,weather)
  values(p_customer_id,p_request_id,p_service,p_name,p_dorm,p_phone,p_pickup_code,p_note,price,s.weather)
  returning * into o;
  return to_jsonb(o);
end $$;

-- 所有状态转换在行锁内完成。用户只能声明付款；到账确认只由管理员进行。
create or replace function public.change_order_state(p_order_id uuid, p_action text, p_customer_id uuid default null)
returns jsonb language plpgsql security definer set search_path = public as $$
declare o orders;
begin
  select * into o from orders where id=p_order_id for update;
  if not found then raise exception 'ORDER_NOT_FOUND'; end if;
  if p_action='mark_paid' then
    if p_customer_id is null or o.customer_id <> p_customer_id then raise exception 'ORDER_NOT_FOUND'; end if;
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

revoke all on function public.take_rate_limit(text,integer,integer) from public,anon,authenticated;
revoke all on function public.create_pickup_order(uuid,uuid,text,text,text,text,text,text,integer) from public,anon,authenticated;
revoke all on function public.change_order_state(uuid,text,uuid) from public,anon,authenticated;
grant execute on function public.take_rate_limit(text,integer,integer) to service_role;
grant execute on function public.create_pickup_order(uuid,uuid,text,text,text,text,text,text,integer) to service_role;
grant execute on function public.change_order_state(uuid,text,uuid) to service_role;

-- 私有桶：收款码通过同源 API 读取，不开放匿名上传和列目录。
insert into storage.buckets (id,name,public,file_size_limit,allowed_mime_types)
values ('payment-codes','payment-codes',false,5242880,array['image/jpeg','image/png','image/webp'])
on conflict (id) do nothing;

-- BEGIN MULTI PARCEL UPGRADE
-- 在已有项目执行一次即可；新项目的 schema.sql 已包含相同升级。
-- 不删除旧订单，不更改已提交订单的金额或状态。
alter table public.orders add column if not exists building text;
alter table public.orders add column if not exists room text;
alter table public.orders add column if not exists items jsonb;
alter table public.orders add column if not exists price_breakdown jsonb;
create index if not exists orders_building_created on public.orders(building,created_at desc);

create or replace function public.normalize_building(p_input text)
returns text language plpgsql immutable set search_path=public as $$
declare v text; matched text[]; number_text text; total integer:=0; digit integer:=0;
  ch text; unit integer; previous_unit integer:=1000; chinese_digits text:='零一二三四五六七八九';
begin
  v:=regexp_replace(normalize(p_input,NFKC),'[[:space:]]','','g');
  matched:=regexp_match(v,'^(第)?([0-9一二三四五六七八九十百零〇两]+)(号?(宿舍楼|楼|栋|幢)|号)?$');
  if matched is null then return null; end if;
  number_text:=replace(replace(matched[2],'两','二'),'〇','零');
  if number_text ~ '^[0-9]+$' then
    if length(number_text)>6 then return null; end if;
    total:=number_text::integer;
  elsif number_text !~ '[十百]' then
    for ch in select unnest(string_to_array(number_text,null)) loop
      total:=total*10+strpos(chinese_digits,ch)-1;
      if total>999 then return null; end if;
    end loop;
  else
    for ch in select unnest(string_to_array(number_text,null)) loop
      if ch in ('十','百') then
        unit:=case when ch='百' then 100 else 10 end;
        if unit>=previous_unit then return null; end if;
        total:=total+(case when digit=0 then 1 else digit end)*unit;
        digit:=0; previous_unit:=unit;
      else digit:=strpos(chinese_digits,ch)-1; end if;
    end loop;
    total:=total+digit;
  end if;
  if total<1 or total>999 then return null; end if;
  return total::text||'号楼';
end $$;

create or replace function public.create_pickup_order_v2(
  p_customer_id uuid,p_request_id uuid,p_service text,p_name text,p_building text,p_room text,
  p_phone text,p_items jsonb,p_expected_amount integer
) returns jsonb language plpgsql security invoker set search_path=public as $$
declare s site_settings; o orders; b text; r text; item jsonb; clean_items jsonb:='[]'::jsonb;
  code text; location text; item_note text; heavy boolean; locker boolean;
  normal_count integer:=0; heavy_count integer:=0; normal_amount integer:=0;
  rain_amount integer:=0; heavy_amount integer:=0; price integer; breakdown jsonb;
begin
  perform 1 from customers where id=p_customer_id for update;
  if not found then raise exception 'INVALID_CUSTOMER'; end if;
  select * into o from orders where customer_id=p_customer_id and request_id=p_request_id;
  if found then return to_jsonb(o); end if;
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
  if s.payment_path is null then raise exception 'PAYMENT_NOT_READY'; end if;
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
  insert into orders(customer_id,request_id,service,name,dorm,building,room,phone,pickup_code,note,items,price_breakdown,amount,weather)
  values(p_customer_id,p_request_id,p_service,p_name,b||' '||r||'室',b,r,p_phone,
    clean_items->0->>'pickup_code',clean_items->0->>'note',clean_items,breakdown,price,s.weather)
  returning * into o;
  return to_jsonb(o);
end $$;

create or replace function public.order_building_counts(p_history boolean)
returns jsonb language sql stable security invoker set search_path=public as $$
  select coalesce(jsonb_agg(jsonb_build_object('building',building,'count',n) order by building nulls last),'[]'::jsonb)
  from (
    select building,count(*) as n from orders
    where case when p_history then status in ('completed','cancelled') else status in ('pending_payment','pending_verification') end
    group by building
  ) grouped;
$$;

-- 旧入口不再允许创建缺少楼栋的新订单；已有订单付款和状态接口继续正常工作。
revoke all on function public.create_pickup_order(uuid,uuid,text,text,text,text,text,text,integer) from service_role;
revoke all on function public.normalize_building(text) from public,anon,authenticated;
revoke all on function public.create_pickup_order_v2(uuid,uuid,text,text,text,text,text,jsonb,integer) from public,anon,authenticated;
revoke all on function public.order_building_counts(boolean) from public,anon,authenticated;
grant execute on function public.normalize_building(text) to service_role;
grant execute on function public.create_pickup_order_v2(uuid,uuid,text,text,text,text,text,jsonb,integer) to service_role;
grant execute on function public.order_building_counts(boolean) to service_role;

-- BEGIN INCOME SUMMARY
-- 当前上线前的数据全部是测试订单，后续正式订单由服务端明确标为 false。
-- 重复运行不会更改已存在订单的标记。
alter table public.orders add column if not exists is_test boolean not null default true;

create or replace function public.create_pickup_order_v3(
  p_customer_id uuid,p_request_id uuid,p_service text,p_name text,p_building text,p_room text,
  p_phone text,p_items jsonb,p_expected_amount integer,p_is_test boolean default true
) returns jsonb language plpgsql security invoker set search_path=public as $$
declare existing orders; created jsonb;
begin
  perform 1 from customers where id=p_customer_id for update;
  if not found then raise exception 'INVALID_CUSTOMER'; end if;
  select * into existing from orders where customer_id=p_customer_id and request_id=p_request_id;
  if found then return to_jsonb(existing); end if;
  created:=create_pickup_order_v2(p_customer_id,p_request_id,p_service,p_name,p_building,p_room,p_phone,p_items,p_expected_amount);
  update orders set is_test=coalesce(p_is_test,true) where id=(created->>'id')::uuid returning * into existing;
  return to_jsonb(existing);
end $$;
revoke all on function public.create_pickup_order_v3(uuid,uuid,text,text,text,text,text,jsonb,integer,boolean) from public,anon,authenticated;
grant execute on function public.create_pickup_order_v3(uuid,uuid,text,text,text,text,text,jsonb,integer,boolean) to service_role;

-- 已核实的正式订单收入：使用北京时间的到账确认日期，周一为每周起点。
-- p_at 供数据库回归测试使用，网站接口始终使用数据库当前时间。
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
      and is_test=false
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

-- BEGIN CUSTOMER PROFILE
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

-- BEGIN PHONE IDENTITY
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

