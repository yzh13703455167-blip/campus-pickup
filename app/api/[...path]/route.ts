import { NextRequest } from 'next/server';
import { z, ZodError } from 'zod';
import { randomUUID } from 'node:crypto';
import { admin, adminCookie, ApiError, assertOrigin, checkDb, customer, customerAccount, db, ipKey, isTestRequest, json, orderFields, publicSettingsFields, rateLimit, safeOrder, setCookie, settingsRow, userCookie } from '@/lib/server';
import { hashPassword, imageType, newToken, tokenHash, verifyPassword } from '@/lib/crypto';
import { migrateProfile } from '@/lib/delivery';
import { campusRoute, legacySchoolAllowed, paymentImage, validateSchool } from '@/lib/campus-server';
import { orderSchema, passwordSchema, profileSchema, settingsSchema } from '@/lib/validation';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
type Context = { params: Promise<{ path: string[] }> };
const uuid = z.uuid();
async function body(req: NextRequest) {
  const raw = await req.text();
  if (raw.length > 40000) throw new ApiError(413, '请求内容过长。');
  try { return JSON.parse(raw); } catch { throw new ApiError(400, '请求格式无效。'); }
}

async function dispatch(req: NextRequest, context: Context) {
  const { path } = await context.params;
  const route = path.join('/');
  const method = req.method;
  if (!['GET','POST','PATCH','DELETE'].includes(method)) throw new ApiError(405, '不支持的请求方式。');
  if (method !== 'GET') assertOrigin(req);
  const campus=await campusRoute(req,path,()=>body(req));
  if(campus)return campus;

  if (route === 'settings' && method === 'GET') {
    const { data,error } = await db().from('site_settings').select(publicSettingsFields).eq('id',1).single();
    checkDb(error); const res=json({...data,is_test_mode:isTestRequest(req)});
    if(!req.nextUrl.searchParams.has('fresh')){
      res.headers.set('Cache-Control','public, max-age=0, must-revalidate');
      res.headers.set('Netlify-CDN-Cache-Control','public, durable, max-age=15, must-revalidate');
      res.headers.delete('Vary');
    }
    return res;
  }
  if (route === 'session' && method === 'POST') {
    db();
    const current=await customer(req,false);
    if (current) return json({ok:true,is_new:false});
    await rateLimit(`session:${ipKey(req)}`,30,3600);
    const token = newToken();
    const {error}=await db().from('customers').insert({token_hash:tokenHash(token)});
    checkDb(error);
    const res=json({ok:true,is_new:true});setCookie(res,req,userCookie,token,365*86400);return res;
  }
  if(route==='phone' && method==='POST') {
    await rateLimit(`phone:${ipKey(req)}`,30,900);
    const {phone}=z.object({phone:profileSchema.shape.phone}).parse(await body(req));
    const token=newToken();
    const {data,error}=await db().rpc('phone_sign_in',{p_phone:phone,p_token_hash:tokenHash(token)});
    checkDb(error);
    const account=await db().from('customers').select('id,phone,profile').eq('id',data).single();
    checkDb(account.error);
    const cloud=await cloudProfile(account.data!);
    if(cloud.profile){const saved=await db().from('customers').update({profile:cloud.profile}).eq('id',data);checkDb(saved.error);}
    const res=json(cloud);setCookie(res,req,userCookie,token,365*86400);return res;
  }
  if (route==='profile' && (method==='GET'||method==='POST')) {
    const account=await customerAccount(req,false);
    if(method==='POST'){
      const profile=profileSchema.parse(await body(req));
      if(profile.phone!==account.phone)throw new ApiError(403,'请先切换到对应手机号，再保存资料。');
      await validateSchool(profile);
      const {error}=await db().from('customers').update({profile}).eq('id',account.id);
      checkDb(error);return json({profile,phone:account.phone,draft:profile});
    }
    return json(await cloudProfile(account));
  }
  if (route === 'payment-code' && method === 'GET') {
    const orderId=req.nextUrl.searchParams.get('order');
    if(!orderId)return paymentImage(req,(await settingsRow()).payment_path);
    const account=await customerAccount(req);
    const r=await db().from('orders').select('payment_code_path,status').eq('id',uuid.parse(orderId)).eq('phone',account.phone).maybeSingle();
    checkDb(r.error);
    if(!r.data||r.data.status!=='pending_payment')throw new ApiError(404,'此订单不再显示收款码。');
    return paymentImage(req,r.data.payment_code_path);
  }

  if (route === 'admin/login' && method === 'POST') {
    db();
    const { password } = z.object({ password: z.string().min(1).max(128) }).parse(await body(req));
    await rateLimit('login:global',40,900);
    await rateLimit(`login:${ipKey(req)}`,8,900);
    let s = await settingsRow();
    if (!s.admin_password_hash) {
      const initial = process.env.ADMIN_INITIAL_PASSWORD;
      if (!initial || !passwordSchema.safeParse(initial).success || initial === 'CHANGE_TO_A_UNIQUE_LONG_PASSWORD')
        throw new ApiError(503,'请先在服务端设置至少 7 位的管理员初始密码。');
      // 仅首个成功登录写入哈希，避免把密码写在 SQL / 前端。
      if (!verifyPassword(password,hashPassword(initial))) throw new ApiError(401,'密码不正确。');
      const { error } = await db().from('site_settings').update({ admin_password_hash: hashPassword(initial) }).eq('id',1).is('admin_password_hash',null);
      checkDb(error); s = await settingsRow();
    }
    if (!verifyPassword(password,s.admin_password_hash)) throw new ApiError(401,'密码不正确。');
    const token = newToken();
    const client = db();
    const cleanup = await client.from('admin_sessions').delete().lt('expires_at',new Date().toISOString());
    checkDb(cleanup.error);
    const { error } = await client.from('admin_sessions').insert({ token_hash: tokenHash(token), auth_version: s.auth_version, expires_at: new Date(Date.now()+7*86400000).toISOString() });
    checkDb(error);
    const res = json({ ok: true }); setCookie(res,req,adminCookie,token,7*86400); return res;
  }

  if (path[0] === 'admin') {
    const s = await admin(req);
    if (route==='admin/session' && method==='GET') return json({ ok: true });
    if(route==='admin/overview'&&method==='GET'){
      const since=z.string().max(120).parse(req.nextUrl.searchParams.get('since')||'');
      const [list,revisionRow]=await Promise.all([
        queryOrders(req),
        db().from('orders').select('updated_at',{count:'exact'}).order('updated_at',{ascending:false}).limit(1),
      ]);
      if(revisionRow.error)console.error('[revision]',revisionRow.error.code);
      // 覆盖所有楼栋和分页，跨设备操作或北京时间跨日也会触发统计更新。
      const day=new Date(Date.now()+8*3600000).toISOString().slice(0,10);
      const revision=revisionRow.error?`retry-${Date.now()}`:`${revisionRow.data?.[0]?.updated_at||''}|${revisionRow.count||0}|${day}`;
      let stats,stats_error;
      if(req.nextUrl.searchParams.get('summary')==='1'||since!==revision){
        const [income,buildings]=await Promise.all([
          db().rpc('admin_income_summary'),
          db().rpc('order_building_counts',{p_history:req.nextUrl.searchParams.get('tab')==='history'}),
        ]);
        if(income.error||buildings.error){
          console.error('[summary]',income.error?.code||buildings.error?.code);
          stats_error='订单已更新，收入或楼栋统计暂未更新，请稍后刷新。';
        }else stats={income:{...income.data,is_test_mode:isTestRequest(req)},buildings:buildings.data,updated_at:new Date().toISOString()};
      }
      const settings={...Object.fromEntries(publicSettingsFields.split(',').map(key=>[key,s[key]])),is_test_mode:isTestRequest(req)};
      return json({...list,settings,revision,...(stats?{stats}:{}),...(stats_error?{stats_error}:{})});
    }
    if (route==='admin/income' && method==='GET') {
      const {data,error}=await db().rpc('admin_income_summary');
      checkDb(error);return json({...data,is_test_mode:isTestRequest(req)});
    }
    if (route==='admin/logout' && method==='POST') {
      const { error } = await db().from('admin_sessions').delete().eq('token_hash',tokenHash(req.cookies.get(adminCookie)!.value));
      checkDb(error); const res=json({ok:true}); setCookie(res,req,adminCookie,'',0); return res;
    }
    if (route==='admin/settings' && method==='PATCH') {
      const input = settingsSchema.parse(await body(req));
      const { data,error } = await db().from('site_settings').update({...input,updated_at:new Date().toISOString()}).eq('id',1).select(publicSettingsFields).single();
      checkDb(error); return json({...data,is_test_mode:isTestRequest(req)});
    }
    if (route==='admin/password' && method==='POST') {
      const input=z.object({ current_password:z.string().min(1).max(128), new_password:passwordSchema }).parse(await body(req));
      await rateLimit(`password:${ipKey(req)}`,8,900);
      if (!verifyPassword(input.current_password,s.admin_password_hash)) throw new ApiError(400,'当前密码不正确。');
      const { data,error } = await db().from('site_settings').update({admin_password_hash:hashPassword(input.new_password),auth_version:s.auth_version+1,updated_at:new Date().toISOString()}).eq('id',1).eq('auth_version',s.auth_version).select('id').maybeSingle();
      checkDb(error);
      if (!data) throw new ApiError(409,'密码已变化，请重新登录。');
      const res=json({ok:true});setCookie(res,req,adminCookie,'',0);return res;
    }
    if (route==='admin/payment-code' && method==='POST') {
      await rateLimit('upload:global',20,3600);
      const form = await req.formData(); const file=form.get('file');
      if (!(file instanceof File) || file.size===0 || file.size>5*1024*1024) throw new ApiError(400,'请选择小于 5MB 的 JPG、PNG 或 WebP 图片。');
      const bytes=new Uint8Array(await file.arrayBuffer()); const type=imageType(bytes);
      if (!type || type!==file.type) throw new ApiError(400,'图片格式无效，请上传 JPG、PNG 或 WebP 原图。');
      const key=`${randomUUID()}.${type.split('/')[1]}`;
      const storage=db().storage.from('payment-codes');
      const upload=await storage.upload(key,bytes,{contentType:type,upsert:false});checkDb(upload.error);
      const updated=await db().from('site_settings').update({payment_path:key,updated_at:new Date().toISOString()}).eq('id',1);
      if (updated.error) { await storage.remove([key]); checkDb(updated.error); }
      // 原图保留在私有桶，避免并发读取/替换时丢失；可在 Supabase 手工清理旧文件。
      return json({ok:true});
    }
    if (route==='admin/orders' && method==='GET') return listOrders(req);
    if (route==='admin/order-buildings' && method==='GET') {
      const {data,error}=await db().rpc('order_building_counts',{p_history:req.nextUrl.searchParams.get('tab')==='history'});
      checkDb(error);return json(data);
    }
    if (path.length===3 && path[1]==='orders' && method==='PATCH') {
      const id=uuid.parse(path[2]);
      const { action }=z.object({action:z.enum(['confirm_payment','complete','cancel'])}).parse(await body(req));
      const {data,error}=await db().rpc('manage_courier_order',{p_order_id:id,p_action:action});
      checkDb(error);return json(safeOrder(data));
    }
    throw new ApiError(404,'没有找到此接口。');
  }

  if (path[0]==='orders') {
    const account=await customerAccount(req);const id=account.id;
    if (path.length===1 && method==='GET') return listOrders(req,account.phone!);
    if (path.length===1 && method==='POST') {
      const input=orderSchema.parse(await body(req));
      if(input.phone!==account.phone)throw new ApiError(403,'下单手机号与当前使用的号码不一致，请重新进入。');
      await rateLimit(`order:${id}`,10,60);
      const {data,error}=await db().rpc('create_pickup_order_v4',{
        p_customer_id:id,p_request_id:input.request_id,p_service:input.service,p_name:input.name,p_building:input.building,p_room:input.room,
        p_phone:input.phone,p_items:input.items,p_expected_amount:input.expected_amount,p_is_test:isTestRequest(req),p_school_id:input.school_id??null,p_allow_legacy:legacySchoolAllowed(),
      });
      checkDb(error);return json(safeOrder(data),201);
    }
    if (path.length===2 && method==='GET') {
      const {data,error}=await db().from('orders').select(orderFields).eq('id',uuid.parse(path[1])).eq('phone',account.phone).maybeSingle();
      checkDb(error);if (!data) throw new ApiError(404,'没有找到此订单。');return json(data);
    }
    if (path.length===3 && path[2]==='paid' && method==='POST') {
      const {data,error}=await db().rpc('change_order_state',{p_order_id:uuid.parse(path[1]),p_action:'mark_paid',p_customer_id:id});
      checkDb(error);return json(safeOrder(data));
    }
  }
  throw new ApiError(404,'没有找到此接口。');
}


