begin;

-- A license day runs from 04:00 to 04:00 in Beijing time. Month = 30 license days.
create or replace function public.courier_license_boundary(p_at timestamptz)
returns timestamptz language sql stable strict security invoker set search_path='' as $$
  select (date_trunc('day', (p_at at time zone 'Asia/Shanghai') - interval '4 hours') + interval '4 hours')
    at time zone 'Asia/Shanghai';
$$;
revoke all on function public.courier_license_boundary(timestamptz) from public,anon,authenticated;
grant execute on function public.courier_license_boundary(timestamptz) to service_role;

alter table public.couriers add column if not exists license_expires_at timestamptz;
alter table public.couriers alter column license_expires_at set default (public.courier_license_boundary(now()) + interval '720 hours');
-- Existing accounts receive 30 days from the upgrade; rerunning does not reset renewals.
update public.couriers set license_expires_at=public.courier_license_boundary(now()) + interval '720 hours' where license_expires_at is null;
alter table public.couriers alter column license_expires_at set not null;

create or replace function public.renew_courier_license(p_courier_id uuid,p_months integer)
returns timestamptz language plpgsql security invoker set search_path='' as $$
declare previous_expiry timestamptz; now_at timestamptz; updated_expiry timestamptz;
begin
  if p_months is null or p_months not between 1 and 12 then raise exception 'INVALID_LICENSE_MONTHS'; end if;
  select license_expires_at into previous_expiry from public.couriers where id=p_courier_id for update;
  if not found then return null; end if;
  now_at:=clock_timestamp();
  update public.couriers
  set license_expires_at=greatest(license_expires_at,public.courier_license_boundary(now_at))+make_interval(hours=>720*p_months),
      online=case when previous_expiry<=now_at then false else online end
  where id=p_courier_id returning license_expires_at into updated_expiry;
  return updated_expiry;
end $$;
revoke all on function public.renew_courier_license(uuid,integer) from public,anon,authenticated;
grant execute on function public.renew_courier_license(uuid,integer) to service_role;

create or replace function public.set_courier_online(p_courier_id uuid,p_online boolean)
returns boolean language plpgsql security invoker set search_path='' as $$
declare runner public.couriers;
begin
  select * into runner from public.couriers where id=p_courier_id and enabled for update;
  if not found then raise exception 'FORBIDDEN'; end if;
  if p_online then
    if runner.license_expires_at<=clock_timestamp() then raise exception 'COURIER_LICENSE_EXPIRED'; end if;
    if runner.payment_path is null or not exists(select 1 from public.schools where id=runner.school_id and active) then
      raise exception 'COURIER_ONLINE_UNAVAILABLE';
    end if;
  end if;
  update public.couriers set online=p_online where id=runner.id;
  return true;
end $$;
revoke all on function public.set_courier_online(uuid,boolean) from public,anon,authenticated;
grant execute on function public.set_courier_online(uuid,boolean) to service_role;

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
    if not found or runner.license_expires_at<=clock_timestamp() then raise exception 'ROUTE_UNAVAILABLE'; end if;
  elsif not p_allow_legacy or exists(select 1 from schools) or c.profile->>'school_id' is not null then
    raise exception 'SCHOOL_REQUIRED';
  elsif s.payment_path is null then
    raise exception 'PAYMENT_NOT_READY';
  end if;
  if p_service='food' then
    price:=case when s.weather='rainy' then coalesce(runner.food_rainy_price,s.rainy_price) else coalesce(runner.food_sunny_price,s.sunny_price) end;
    breakdown:=null;
  else
    normal_amount:=case normal_count when 0 then 0 when 1 then coalesce(runner.parcel_one,200) when 2 then coalesce(runner.parcel_two,350) when 3 then coalesce(runner.parcel_three,500) else coalesce(runner.parcel_four,700)+(normal_count-4)*coalesce(runner.parcel_extra,200) end;
    rain_amount:=case when s.weather='rainy' then normal_count*coalesce(runner.parcel_rain_extra,100) else 0 end;
    heavy_amount:=heavy_count*coalesce(runner.parcel_heavy,500);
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

commit;
