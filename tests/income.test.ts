import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { PGlite } from '@electric-sql/pglite';
import { isTestMode } from '../lib/order-mode';
import { newRequestId } from '../lib/client-id';

test('只有显式启用的 HTTPS 正式地址能产生正式单，本机及预览始终是测试', () => {
  for (const address of ['http://localhost:3000', 'https://localhost', 'https://192.168.1.3', 'https://deploy-preview-1--pickup.netlify.app', 'https://main--pickup.netlify.app']) assert(isTestMode(address, 'live'), address);
  assert(isTestMode('https://pickup.netlify.app'));
  assert(isTestMode('https://pickup.netlify.app', 'test'));
  assert(!isTestMode('https://pickup.netlify.app', 'live'));
});

test('微信 WebView 没有 randomUUID 时仍生成不同的合法 v4 请求ID', () => {
  const source = { getRandomValues: (array: Uint8Array) => crypto.getRandomValues(array) };
  const a = newRequestId(source), b = newRequestId(source);
  assert.match(a, /^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/);
  assert.notEqual(a, b);
});

test('收入统计：北京时间日周月边界、测试单排除、已取消排除和模式切换重试', async () => {
  const db = new PGlite();
  try {
    await db.exec(`create role anon;create role authenticated;create role service_role bypassrls;create schema storage;create table storage.buckets(id text primary key,name text,public boolean,file_size_limit bigint,allowed_mime_types text[]);`);
    await db.exec(await readFile(new URL('../supabase/schema.sql', import.meta.url), 'utf8'));
    const owner = crypto.randomUUID(); await db.query('insert into customers(id,token_hash) values($1,$2)', [owner, 'test-hash']);
    const rows: Array<[number,string|null,string,boolean]> = [
      [200,'2026-11-15T03:00:00Z','pending_verification',false],
      [300,'2026-11-14T16:00:00Z','completed',false],
      [400,'2026-11-14T15:59:59Z','completed',false],
      [500,'2026-11-08T16:00:00Z','completed',false],
      [600,'2026-11-08T15:59:59Z','completed',false],
      [700,'2026-10-31T16:00:00Z','completed',false],
      [800,'2026-10-31T15:59:59Z','completed',false],
      [999,null,'pending_verification',false],
      [999,'2026-11-15T03:00:00Z','cancelled',false],
      [999,'2026-11-16T01:00:00Z','completed',false],
      [999,'2026-11-15T03:00:00Z','pending_payment',false],
      [999,'2026-11-15T03:00:00Z','completed',true],
    ];
    for (const [amount, confirmed, status, isTest] of rows) await db.query(`insert into orders(customer_id,request_id,service,name,dorm,phone,pickup_code,amount,weather,status,payment_confirmed_at,is_test) values($1,$2,'food','测试','2号楼502','13800138000','A12',$3,'sunny',$4,$5,$6)`, [owner, crypto.randomUUID(), amount, status, confirmed, isTest]);
    type Summary = Record<'day'|'week'|'month'|'total',{amount:number;count:number}>;
    await db.exec('set role service_role');
    const r = (await db.query<{s:Summary}>(`select admin_income_summary('2026-11-15T15:30:00Z') s`)).rows[0].s;
    assert.deepEqual(r.day, {amount:500,count:2}); assert.deepEqual(r.week, {amount:1400,count:4});
    assert.deepEqual(r.month, {amount:2700,count:6}); assert.deepEqual(r.total, {amount:3500,count:7});
    const monday = (await db.query<{s:Summary}>(`select admin_income_summary('2026-11-15T16:05:00Z') s`)).rows[0].s;
    assert.deepEqual(monday.day, {amount:0,count:0}); assert.deepEqual(monday.week, {amount:0,count:0});
    await db.exec(`update site_settings set payment_path='test.jpg'`);
    const request = crypto.randomUUID(), items = JSON.stringify([{pickup_code:'T',location:'测试点',note:'',is_heavy:false,is_locker:false}]);
    const create = async (isTest:boolean, req=request) => (await db.query<{o:{is_test:boolean}}>(`select create_pickup_order_v3($1,$2,'parcel','测试','二','502','13800138000',$3::jsonb,200,$4) o`,[owner,req,items,isTest])).rows[0].o;
    assert.equal((await create(true)).is_test,true);
    assert.equal((await create(false)).is_test,true); // 测试单不能因模式变化、网络重试被改为正式单。
    assert.equal((await create(false,crypto.randomUUID())).is_test,false);
    await db.exec('reset role;set role anon');
    await assert.rejects(db.query('select admin_income_summary()'), /permission denied/);
    await assert.rejects(db.query('select * from customer_sessions'), /permission denied/);
  } finally { await db.close(); }
});
