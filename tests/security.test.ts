import { test } from 'node:test';
import assert from 'node:assert/strict';
import { hashPassword, imageType, newToken, tokenHash, verifyPassword } from '../lib/crypto';
import { orderSchema, passwordSchema, profileSchema, settingsSchema } from '../lib/validation';
test('密码使用随机盐哈希，错误密码不能验证',()=>{
  const a=hashPassword('strong-password-123');const b=hashPassword('strong-password-123');
  assert.notEqual(a,b);assert(verifyPassword('strong-password-123',a));
  assert(!verifyPassword('wrong',a));assert(!verifyPassword('wrong','invalid'));
});
test('浏览器凭证随机生成，数据库只保存哈希',()=>{
  const a=newToken();assert.match(a,/^[\w-]{43}$/);assert.notEqual(a,newToken());assert.equal(tokenHash(a).length,64);assert.notEqual(tokenHash(a),a);
});
test('输入验证拒绝伪造金额、负数价格和错误联系方式',()=>{
  assert(passwordSchema.safeParse('1234567').success);assert(!passwordSchema.safeParse('123456').success);
  const profile={name:'小林',building:'3',room:'502',phone:'13800138000'};
  assert(profileSchema.safeParse(profile).success);
  assert(!profileSchema.safeParse({...profile,phone:'123'}).success);
  assert(!orderSchema.safeParse({...profile,service:'food',items:[{pickup_code:'12',location:'驿站',note:'',is_heavy:false,is_locker:false}],request_id:crypto.randomUUID(),expected_amount:2.5}).success);
  assert(!settingsSchema.safeParse({site_name:'校园代取',is_open:true,weather:'sunny',sunny_price:-1,rainy_price:300}).success);
});
test('收款图片按文件头识别，拒绝 SVG/HTML',()=>{
  assert.equal(imageType(Buffer.from('<svg onload="alert(1)">')),null);
  assert.equal(imageType(Buffer.from('<html>test</html>')),null);
  assert.equal(imageType(new Uint8Array([255,216,255,224])),'image/jpeg');
});
