import type { PickupItem, Profile } from './types';

export const MAX_PARCELS = 20;
export const FOOD_LOCATIONS = ['河间路1186号美团外卖柜'];
export const PARCEL_LOCATIONS = ['校内1048号妈妈驿站', '河间路1077号兔喜生活'];

/** 只接受完整的楼栋写法，避免把“2号楼502”错误识别成楼栋。 */
export function normalizeBuilding(input: string): string | null {
  const value = input.normalize('NFKC').replace(/\s/g, '');
  const match = /^(?:第)?([0-9一二三四五六七八九十百零〇两]+)(?:号?(?:宿舍楼|楼|栋|幢)|号)?$/.exec(value);
  if (!match) return null;
  const number = match[1];
  const digits: Record<string, number> = { 零: 0, 〇: 0, 一: 1, 二: 2, 两: 2, 三: 3, 四: 4, 五: 5, 六: 6, 七: 7, 八: 8, 九: 9 };
  let result = 0;
  if (/^\d+$/.test(number)) result = Number(number);
  else if (/^[零〇一二两三四五六七八九]+$/.test(number)) result = Number([...number].map(x => digits[x]).join(''));
  else {
    if (!/^[零〇一二两三四五六七八九十百]+$/.test(number)) return null;
    let digit = 0; let previousUnit = 1000;
    for (const char of number) {
      if (char === '十' || char === '百') {
        const unit = char === '百' ? 100 : 10;
        if (unit >= previousUnit) return null;
        result += (digit || 1) * unit; digit = 0; previousUnit = unit;
      } else digit = digits[char];
    }
    result += digit;
  }
  return Number.isInteger(result) && result >= 1 && result <= 999 ? `${result}号楼` : null;
}

export const normalizeRoom = (input: string) => input.normalize('NFKC').trim().replace(/(?:宿舍|室)$/, '').trim();
export const deliveryAddress = (profile: Pick<Profile, 'building' | 'room'>) => `${profile.building} · ${profile.room} 室`;

/** 旧资料只在能明确拆分楼栋和房间时迁移，否则要求用户补全。 */
export function migrateProfile(value: unknown): Partial<Profile> {
  if (!value || typeof value !== 'object') return {};
  const p = value as Record<string, unknown>;
  const result: Partial<Profile> = {};
  for (const field of ['name', 'phone', 'building', 'room', 'school_id'] as const) if (typeof p[field] === 'string') result[field] = p[field];
  if (!result.building && typeof p.dorm === 'string') {
    const old = p.dorm.normalize('NFKC').trim();
    const match = /^(.+?(?:楼|栋|幢))\s*(.+)$/.exec(old) || /^(\d+)\s*[-—]\s*(\w+)$/.exec(old);
    if (match) { result.building = normalizeBuilding(match[1]) || ''; result.room = normalizeRoom(match[2]); }
  }
  return result;
}

export {normalParcelPrice,parcelPrice} from './courier-pricing';
export const blankPickup = (): PickupItem => ({ pickup_code: '', location: '', note: '', is_heavy: false, is_locker: false });
