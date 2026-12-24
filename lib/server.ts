import 'server-only';
import { createClient } from '@supabase/supabase-js';
import { NextRequest, NextResponse } from 'next/server';
import { tokenHash, privateKey } from './crypto';
import { isTestMode } from './order-mode';

export class ApiError extends Error {
  constructor(public status: number, message: string, public code = 'ERROR') { super(message); }
}
function createServiceClient(url:string,key:string){
  return createClient(url,key,{auth:{persistSession:false,autoRefreshToken:false}});
}
let serviceClient:ReturnType<typeof createServiceClient>|undefined;
export function db() {
  const { SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY, APP_SECRET } = process.env;
  if (!SUPABASE_URL || !SUPABASE_SERVICE_ROLE_KEY || !APP_SECRET || APP_SECRET.length < 32)
    throw new ApiError(503, '网站尚未完成配置，请联系管理员连接 Supabase。', 'NOT_CONFIGURED');
  return serviceClient??=createServiceClient(SUPABASE_URL,SUPABASE_SERVICE_ROLE_KEY);
}
export function assertOrigin(req: NextRequest) {
  const origin = req.headers.get('origin');
  // Next.js 在生产启动和反向代理后可能规范化 req.url 的 hostname。
  // Host 是浏览器实际访问的主机；转发协议由 Next.js / Netlify 代理提供。
  if (origin !== requestOrigin(req)) throw new ApiError(403, '请求来源无效，请刷新页面重试。');
  const length = Number(req.headers.get('content-length') || 0);
  if (length > 6 * 1024 * 1024) throw new ApiError(413, '图片不能超过 5MB。');
}
function requestOrigin(req: NextRequest) {
  const protocol = req.headers.get('x-forwarded-proto')?.split(',')[0].trim() || new URL(req.url).protocol.slice(0,-1);
  return `${protocol}://${req.headers.get('host') || new URL(req.url).host}`;
}
export const isTestRequest = (req: NextRequest) => isTestMode(requestOrigin(req), process.env.ORDER_MODE);
export function json(value: unknown, status = 200) {
  return NextResponse.json(value, { status, headers: { 'Cache-Control': 'private, no-store, max-age=0', Vary: 'Cookie' } });
}
export const userCookie = 'campus_customer';
export const adminCookie = 'campus_admin';
export function setCookie(res: NextResponse, req: NextRequest, name: string, token: string, maxAge: number) {
  res.cookies.set(name, token, { httpOnly: true, secure: requestOrigin(req).startsWith('https://'), sameSite: 'lax', path: '/', maxAge });
}
export function checkDb(error: { message: string } | null) {
  if (!error) return;
  const messages: Record<string, [number, string]> = {
    SCHOOL_UNAVAILABLE: [409, '这所学校暂未开放，请修改个人资料。'],
    SCHOOL_REQUIRED: [400, '请先在个人资料选择学校。'],
    PROFILE_MISMATCH: [409, '学校或宿舍资料已变化，请重新打开下单页。'],
    ROUTE_UNAVAILABLE: [409, '你所在学校和楼栋目前没有可接单的配送员。'],
    COURIER_LICENSE_EXPIRED: [409, '配送许可已到期，请联系管理员续期。'],
    COURIER_ONLINE_UNAVAILABLE: [409, '学校须已启用，且你需要上传收款码后才能上线。'],
    INVALID_LICENSE_MONTHS: [400, '续期请选择 1 至 12 个月。'],
    COURIER_PAYMENT_ONLY: [403, '此单由收款配送员核实到账。'],
    COURIER_HAS_OPEN_ORDERS: [409, '该配送员还有未处理的订单。请先让他暂停接单，处理完后再停用。'],
    DELIVERY_UNACCEPTED: [409, '请先接单，再完成订单。'],
    SHOP_CLOSED: [409, '现在暂停营业，请稍后再来。'],
    PAYMENT_NOT_READY: [409, '管理员尚未设置收款码，暂时不能下单。'],
    PRICE_CHANGED: [409, '当前价格已更新，请确认新价格后再次提交。'],
    ORDER_NOT_FOUND: [404, '没有找到此订单。'],
    INVALID_TRANSITION: [409, '订单状态已变化，请刷新后重试。'],
    PAYMENT_UNCONFIRMED: [409, '请先核实到账，再完成订单。'],
    INVALID_CUSTOMER: [401, '浏览器身份已失效，请重新进入网站。'],
    FORBIDDEN: [403, '无权执行此操作。'],
    INVALID_ADDRESS: [400, '请分别填写有效的楼栋号和宿舍号。'],
    INVALID_ITEMS: [400, '请补全每一件的取件码、位置；快递柜需注明具体柜名或柜号。'],
  };
  for (const [code, [status,message]] of Object.entries(messages))
    if (error.message.includes(code)) throw new ApiError(status,message,code);
  console.error('[database]', error.message.replace(/https?:\/\/\S+/g, '[url]'));
  throw new ApiError(503, '暂时无法连接数据服务，请稍后重试；管理员请检查数据库初始化及环境变量。');
}
export async function settingsRow() {
  const { data, error } = await db().from('site_settings').select('*').eq('id', 1).single();
  checkDb(error);
  return data!;
}
export const publicSettingsFields = 'site_name,is_open,weather,sunny_price,rainy_price,payment_path,updated_at';
export const orderFields = 'id,service,name,dorm,building,room,phone,pickup_code,note,items,price_breakdown,amount,weather,status,is_test,payment_confirmed_at,created_at,updated_at,school_id,school_name,courier_name,delivery_accepted_at';
export function safeOrder(order: Record<string, unknown>) {
  return Object.fromEntries(orderFields.split(',').map(key => [key, order[key]]));
}
export async function customer(req: NextRequest, required = true) {
  const token = req.cookies.get(userCookie)?.value;
  if (token && /^[\w-]{43}$/.test(token)) {
    const { data,error } = await db().from('customers').select('id').eq('token_hash', tokenHash(token)).maybeSingle();
    checkDb(error);
    if (data) return data.id as string;
    const alternate = await db().from('customer_sessions').select('customer_id,expires_at').eq('token_hash',tokenHash(token)).maybeSingle();
    checkDb(alternate.error);
    if (alternate.data && new Date(alternate.data.expires_at).getTime() > Date.now()) return alternate.data.customer_id as string;
  }
  if (required) throw new ApiError(401, '浏览器身份已失效，请重新进入网站。');
  return null;
}
export async function admin(req: NextRequest) {
  const token = req.cookies.get(adminCookie)?.value;
  if (!token || !/^[\w-]{43}$/.test(token)) throw new ApiError(401, '请先登录管理员账号。');
  // 两项查询互不依赖；鉴权结果仍在每次请求中检查，不缓存会话或密码版本。
  const [sessionResult,settings]=await Promise.all([
    db().from('admin_sessions').select('auth_version,expires_at').eq('token_hash',tokenHash(token)).maybeSingle(),
    settingsRow(),
  ]);
  checkDb(sessionResult.error);const data=sessionResult.data;
  if (!data || new Date(data.expires_at).getTime() <= Date.now()) throw new ApiError(401, '登录已过期，请重新登录。');
  if (data.auth_version !== settings.auth_version) throw new ApiError(401, '密码已修改，请重新登录。');
  return settings;
}
export async function rateLimit(key: string, limit: number, seconds: number) {
  const { data,error } = await db().rpc('take_rate_limit',{ p_key: key, p_limit: limit, p_seconds: seconds });
  checkDb(error);
  if (!data) throw new ApiError(429, '操作太频繁，请稍后再试。');
}
export function ipKey(req: NextRequest) {
  const ip = req.headers.get('x-nf-client-connection-ip') || req.headers.get('x-forwarded-for')?.split(',')[0] || 'local';
  return privateKey(ip, process.env.APP_SECRET || 'unconfigured');
}

// 浏览器凭证绑定一个号码；请求参数不能覆盖这个号码。
export async function customerAccount(req: NextRequest, requirePhone = true) {
  const id = await customer(req);
  let result = await db().from('customers').select('id,phone,profile').eq('id',id).single();
  checkDb(result.error);
  if (result.data?.phone) {
    const mapping = await db().from('phone_accounts').select('customer_id').eq('phone',result.data.phone).maybeSingle();
    checkDb(mapping.error);
    if (mapping.data && mapping.data.customer_id !== id) {
      result = await db().from('customers').select('id,phone,profile').eq('id',mapping.data.customer_id).single();
      checkDb(result.error);
    }
  }
  if (requirePhone && !result.data?.phone) throw new ApiError(401,'请先填写手机号进入网站。');
  return result.data! as {id:string;phone:string|null;profile:unknown};
}
