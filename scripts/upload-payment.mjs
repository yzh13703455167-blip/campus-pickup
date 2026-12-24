import { createClient } from '@supabase/supabase-js';
import { readFile } from 'node:fs/promises';
import { randomUUID } from 'node:crypto';
const { SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY }=process.env;
if(!SUPABASE_URL||!SUPABASE_SERVICE_ROLE_KEY){console.error('请先在 .env.local 填写 Supabase 地址与服务端密钥。');process.exit(1);}
const client=createClient(SUPABASE_URL,SUPABASE_SERVICE_ROLE_KEY,{auth:{persistSession:false}});
const key=`initial-${randomUUID()}.jpg`;
try{
  const settings=await client.from('site_settings').select('payment_path').eq('id',1).single();
  if(settings.error)throw settings.error;
  if(settings.data.payment_path&&!process.argv.includes('--replace')){console.log('云端已经设置收款码，未覆盖。更换请用管理后台，或追加 --replace。');process.exit(0);}
  const bytes=await readFile(new URL('../assets/initial-payment.jpg',import.meta.url));
  const uploaded=await client.storage.from('payment-codes').upload(key,bytes,{contentType:'image/jpeg'});
  if(uploaded.error)throw uploaded.error;
  const updated=await client.from('site_settings').update({payment_path:key,updated_at:new Date().toISOString()}).eq('id',1);
  if(updated.error){await client.storage.from('payment-codes').remove([key]);throw updated.error;}
  console.log('你的微信收款码已保存到 Supabase 云端，可在后台预览。');
}catch(error){console.error('上传失败：',error.message);process.exit(1);}