async function cloudProfile(account:{phone:string|null;profile:unknown}) {
  if(!account.phone)return {profile:null,phone:null,draft:{}};
  let draft=migrateProfile(account.profile);
  if(!profileSchema.safeParse(draft).success){
    const previous=await db().from('orders').select('name,phone,dorm,building,room').eq('phone',account.phone).order('created_at',{ascending:false}).order('id',{ascending:false}).limit(1);
    checkDb(previous.error);
    draft={...migrateProfile(previous.data?.[0]),...draft};
  }
  draft.phone=account.phone;
  const parsed=profileSchema.safeParse(draft);
  return {profile:parsed.success?parsed.data:null,phone:account.phone,draft};
}

async function queryOrders(req:NextRequest, owner?:string) {
  const page=z.coerce.number().int().min(0).max(100000).parse(req.nextUrl.searchParams.get('page') || 0);
  let query=db().from('orders').select(orderFields,{count:'exact'}).order('created_at',{ascending:false}).order('id',{ascending:false});
  if(owner) query=query.eq('phone',owner);
  else {
    query=query.in('status',req.nextUrl.searchParams.get('tab')==='history' ? ['completed','cancelled'] : ['pending_payment','pending_verification']);
    const building=req.nextUrl.searchParams.get('building');
    if(building==='legacy')query=query.is('building',null);
    else if(building)query=query.eq('building',profileSchema.shape.building.parse(building));
  }
  const size=20;const {data,error,count}=await query.range(page*size,(page+1)*size-1);
  checkDb(error);return {orders:data,total:count,page,pageSize:size};
}

async function listOrders(req:NextRequest,owner?:string){return json(await queryOrders(req,owner));}

async function handler(req:NextRequest,context:Context) {
  try { return await dispatch(req,context); }
  catch(error) {
    if(error instanceof ApiError) { const res=json({error:error.message,code:error.code},error.status); if(error.status===429)res.headers.set('Retry-After','900'); return res; }
    if(error instanceof ZodError)return json({error:error.issues[0]?.message || '填写的信息有误。'},400);
    console.error('[api]',error instanceof Error ? error.name : 'UnexpectedError');
    return json({error:'服务暂时不可用，请稍后重试。'},500);
  }
}
export { handler as GET, handler as POST, handler as PATCH, handler as DELETE };
