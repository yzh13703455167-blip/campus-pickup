import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {test} from 'node:test';
import {PGlite} from '@electric-sql/pglite';
import {nextCourierLicenseDay,remainingLicenseDays} from '../lib/courier-license';

test('配送许可按北京时间 04:00 换日，数据库和界面一致',async()=>{
  const sql=(path:string)=>readFile(new URL('../supabase/'+path,import.meta.url),'utf8');
  const db=new PGlite();
  try{
    await db.exec('create role anon;create role authenticated;create role service_role bypassrls;create schema storage;create table storage.buckets(id text primary key,name text,public boolean,file_size_limit bigint,allowed_mime_types text[]);');
    await db.exec(await sql('schema.sql'));
    await db.exec(await sql('migrations/20261119054158_school_courier_routing.sql'));
    await db.exec(await sql('migrations/20261119061126_courier_prices.sql'));
    const license=await sql('migrations/20261119084523_courier_license.sql');
    await db.exec(license);
    await db.exec(license);
    const {rows}=await db.query<{before:Date;after:Date;anon_execute:boolean}>(`select
      public.courier_license_boundary('2026-11-19T03:59:59+08') as before,
      public.courier_license_boundary('2026-11-19T04:00:00+08') as after,
      has_function_privilege('anon','public.renew_courier_license(uuid,integer)','EXECUTE') as anon_execute`);
    const {before,after,anon_execute}=rows[0];
    const change=Date.parse('2026-11-19T04:00:00+08:00');
    assert.equal(before.getTime(),change-86400000);
    assert.equal(after.getTime(),change);
    assert.equal(nextCourierLicenseDay(change-1),change);
    assert.equal(remainingLicenseDays(after.toISOString(),change-1),1);
    assert.equal(remainingLicenseDays(after.toISOString(),change),0);
    assert.equal(anon_execute,false);
  }finally{await db.close();}
});
