import 'server-only';
import { randomUUID } from 'node:crypto';
import type { NextRequest } from 'next/server';
import { z } from 'zod';
import { admin, ApiError, checkDb, customerAccount, db, ipKey, isTestRequest, json, orderFields, rateLimit, safeOrder, setCookie } from './server';
import { hashPassword, imageType, newToken, tokenHash, verifyPassword } from './crypto';
import { courierRatesSchema, passwordSchema, profileSchema } from './validation';
import { rateFields } from './courier-pricing';
import type { CourierRates } from './courier-pricing';
import type { Profile } from './types';

const id=z.uuid();
const name=(max:number)=>z.string().trim().min(1,'请填写名称。').max(max);
const username=z.string().trim().toLowerCase().regex(/^[a-z0-9_-]{3,40}$/,'账号请填写 3–40 个字母、数字、下划线或短横线。');
const pricingColumns='food_sunny_price,food_rainy_price,parcel_one,parcel_two,parcel_three,parcel_four,parcel_extra,parcel_rain_extra,parcel_heavy';
const readRates=(row:Record<string,unknown>)=>Object.fromEntries(rateFields.map(k=>[k,row[k]])) as CourierRates;
const assignments='id,school_id,building,name,username,enabled,online,license_expires_at';
const cookie='campus_courier';
const uploadTypes=['image/jpeg','image/png','image/webp'];
const sessionSeconds=7*86400;
const loginFallback=hashPassword(newToken());

export const legacySchoolAllowed=()=>process.env.ORDER_MODE!=='live'&&process.env.LEGACY_SINGLE_SCHOOL==='1';

export async function validateSchool(profile: Profile) {
  if(!profile.school_id&&!legacySchoolAllowed())throw new ApiError(400,'请从列表选择学校。','SCHOOL_REQUIRED');
  const result=profile.school_id
    ? await db().from('schools').select('id').eq('id',profile.school_id).eq('active',true).maybeSingle()
    : await db().from('schools').select('id').limit(1);
  checkDb(result.error);
  if(profile.school_id&&!result.data) throw new ApiError(409,'这所学校已停止服务，请重新选择。','SCHOOL_UNAVAILABLE');
  if(!profile.school_id&&Array.isArray(result.data)&&result.data.length) throw new ApiError(400,'请从列表选择学校。','SCHOOL_REQUIRED');
}

async function getRunner(req:NextRequest){
  const token=req.cookies.get(cookie)?.value;
  if(!token||!/^[-\w]{43}$/.test(token)) throw new ApiError(401,'请先登录配送员账号。');
  const {data,error}=await db().from('courier_sessions').select('courier_id,expires_at').eq('token_hash',tokenHash(token)).maybeSingle();
  checkDb(error);
  if(!data||Date.parse(data.expires_at)<=Date.now()) throw new ApiError(401,'登录已过期，请重新登录。');
  const r=await db().from('couriers').select(`${assignments},payment_path`).eq('id',data.courier_id).eq('enabled',true).maybeSingle();
  checkDb(r.error);
  if(!r.data) throw new ApiError(401,'配送资格未开通或已停用。');
  return r.data;
}

export async function paymentImage(req:NextRequest,key:string|null){
  if(!key) throw new ApiError(404,'尚未上传收款码。');
  const {data,error}=await db().storage.from('payment-codes').download(key);
  checkDb(error);
  const bytes=await data!.arrayBuffer(), type=imageType(new Uint8Array(bytes));
  if(!type)throw new ApiError(503,'收款码图片无效，请联系收款人。');
  const extension=type==='image/jpeg'?'jpg':type.split('/')[1];
  const disposition=req.nextUrl.searchParams.has('download')?`attachment; filename="wechat-payment.${extension}"`:'inline';
  return new Response(bytes,{headers:{
    'Content-Type':type,'Cache-Control':'private, no-store',
    'Content-Disposition':disposition,
    'X-Content-Type-Options':'nosniff',
  }});
}
async function upload(req:NextRequest,runnerId:string){
  await rateLimit(`courier:upload:${runnerId}`,15,3600);
  const file=(await req.formData()).get('file');
  if(!(file instanceof File)||!file.size||file.size>5*1024*1024)throw new ApiError(400,'请选择 5MB 以内的 JPG、PNG 或 WebP 图片。');
  const bytes=new Uint8Array(await file.arrayBuffer()),type=imageType(bytes);
  if(!type||!uploadTypes.includes(type)||file.type!==type)throw new ApiError(400,'图片格式无效，请上传原图。');
  const key=`courier-${randomUUID()}.${type.split('/')[1]}`, storage=db().storage.from('payment-codes');
  checkDb((await storage.upload(key,bytes,{contentType:type,upsert:false})).error);
  const saved=await db().from('couriers').update({payment_path:key}).eq('id',runnerId).eq('enabled',true).select('id').maybeSingle();
  if(saved.error||!saved.data){await storage.remove([key]);checkDb(saved.error);throw new ApiError(403,'配送资格已停用。');}
  // Existing orders keep the exact image customers were told to pay.
  return json({ok:true});
}

