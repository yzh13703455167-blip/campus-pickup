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
