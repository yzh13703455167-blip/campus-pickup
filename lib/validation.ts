import { z } from 'zod';
import { MAX_PARCELS, normalizeBuilding, normalizeRoom } from './delivery';
const text = (max: number) => z.string().trim().min(1, '请填写完整信息').max(max, `最多 ${max} 个字`);
export const profileSchema = z.object({
  school_id: z.uuid().optional(),
  name: text(24),
  building: text(24).transform(normalizeBuilding).refine((v): v is string => v !== null, '请填写楼栋号，例如 2、二、2号或第2号楼'),
  room: text(24).transform(normalizeRoom).pipe(z.string().min(1, '请填写宿舍号').max(20).regex(/^[\p{L}\p{N}-]+$/u, '宿舍号请单独填写，例如 502 或 A502')),
  phone: z.string().trim().regex(/^1[3-9]\d{9}$/, '请输入正确的 11 位手机号'),
});
export const pickupItemSchema = z.object({
  pickup_code: text(80), location: text(100),
  note: z.string().trim().max(300, '备注最多 300 个字').default(''),
  is_heavy: z.boolean().default(false), is_locker: z.boolean().default(false),
}).refine(x => !x.is_locker || x.note.length > 0, { message: '快递柜取件请注明具体柜名或柜号', path: ['note'] });
export const orderSchema = profileSchema.extend({
  service: z.enum(['food', 'parcel']), items: z.array(pickupItemSchema).min(1).max(MAX_PARCELS),
  request_id: z.uuid(), expected_amount: z.number().int().min(1).max(100000),
}).refine(x => x.service !== 'food' || (x.items.length === 1 && !x.items[0].is_heavy && !x.items[0].is_locker), { message: '外卖订单请填写一份取餐信息', path: ['items'] });
export const settingsSchema = z.object({
  site_name: text(24), is_open: z.boolean(), weather: z.enum(['sunny', 'rainy']),
  sunny_price: z.number().int().min(1, '价格至少 0.01 元').max(100000, '价格最多 1000 元'),
  rainy_price: z.number().int().min(1, '价格至少 0.01 元').max(100000, '价格最多 1000 元'),
});
export const passwordSchema = z.string().min(7, '新密码至少 7 位').max(128, '密码最多 128 位');


const cents=(max:number,min=1)=>z.number().int().min(min).max(max);
export const courierRatesSchema=z.object({
  food_sunny_price:cents(100000).nullable(),
  food_rainy_price:cents(100000).nullable(),
  parcel_one:cents(2500),parcel_two:cents(5000),parcel_three:cents(7500),parcel_four:cents(10000),
  parcel_extra:cents(2500),parcel_rain_extra:cents(2500,0),parcel_heavy:cents(5000),
}).strict();
