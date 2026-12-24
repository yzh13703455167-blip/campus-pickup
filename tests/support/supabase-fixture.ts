/** 测试专用：用实际 PostgreSQL (PGlite) 执行生产 SQL，并适配本项目用到的 REST/Storage。
 * 不会被 Next.js 导入，不是生产数据后端；退出进程即销毁测试数据。
 */
import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { PGlite } from '@electric-sql/pglite';
const port=Number(process.env.FIXTURE_PORT||54329);
const db=new PGlite(process.env.FIXTURE_DATA_DIR);
await db.exec(`create role anon;create role authenticated;create role service_role bypassrls;create schema storage;create table storage.buckets(id text primary key,name text,public boolean,file_size_limit bigint,allowed_mime_types text[]);`);
await db.exec(await readFile(new URL('../../supabase/schema.sql',import.meta.url),'utf8'));
await db.exec(await readFile(new URL('../../supabase/migrations/20261119054158_school_courier_routing.sql',import.meta.url),'utf8'));
await db.exec(await readFile(new URL('../../supabase/migrations/20261119061126_courier_prices.sql',import.meta.url),'utf8'));
await db.exec(await readFile(new URL('../../supabase/migrations/20261119084523_courier_license.sql',import.meta.url),'utf8'));
await db.exec(await readFile(new URL('../../supabase/migrations/20261119090448_courier_password_change.sql',import.meta.url),'utf8'));
let failRpc='';
const files=new Map<string,{bytes:Buffer;type:string}>();
const tables=new Set(['site_settings','customers','orders','admin_sessions','rate_limits','customer_sessions','phone_accounts','schools','couriers','courier_sessions']);
const identifier=(s:string)=>{if(!/^[a-z_][a-z0-9_]*$/.test(s))throw new Error('Bad identifier');return `"${s}"`;};
const server=createServer(async(req,res)=>{
  const url=new URL(req.url!,`http://127.0.0.1:${port}`);
  function send(data:unknown,status=200){res.statusCode=status;res.setHeader('Content-Type','application/json');res.end(JSON.stringify(data));}
  if(url.pathname==='/health'){send({ok:true,campus_fixture:true});return;}
  if(req.headers.apikey!=='test-server-key' && req.headers.authorization!=='Bearer test-server-key'){send({message:'Unauthorized'},401);return;}
  const chunks:Buffer[]=[];for await(const chunk of req)chunks.push(Buffer.from(chunk as Uint8Array));const bytes=Buffer.concat(chunks);
  try{
    const path=url.pathname.split('/').filter(Boolean);
    if(path[0]==='storage'){
      const key=path.slice(path[3]==='authenticated'?4:3).join('/');
      if(req.method==='POST'){files.set(key,{bytes,type:String(req.headers['content-type'])});send({Key:key});return;}
      if(req.method==='GET'){const file=files.get(key);if(!file){send({message:'Not found'},404);return;}res.setHeader('Content-Type',file.type);res.end(file.bytes);return;}
      if(req.method==='DELETE'){send([]);return;}
    }
    const input=bytes.length?JSON.parse(bytes.toString()):{};
    if(url.pathname==='/test/fail-rpc'&&req.method==='POST'){failRpc=input.name;send({ok:true});return;}
    if(path[2]==='rpc'){
      if(path[3]===failRpc){failRpc='';throw new Error('Simulated summary outage');}
      if(!['phone_sign_in','create_pickup_order_v2','create_pickup_order_v3','create_pickup_order_v4','manage_courier_order','set_courier_access','set_courier_online','renew_courier_license','start_courier_session','change_courier_password','courier_income','order_building_counts','admin_income_summary','change_order_state','take_rate_limit'].includes(path[3]))throw new Error('Bad function');
      const keys=Object.keys(input);const sql=`select ${identifier(path[3])}(${keys.map((k,i)=>`${identifier(k)} => $${i+1}`).join(',')}) data`;
      const result=await db.query<{data:unknown}>(sql,keys.map(k=>typeof input[k]==='object'&&input[k]!==null?JSON.stringify(input[k]):input[k]));send(result.rows[0].data);return;
    }
    const table=path[2];if(!tables.has(table))throw new Error('Bad table');
    const params:unknown[]=[];const bind=(v:unknown)=>{params.push(typeof v==='object'&&v!==null?JSON.stringify(v):v);return `$${params.length}`;};
    const wheres:string[]=[];
    for(const [key,raw]of url.searchParams){
      if(['select','order','offset','limit'].includes(key))continue;
      const at=raw.indexOf('.');const op=raw.slice(0,at);const value=raw.slice(at+1);const column=identifier(key);
      if(op==='eq')wheres.push(`${column} = ${bind(value)}`);
      else if(op==='is'&&value==='null')wheres.push(`${column} is null`);
      else if(raw==='not.is.null')wheres.push(`${column} is not null`);
      else if(op==='lt')wheres.push(`${column} < ${bind(value)}`);
      else if(op==='in')wheres.push(`${column} in (${value.slice(1,-1).split(',').map(v=>bind(v)).join(',')})`);
      else throw new Error(`Unsupported filter ${op}`);
    }
    const where=wheres.length?` where ${wheres.join(' and ')}`:'';
    const select=url.searchParams.get('select')||'*';const columns=select==='*'?'*':select.split(',').map(identifier).join(',');
    let rows:unknown[]=[];let count=0;
    if(req.method==='GET'){
      count=(await db.query<{n:number}>(`select count(*)::int n from ${identifier(table)}${where}`,params)).rows[0].n;
      const order=url.searchParams.get('order')?.split(',').map(raw=>{const[c,d]=raw.split('.');return `${identifier(c)} ${d==='desc'?'desc':'asc'}`;}).join(',');
      const offset=Number(url.searchParams.get('offset')||0),limit=Number(url.searchParams.get('limit')||10000);
      rows=(await db.query(`select ${columns} from ${identifier(table)}${where}${order?` order by ${order}`:''} limit ${limit} offset ${offset}`,params)).rows;
      res.setHeader('Content-Range',`${offset}-${offset+rows.length-1}/${count}`);
    }else if(req.method==='POST'){
      const keys=Object.keys(input);rows=(await db.query(`insert into ${identifier(table)}(${keys.map(identifier).join(',')}) values(${keys.map(k=>bind(input[k])).join(',')}) returning ${columns}`,params)).rows;
    }else if(req.method==='PATCH'){
      const changes=Object.keys(input).map(k=>`${identifier(k)}=${bind(input[k])}`);
      rows=(await db.query(`update ${identifier(table)} set ${changes.join(',')}${where} returning ${columns}`,params)).rows;
    }else if(req.method==='DELETE')rows=(await db.query(`delete from ${identifier(table)}${where} returning ${columns}`,params)).rows;
    if(req.headers.accept?.includes('vnd.pgrst.object')){
      if(rows.length!==1){send({code:'PGRST116',message:'JSON object requested, multiple (or no) rows returned',details:`The result contains ${rows.length} rows`},406);return;}
      send(rows[0]);return;
    }
    send(rows);
  }catch(e){send({message:(e as Error).message,code:'P0001'},400);}
});
server.listen(port,'127.0.0.1',()=>console.log(`Isolated PostgreSQL test service ready: ${port}`));
async function close(){server.close();await db.close();process.exit(0);}
process.on('SIGTERM',()=>void close());process.on('SIGINT',()=>void close());
