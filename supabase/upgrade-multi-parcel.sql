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
