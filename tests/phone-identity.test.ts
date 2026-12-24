import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {PGlite} from '@electric-sql/pglite';

test('手机号识别：首次创建、跨浏览器复用、旧订单恢复、号码隔离及匿名权限',async()=>{
  const db=new PGlite();
  try{
    await db.exec(`create role anon;create role authenticated;create role service_role bypassrls;create schema storage;create table storage.buckets(id text primary key,name text,public boolean,file_size_limit bigint,allowed_mime_types text[]);`);
    const schema=await readFile(new URL('../supabase/schema.sql',import.meta.url),'utf8');
    const [before,upgrade]=schema.split('-- BEGIN PHONE IDENTITY');
    await db.exec(before);
    const legacy=crypto.randomUUID(),duplicate=crypto.randomUUID();
    for(const [id,hash]of [[legacy,'legacy'],[duplicate,'duplicate']]){
      await db.query('insert into customers(id,token_hash) values($1,$2)',[id,hash]);
      await db.query(`insert into orders(customer_id,request_id,service,name,dorm,phone,pickup_code,amount,weather) values($1,$2,'food','老同学','2号楼502','13800138000','旧订单',200,'sunny')`,[id,crypto.randomUUID()]);
    }
    await db.exec(upgrade);
    const login=async(phone:string,hash:string)=>(await db.query<{id:string}>('select phone_sign_in($1,$2) id',[phone,hash.repeat(64)])).rows[0].id;
    const a=await login('13800138000','a');const b=await login('13800138000','b');
    assert.equal(a,b);
    assert.equal((await db.query('select * from customer_sessions where customer_id=$1',[a])).rows.length,2);
    assert.equal((await db.query('select * from orders where phone=$1',['13800138000'])).rows.length,2);
    const old=(await db.query<{id:string}>('select id from orders where customer_id<>$1',[a])).rows[0].id;
    await db.query(`select change_order_state($1,'mark_paid',$2)`,[old,a]);
    const c=await login('13900139000','c');assert.notEqual(a,c);
    await assert.rejects(db.query(`select change_order_state($1,'mark_paid',$2)`,[old,c]),/ORDER_NOT_FOUND/);
    await assert.rejects(login('123','d'),/INVALID_PHONE/);
    await db.exec('set role anon');
    await assert.rejects(login('13800138000','e'),/permission denied/);
    await assert.rejects(db.query('select * from phone_accounts'),/permission denied/);
  }finally{await db.close();}
});