export async function campusRoute(req:NextRequest,path:string[],read:()=>Promise<unknown>):Promise<Response|undefined>{
  const route=path.join('/'),method=req.method;
  if(route==='schools'&&method==='GET'){
    const {data,error}=await db().from('schools').select('id,name,active').order('name');
    checkDb(error);return json({schools:data!.filter(s=>s.active),required:!legacySchoolAllowed()||!!data!.length});
  }
  if(route==='service-area'&&method==='GET'){
    const account=await customerAccount(req), profile=profileSchema.safeParse(account.profile);
    if(!profile.success||!profile.data.school_id)throw new ApiError(400,'请先补全学校和宿舍信息。');
    const [school,runner]=await Promise.all([
      db().from('schools').select('name,active').eq('id',profile.data.school_id).maybeSingle(),
      db().from('couriers').select(`name,online,payment_path,license_expires_at,${pricingColumns}`).eq('school_id',profile.data.school_id).eq('building',profile.data.building).eq('enabled',true).maybeSingle(),
    ]);
    checkDb(school.error);checkDb(runner.error);
    return json({school_name:school.data?.name??'',available:!!(school.data?.active&&runner.data?.online&&runner.data?.payment_path&&Date.parse(runner.data.license_expires_at)>Date.now()),courier_name:school.data?.active?runner.data?.name??null:null,rates:school.data?.active&&runner.data?readRates(runner.data):null});
  }
  if(path[0]==='admin'&&['schools','couriers','customers'].includes(path[1])){
    await admin(req);
    if(route==='admin/schools'&&method==='GET'){
      const {data,error}=await db().from('schools').select('id,name,active').order('name');checkDb(error);return json({schools:data});
    }
    if(route==='admin/schools'&&method==='POST'){
      const input=z.object({name:name(60)}).parse(await read());
      const r=await db().from('schools').insert(input).select('id,name,active').single();
      if(r.error?.code==='23505'||r.error?.message.includes('duplicate'))throw new ApiError(409,'学校已存在，可重新启用。');
      checkDb(r.error);return json(r.data,201);
    }
    if(path[1]==='schools'&&path.length===3&&['PATCH','DELETE'].includes(method)){
      const input=method==='DELETE'?{active:false}:z.object({active:z.boolean()}).parse(await read());
      const r=await db().from('schools').update(input).eq('id',id.parse(path[2])).select('id').maybeSingle();
      checkDb(r.error);if(!r.data)throw new ApiError(404,'学校不存在。');return json({ok:true});
    }
    if(route==='admin/couriers'&&method==='GET'){
      const r=await db().from('couriers').select(`${assignments},payment_path`).order('created_at',{ascending:false});
      checkDb(r.error);
      return json({couriers:r.data!.map(({payment_path,...c})=>({...c,has_payment_code:!!payment_path}))});
    }
    if(route==='admin/customers'&&method==='GET'){
      const page=z.coerce.number().int().min(0).max(100000).parse(req.nextUrl.searchParams.get('page')||'0'),size=20;
      const r=await db().from('customers').select('id,phone,profile,created_at',{count:'exact'}).order('created_at',{ascending:false}).order('id',{ascending:false}).range(page*size,(page+1)*size-1).not('phone','is',null);
      checkDb(r.error);return json({customers:r.data,total:r.count??0});
    }
    if(route==='admin/couriers'&&method==='POST'){
      const {password,...input}=z.object({school_id:id,building:profileSchema.shape.building,name:name(24),username,password:passwordSchema,enabled:z.boolean().default(false)}).parse(await read());
      const school=await db().from('schools').select('id').eq('id',input.school_id).eq('active',true).maybeSingle();
      checkDb(school.error);if(!school.data)throw new ApiError(409,'请先选择启用的学校。');
      const r=await db().from('couriers').insert({...input,password_hash:hashPassword(password)}).select(assignments).single();
      courierWrite(r.error);return json(r.data,201);
    }
    if(path[1]==='couriers'&&path.length===4&&path[3]==='renew'&&method==='POST'){
      const {months}=z.object({months:z.number().int().min(1).max(12)}).strict().parse(await read());
      const r=await db().rpc('renew_courier_license',{p_courier_id:id.parse(path[2]),p_months:months});
      checkDb(r.error);
      if(!r.data)throw new ApiError(404,'配送员不存在。');
      return json({license_expires_at:r.data});
    }
    if(path[1]==='couriers'&&path.length===3&&method==='PATCH'){
      const {enabled,password}=z.object({enabled:z.boolean().optional(),password:passwordSchema.optional()}).refine(x=>x.enabled!==undefined||!!x.password).parse(await read());
      const courier=id.parse(path[2]);
      const r=await db().rpc('set_courier_access',{p_courier_id:courier,p_enabled:enabled??null,p_password_hash:password?hashPassword(password):null});
      courierWrite(r.error);if(!r.data)throw new ApiError(404,'配送员不存在。');
      return json({ok:true});
    }
    throw new ApiError(404,'没有找到此接口。');
  }
  if(path[0]!=='courier')return;
  if(route==='courier/login'&&method==='POST'){
    const input=z.object({username,password:z.string().min(1).max(128)}).parse(await read());
    await rateLimit(`courier:login:${ipKey(req)}`,20,900);
    await rateLimit(`courier:account:${input.username}`,8,900);
    const {data,error}=await db().from('couriers').select('id,password_hash,enabled').eq('username',input.username).maybeSingle();
    checkDb(error);
    if(!verifyPassword(input.password,data?.password_hash??loginFallback)||!data?.enabled)throw new ApiError(401,'账号、密码不正确，或配送资格尚未开通。');
    const token=newToken();
    const session=await db().rpc('start_courier_session',{
      p_courier_id:data.id,p_password_hash:data.password_hash,p_token_hash:tokenHash(token),
      p_expires_at:new Date(Date.now()+sessionSeconds*1000).toISOString(),
    });
    checkDb(session.error);
    if(!session.data)throw new ApiError(401,'账号或密码已变化，请重新登录。');
    const res=json({ok:true});setCookie(res,req,cookie,token,sessionSeconds);return res;
  }
  const runner=await getRunner(req);
  if(route==='courier/session'&&method==='GET'){
    const r=await db().from('schools').select('name,active').eq('id',runner.school_id).single();checkDb(r.error);
    const {payment_path,...publicRunner}=runner;
    return json({...publicRunner,has_payment_code:!!payment_path,school_name:r.data!.name,school_active:r.data!.active});
  }
  if(route==='courier/password'&&method==='POST'){
    const input=z.object({current_password:z.string().min(1).max(128),new_password:passwordSchema}).strict().parse(await read());
    await rateLimit(`courier:password:${runner.id}`,8,900);
    const credential=await db().from('couriers').select('password_hash').eq('id',runner.id).eq('enabled',true).maybeSingle();
    checkDb(credential.error);
    if(!credential.data)throw new ApiError(401,'账号已变化，请重新登录。');
    const previous=credential.data.password_hash;
    if(!verifyPassword(input.current_password,previous))throw new ApiError(400,'当前密码不正确。');
    if(input.new_password===input.current_password)throw new ApiError(400,'新密码不能和当前密码相同。');
    const changed=await db().rpc('change_courier_password',{
      p_courier_id:runner.id,p_expected_hash:previous,p_new_hash:hashPassword(input.new_password),
      p_session_hash:tokenHash(req.cookies.get(cookie)!.value),
    });
    checkDb(changed.error);
    if(!changed.data)throw new ApiError(401,'登录状态或密码已变化，请重新登录。');
    const res=json({ok:true});setCookie(res,req,cookie,'',0);return res;
  }
  if(route==='courier/logout'&&method==='POST'){
    checkDb((await db().from('courier_sessions').delete().eq('token_hash',tokenHash(req.cookies.get(cookie)!.value))).error);
    const res=json({ok:true});setCookie(res,req,cookie,'',0);return res;
  }
  if(route==='courier/online'&&method==='PATCH'){
    const {online}=z.object({online:z.boolean()}).parse(await read());
    const result=await db().rpc('set_courier_online',{p_courier_id:runner.id,p_online:online});
    checkDb(result.error);
    return json({ok:true});
  }
  if(route==='courier/pricing'&&method==='GET'){
    const [pricing,defaults]=await Promise.all([
      db().from('couriers').select(pricingColumns).eq('id',runner.id).eq('enabled',true).single(),
      db().from('site_settings').select('sunny_price,rainy_price').eq('id',1).single(),
    ]);
    checkDb(pricing.error);checkDb(defaults.error);
    return json({rates:readRates(pricing.data!),defaults:defaults.data});
  }
  if(route==='courier/pricing'&&method==='PATCH'){
    const input=courierRatesSchema.parse(await read());
    const r=await db().from('couriers').update(input).eq('id',runner.id).eq('enabled',true).select('id').maybeSingle();
    checkDb(r.error);
    if(!r.data)throw new ApiError(403,'配送资格已停用。');
    return json({ok:true});
  }
  if(route==='courier/payment-code'&&method==='POST')return upload(req,runner.id);
  if(route==='courier/payment-code'&&method==='GET')return paymentImage(req,runner.payment_path);
  if(route==='courier/income'&&method==='GET'){
    const r=await db().rpc('courier_income',{p_courier_id:runner.id,p_is_test:isTestRequest(req)});
    checkDb(r.error);return json({...r.data,is_test_mode:isTestRequest(req)});
  }
  if(route==='courier/orders'&&method==='GET'){
    const tab=z.enum(['active','history','unpaid']).parse(req.nextUrl.searchParams.get('tab')||'active');
    const page=z.coerce.number().int().min(0).max(100000).parse(req.nextUrl.searchParams.get('page')||'0');
    const fields=tab==='active'?orderFields:'id,amount,service,status,is_test,created_at,payment_confirmed_at,delivery_accepted_at';
    const r=await db().from('orders').select(fields,{count:'exact'}).eq('courier_id',runner.id).eq('school_id',runner.school_id).eq('building',runner.building)
      .eq('is_test',isTestRequest(req))
      .in('status',tab==='active'?['pending_verification']:tab==='history'?['completed','cancelled']:['pending_payment'])
      .order('created_at',{ascending:false}).order('id',{ascending:false}).range(page*20,(page+1)*20-1);
    checkDb(r.error);
    const orders=(r.data as unknown as Record<string,unknown>[]).map(o=>o.delivery_accepted_at?o:{
      id:o.id,amount:o.amount,service:o.service,status:o.status,is_test:o.is_test,created_at:o.created_at,payment_confirmed_at:o.payment_confirmed_at,
    });
    return json({orders,total:r.count??0});
  }
  if(path[1]==='orders'&&path.length===3&&method==='PATCH'){
    const {action}=z.object({action:z.enum(['confirm_payment','accept','complete'])}).parse(await read());
    const r=await db().rpc('manage_courier_order',{p_order_id:id.parse(path[2]),p_action:action,p_courier_id:runner.id,p_is_test:isTestRequest(req)});
    checkDb(r.error);return json(action==='confirm_payment'?{ok:true}:safeOrder(r.data));
  }
  throw new ApiError(404,'没有找到此接口。');
}

function courierWrite(error:{code?:string;message:string}|null){
  if(error?.code==='23505'||error?.message.includes('duplicate')){
    throw new ApiError(409,error.message.includes('username')?'该配送员账号已存在。':'这所学校的这个楼栋已有一个开通的配送员。');
  }
  checkDb(error);
}
