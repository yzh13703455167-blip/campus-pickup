import type { CourierRates } from './courier-pricing';
export type Profile = { name: string; building: string; room: string; phone: string; school_id?: string };
export type CloudProfile = { profile: Profile | null; phone: string | null; draft: Partial<Profile> };
export type PickupItem = { pickup_code: string; location: string; note: string; is_heavy: boolean; is_locker: boolean };
export type PriceBreakdown = { normal_count: number; heavy_count: number; normal_amount: number; rain_amount: number; heavy_amount: number; total: number };
export type IncomeSummary = Record<'day' | 'week' | 'month' | 'total', { amount: number; count: number }> & { timezone: string; as_of: string; is_test_mode: boolean };
export type Service = 'food' | 'parcel';
export type Status = 'pending_payment' | 'pending_verification' | 'completed' | 'cancelled';
export type Settings = {
  site_name: string; is_open: boolean; weather: 'sunny' | 'rainy';
  sunny_price: number; rainy_price: number; payment_path: string | null; updated_at: string; is_test_mode: boolean;
};
export type Order = {
  name: string; phone: string; dorm: string; building: string | null; room: string | null;
  items: PickupItem[] | null; price_breakdown: PriceBreakdown | null;
  id: string; service: Service; pickup_code: string; note: string; amount: number;
  weather: 'sunny' | 'rainy'; status: Status; is_test: boolean; payment_confirmed_at: string | null;
  created_at: string; updated_at: string;
  school_id?: string | null; school_name?: string | null; courier_name?: string | null; delivery_accepted_at?: string | null;
};
export const serviceNames = { food: '代取外卖', parcel: '代取快递' };
export const statusNames: Record<Status, string> = {
  pending_payment: '待付款', pending_verification: '待核实', completed: '已完成', cancelled: '已取消',
};
export const money = (cents: number) => (cents / 100).toFixed(2).replace(/\.00$/, '');
export const currentPrice = (s: Settings) => s.weather === 'sunny' ? s.sunny_price : s.rainy_price;
export const dateTime = (date: string) => new Intl.DateTimeFormat('zh-CN', {
  timeZone: 'Asia/Shanghai', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hour12: false,
}).format(new Date(date));

export type OrderList = {orders:Order[];total:number;page:number;pageSize:number};
export type BuildingCount = {building:string|null;count:number};
export type AdminOverview = OrderList & {settings:Settings;revision:string;stats_error?:string;stats?:{income:IncomeSummary;buildings:BuildingCount[];updated_at:string}};

export type School = { id: string; name: string; active: boolean };
export type Schools = { schools: School[]; required: boolean };
export type ServiceArea = { school_name: string; available: boolean; courier_name: string | null; rates: CourierRates | null };
export type Courier = { id: string; name: string; username: string; school_id: string; building: string; enabled: boolean; online: boolean; has_payment_code: boolean; license_expires_at: string };
export type CourierSession = Courier & { school_name: string; school_active: boolean };
