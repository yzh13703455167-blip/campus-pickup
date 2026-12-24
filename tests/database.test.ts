import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { PGlite } from '@electric-sql/pglite';
import { normalizeBuilding, parcelPrice } from '../lib/delivery';
import type { PickupItem } from '../lib/types';

test('真实 PostgreSQL 事务：权限隔离、价格、暂停、幂等与订单状态',async()=>{
  const db=new PGlite();
  try{
    // 仅补齐 Supabase 平台自带的角色和 Storage 元数据，其余执行原始生产 SQL。
    await db.exec(`create role anon;create role authenticated;create role service_role bypassrls;
      create schema storage;create table storage.buckets(id text primary key,name text,public boolean,file_size_limit bigint,allowed_mime_types text[]);`);
    const sql=await readFile(new URL('../supabase/schema.sql',import.meta.url),'utf8');
    await db.exec(sql);await db.exec(sql); // 重跑初始化不能删数据或重置设置。
    const a='11111111-1111-4111-8111-111111111111';const b='22222222-2222-4222-8222-222222222222';
    await db.query('insert into customers(id,token_hash) values($1,$2),($3,$4)',[a,'hash-a',b,'hash-b']);
    const request=crypto.randomUUID();
    const item:PickupItem={pickup_code:'A12',location:'河间路1186号美团外卖柜',note:'',is_heavy:false,is_locker:false};
    const create=async(req=request,price=200)=>{
      const r=await db.query<{o:{id:string;amount:number;status:string}}>(`select create_pickup_order_v2($1,$2,'food','小林','第二栋','502','13800138000',$3::jsonb,$4) o`,[a,req,JSON.stringify([item]),price]);return r.rows[0].o;
    };
    await assert.rejects(create(),/PAYMENT_NOT_READY/);
    await db.exec(`update site_settings set payment_path='test.jpg'`);
    const order=await create();assert.equal(order.amount,200);assert.equal(order.status,'pending_payment');
    assert.equal((await create()).id,order.id);
    assert.equal((await db.query<{n:number}>('select count(*)::int n from orders')).rows[0].n,1);
    // 对照前端与数据库楼栋规范化结果，包含中文、全角和错误地址。
    for(const input of ['2','二','第2','第 二 号 楼','２','第二十三栋','一百零二','二零一','2号楼502','0','1000','二十十']){
      assert.equal((await db.query<{b:string|null}>('select normalize_building($1) b',[input])).rows[0].b,normalizeBuilding(input),input);
    }
    async function parcel(items:PickupItem[],price:number,building='第二栋',room='502'){
      const r=await db.query<{o:{id:string;amount:number;building:string;items:PickupItem[];price_breakdown:ReturnType<typeof parcelPrice>}}>(`select create_pickup_order_v2($1,$2,'parcel','小林',$3,$4,'13800138000',$5::jsonb,$6) o`,[a,crypto.randomUUID(),building,room,JSON.stringify(items),price]);return r.rows[0].o;
    }
    const normals=(n:number)=>Array.from({length:n},(_,i)=>({...item,pickup_code:`P-${i+1}`,location:i%2?'河间路1077号兔喜生活':'校内1048号妈妈驿站'}));
    for(const n of [1,2,3,4,5,6,20]){
      const result=await parcel(normals(n),parcelPrice(normals(n),'sunny').total);
      assert.equal(result.amount,parcelPrice(normals(n),'sunny').total);assert.equal(result.items.length,n);assert.equal(result.building,'2号楼');
    }
    await assert.rejects(parcel([item],200,''),/INVALID_ADDRESS/);
    await assert.rejects(parcel([item],200,'2',''),/INVALID_ADDRESS/);
    await assert.rejects(parcel([{...item,is_locker:true}],200),/INVALID_ITEMS/);
    const mixed=[...normals(2),{...item,is_heavy:true,pickup_code:'HEAVY',location:'另一个取件点'}];
    const mix=await parcel(mixed,850);assert.deepEqual(mix.price_breakdown,parcelPrice(mixed,'sunny'));
    await assert.rejects(parcel(mixed,200),/PRICE_CHANGED/);
    // 以旧格式保留的历史订单，在升级和再次初始化后仍不变。
    const legacyId=crypto.randomUUID();
    await db.query(`insert into orders(id,customer_id,request_id,service,name,dorm,phone,pickup_code,amount,weather) values($1,$2,$3,'parcel','旧用户','3号楼502','13800138000','OLD',200,'sunny')`,[legacyId,a,crypto.randomUUID()]);
    await db.exec(sql);
    const legacy=(await db.query<{amount:number;building:string|null;items:unknown}>('select amount,building,items from orders where id=$1',[legacyId])).rows[0];
    assert.deepEqual(legacy,{amount:200,building:null,items:null});
    const groups=(await db.query<{data:Array<{building:string|null;count:number}>}>('select order_building_counts(false) data')).rows[0].data;
    assert(groups.some(x=>x.building==='2号楼'));assert(groups.some(x=>x.building===null));
    await db.exec(`update site_settings set weather='rainy',rainy_price=350`);
    assert.equal((await parcel(mixed,1050)).amount,1050);
    assert.equal((await parcel([{...item,is_heavy:true},{...item,is_heavy:true}],1000)).amount,1000);
    assert.equal((await db.query<{amount:number}>('select amount from orders where id=$1',[mix.id])).rows[0].amount,850);

    await assert.rejects(create(crypto.randomUUID(),200),/PRICE_CHANGED/);
    assert.equal((await create(crypto.randomUUID(),350)).amount,350);
    assert.equal((await db.query<{amount:number}>('select amount from orders where id=$1',[order.id])).rows[0].amount,200);
    await db.exec(`update site_settings set is_open=false`);
    await assert.rejects(create(crypto.randomUUID(),350),/SHOP_CLOSED/);
    assert.equal((await create()).id,order.id); // 网络重试仍可找回已提交订单。
    const change=async(action:string,owner:string|null=null)=>{
      const r=await db.query<{o:{status:string;payment_confirmed_at:string|null}}>('select change_order_state($1,$2,$3) o',[order.id,action,owner]);return r.rows[0].o;
    };
    await assert.rejects(change('mark_paid',b),/ORDER_NOT_FOUND/);
    await assert.rejects(change('confirm_payment',a),/FORBIDDEN/);
    await assert.rejects(change('complete'),/PAYMENT_UNCONFIRMED/);
    const declared=await change('mark_paid',a);assert.equal(declared.status,'pending_verification');assert.equal(declared.payment_confirmed_at,null);
    await assert.rejects(change('complete'),/PAYMENT_UNCONFIRMED/);
    assert((await change('confirm_payment')).payment_confirmed_at);
    assert.equal((await change('complete')).status,'completed');
    await assert.rejects(change('cancel'),/INVALID_TRANSITION/);
    await assert.rejects(change('mark_paid',a),/INVALID_TRANSITION/);
    const cancelled=(await db.query<{id:string}>('select id from orders where id<>$1',[order.id])).rows[0].id;
    await db.query(`select change_order_state($1,'cancel',null)`,[cancelled]);
    await assert.rejects(db.query(`select change_order_state($1,'confirm_payment',null)`,[cancelled]),/INVALID_TRANSITION/);
    assert.equal((await db.query<{ok:boolean}>(`select take_rate_limit('test',2,60) ok`)).rows[0].ok,true);
    assert.equal((await db.query<{ok:boolean}>(`select take_rate_limit('test',2,60) ok`)).rows[0].ok,true);
    assert.equal((await db.query<{ok:boolean}>(`select take_rate_limit('test',2,60) ok`)).rows[0].ok,false);
    await db.exec('set role anon');
    await assert.rejects(db.query('select * from orders'),/permission denied/);
    await assert.rejects(db.query('select * from site_settings'),/permission denied/);
    await assert.rejects(db.query('select order_building_counts(false)'),/permission denied/);
    await assert.rejects(create(),/permission denied/);
    await assert.rejects(db.query(`select change_order_state($1,'cancel',null)`,[order.id]),/permission denied/);
    await db.exec('reset role;set role authenticated');
    await assert.rejects(db.query('select * from customers'),/permission denied/);
    await assert.rejects(db.query(`select take_rate_limit('test',2,60)`),/permission denied/);
    await db.exec('reset role');
  }finally{await db.close();}
});
