'use client';
import { useRef, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { ArrowLeft, ArrowRight, ChevronRight, MapPin, Minus, Package, Pencil, Plus } from 'lucide-react';
import { api } from '@/lib/client';
import { blankPickup, deliveryAddress, FOOD_LOCATIONS, MAX_PARCELS, PARCEL_LOCATIONS } from '@/lib/delivery';
import { foodPrice, parcelPrice } from '@/lib/courier-pricing';
import { money, Order, PickupItem, Profile, ServiceArea, serviceNames, Settings } from '@/lib/types';
import { orderSchema, pickupItemSchema } from '@/lib/validation';
import { newRequestId } from '@/lib/client-id';
import { Back, Button, Empty, Loading, Notice, WeatherIcon } from './ui';

export default function OrderForm({ profile, settings: s, service, ready, refresh, deliveryAvailable, area, schoolNeeded }: {
  profile: Profile; settings: Settings | null; service: string; ready: boolean; refresh: () => void; deliveryAvailable:boolean; area:ServiceArea|null; schoolNeeded:boolean;
}) {
  const router = useRouter();
  const [count, setCount] = useState(1);
  const [step, setStep] = useState<'count' | 'items' | 'review'>(service === 'parcel' ? 'count' : 'items');
  const [index, setIndex] = useState(0);
  const [items, setItems] = useState<PickupItem[]>([service === 'food' ? { ...blankPickup(), pickup_code: profile.phone.slice(-4), location: profile.school_id?'':FOOD_LOCATIONS[0] } : blankPickup()]);
  const [busy, setBusy] = useState(false); const [error, setError] = useState('');
  const requestId = useRef(''); const lock = useRef(false);
  if (service !== 'food' && service !== 'parcel') return <><Back title="选择服务" /><Empty title="没有找到这项服务">请回首页选择外卖或快递代取。</Empty></>;
  if (!s) return <Loading />;
  const parcel = service === 'parcel';
  const rates=area?.rates??undefined;
  const breakdown = parcel ? parcelPrice(items, s.weather,rates) : null;
  const amount = breakdown ? breakdown.total : foodPrice(s,rates);
  function updateItem(value: Partial<PickupItem>) { setItems(all => all.map((item, i) => i === index ? { ...item, ...value } : item)); setError(''); }
  function next(e: React.FormEvent) {
    e.preventDefault(); setError('');
    const parsed = pickupItemSchema.safeParse(items[index]);
    if (!parsed.success) { setError(parsed.error.issues[0].message); return; }
    if (index + 1 < items.length) { setIndex(index + 1); window.scrollTo({ top: 0, behavior: 'smooth' }); }
    else { setStep('review'); window.scrollTo({ top: 0, behavior: 'smooth' }); }
  }
  async function submit(e: React.FormEvent) {
    e.preventDefault(); if (lock.current) return;
    if (!requestId.current) requestId.current = newRequestId();
    const parsed = orderSchema.safeParse({ ...profile, service, items, request_id: requestId.current, expected_amount: amount });
    if (!parsed.success) { setError(parsed.error.issues[0].message); return; }
    lock.current = true; setBusy(true); setError('');
    try {
      const order = await api<Order>('/api/orders', { method: 'POST', body: JSON.stringify(parsed.data) });
      router.replace(`/pay/${order.id}`);
    } catch (e) { setError((e as Error).message); refresh(); lock.current = false; setBusy(false); }
  }
  const allowed = ready && s.is_open && deliveryAvailable;
  return <>
    <Back title={serviceNames[service]} />
    <div className="page-intro"><h2>{parcel ? step === 'count' ? '一起带回来，更划算。' : step === 'review' ? '核对一下，就可以出发。' : `先填好第 ${index + 1} 件。` : '剩下的路，我来跑。'}</h2><p>{parcel ? step === 'count' ? '先选件数，再依次填写每件快递的取件信息。' : step === 'review' ? '不同取件码、不同驿站，都可以一起下单。' : `共 ${items.length} 件，每件的取件码和位置可以不同。` : '取餐码已填入手机号后四位，可按实际情况修改。'}</p></div>
    <div className="recipient-card"><div className="recipient-icon"><MapPin size={21} /></div><div><strong>{profile.name}<span>{profile.phone}</span></strong><p>{area?.school_name&&`${area.school_name} · `}{deliveryAddress(profile)}</p></div><Link href="/profile" aria-label="修改个人资料"><ChevronRight size={18} /></Link></div>
    {parcel && step === 'count' ? <section className="count-picker card">
      <h3>这次取几件快递？</h3>
      <div className="quantity-selector" role="group" aria-label="选择快递件数">
        <button type="button" aria-label="减少快递件数" disabled={count <= 1} onClick={() => setCount(n => Math.max(1, n - 1))}><Minus size={22} /></button>
        <output aria-label="快递件数" aria-live="polite"><strong>{count}</strong><span>件</span></output>
        <button type="button" aria-label="增加快递件数" disabled={count >= MAX_PARCELS} onClick={() => setCount(n => Math.min(MAX_PARCELS, n + 1))}><Plus size={22} /></button>
      </div>
      <Button disabled={!Number.isInteger(count) || count < 1 || count > MAX_PARCELS} onClick={() => { setItems(all => Array.from({ length: count }, (_, i) => all[i] || blankPickup())); setIndex(0); setStep('items'); }}>填写取件信息<ArrowRight size={18} /></Button>
    </section> : parcel && step === 'review' ? <form className="order-form" onSubmit={submit}>
      <div className="parcel-review-list">{items.map((item, i) => <section className="card parcel-review" key={i}><div className="parcel-review-heading"><strong>第 {i + 1} 件{item.is_heavy && <span className="heavy-label">重物</span>}</strong><button type="button" onClick={() => { setIndex(i); setStep('items'); }}><Pencil size={13} />修改</button></div><p><span>取件码</span><strong>{item.pickup_code}</strong></p><p><span>取件位置</span>{item.location}</p>{item.note && <p><span>{item.is_locker ? '快递柜说明' : '备注'}</span>{item.note}</p>}</section>)}</div>
      <PriceSummary amount={amount} settings={s} breakdown={breakdown} />
      {!allowed && <Unavailable settings={s} schoolNeeded={schoolNeeded} scoped={!!profile.school_id} />}{error && <Notice>{error}</Notice>}
      <Button type="submit" busy={busy} disabled={!allowed}>确认下单 · ¥{money(amount)}<ArrowRight size={18} /></Button>
      <button type="button" className="back-to-count" onClick={() => setStep('count')}>调整快递件数</button>
    </form> : <form className="order-form" onSubmit={parcel ? next : submit}>
      {parcel && <div className="parcel-step-header"><span><Package size={17} />第 {index + 1} 件 / 共 {items.length} 件</span><button type="button" onClick={() => { setStep('count'); setError(''); }}>调整件数</button></div>}
      <PickupFields scoped={!!profile.school_id} parcel={parcel} item={items[index]} update={updateItem} />
      <PriceSummary amount={amount} settings={s} breakdown={breakdown} />
      {!allowed && <Unavailable settings={s} schoolNeeded={schoolNeeded} scoped={!!profile.school_id} />}{error && <Notice>{error}</Notice>}
      <div className="parcel-step-actions">{parcel && index > 0 && <Button type="button" className="secondary" onClick={() => { setIndex(index - 1); setError(''); }}><ArrowLeft size={16} />上一件</Button>}<Button type="submit" busy={busy} disabled={parcel ? false : !allowed}>{parcel ? index + 1 < items.length ? '填写下一件' : '核对订单' : '确认下单'}<ArrowRight size={18} /></Button></div>
      {!parcel && <p className="form-footnote">下单后使用微信付款，{profile.school_id?'由收款配送员核实到账。':'由管理员人工核实到账。'}</p>}
    </form>}
  </>;
}

function PickupFields({ parcel, item, update, scoped }: { scoped:boolean; parcel: boolean; item: PickupItem; update: (x: Partial<PickupItem>) => void }) {
  const locations = scoped?[]:parcel ? PARCEL_LOCATIONS : FOOD_LOCATIONS;
  return <div className="card form-card">
    <label>{parcel ? '取件码' : '取餐码'}<input name="pickup_code" value={item.pickup_code} onChange={e => update({ pickup_code: e.target.value })} placeholder={parcel ? '例如：3-2-1234' : '手机号后四位，可修改'} maxLength={80} autoComplete="off" required /></label>
    <div className="location-field"><label>取件位置<input name="location" value={item.location} onChange={e => update({ location: e.target.value })} placeholder={scoped?"填写本校取件位置":"选择下方常用位置，也可以自行填写"} maxLength={100} required /></label>{locations.length>0&&<div className="location-presets" aria-label="常用取件位置">{locations.map(location => <button type="button" key={location} className={item.location === location ? 'selected' : ''} aria-pressed={item.location === location} onClick={() => update({ location })}><MapPin size={13} />{location}</button>)}</div>}</div>
    {parcel && <div className="parcel-flags"><label className="check-row"><input type="checkbox" checked={item.is_locker} onChange={e => update({ is_locker: e.target.checked })} /><span>快递在快递柜内<small>请在下方写明具体柜名或柜号，方便准确取件。</small></span></label><label className="check-row"><input type="checkbox" checked={item.is_heavy} onChange={e => update({ is_heavy: e.target.checked })} /><span>这件超过 2kg<small>请按实际重量选择，例如一箱牛奶。</small></span></label></div>}
    <label>{item.is_locker ? '快递柜说明' : '取件备注'} <span className="optional">{item.is_locker ? '必填' : '选填'}</span><textarea name="note" rows={3} maxLength={300} value={item.note} onChange={e => update({ note: e.target.value })} required={item.is_locker} placeholder={item.is_locker ? '例如：妈妈驿站旁 2 号柜，请写明具体柜名或柜号' : parcel ? '例如：易碎物品，请轻拿轻放' : '还有需要交代的内容，可以写在这里'} /></label>
  </div>;
}

function PriceSummary({ amount, settings: s, breakdown: b }: { amount: number; settings: Settings; breakdown: ReturnType<typeof parcelPrice> | null }) {
  return <div className="price-summary"><div><WeatherIcon rain={s.weather === 'rainy'} size={18} /><span>{b ? '本次代取合计' : s.weather === 'rainy' ? '雨天外卖代取价' : '晴天外卖代取价'}</span><strong>¥ {money(amount)}</strong></div><p>确认下单时锁定金额，之后天气变化不影响此订单。</p></div>;
}
function Unavailable({settings,schoolNeeded,scoped}:{settings:Settings;schoolNeeded:boolean;scoped:boolean}){
  return <Notice kind="info">{!settings.is_open?'当前暂停营业，暂时不能下单。':schoolNeeded?<Link href="/profile">请先在个人资料选择学校。</Link>:scoped?'你所在的学校和楼栋目前没有可接单的配送员。':!settings.payment_path?'尚未设置收款码，暂时不能下单。':'正在连接，请稍候。'}</Notice>;
}
