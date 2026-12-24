'use client';
import { useState } from 'react';
import { ArrowRight, Check, MapPin, Phone, ShoppingBag, UserRound } from 'lucide-react';
import SchoolPicker from './school-picker';
import { useLive } from '@/lib/client';
import type { Profile, Schools } from '@/lib/types';
import { normalizeBuilding } from '@/lib/delivery';
import { profileSchema } from '@/lib/validation';
import { Back, Button, Notice } from './ui';

export default function ProfileForm({ initial, onSave, first, ready, sessionError, retry, onSwitchPhone }: {
  initial: Partial<Profile>; onSave: (p: Profile) => Promise<void>; first: boolean; ready: boolean; sessionError: string; retry: () => Promise<void>; onSwitchPhone: () => void;
}) {
  const list=useLive<Schools>('/api/schools',true,{refreshOnFocus:false});
  const [school,setSchool]=useState(initial.school_id||'');
  const [error, setError] = useState('');
  const [busy,setBusy]=useState(false);
  const [building, setBuilding] = useState(initial.building || '');
  const canonicalBuilding = building ? normalizeBuilding(building) : null;
  async function submit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault(); setError('');
    const fields=Object.fromEntries(new FormData(e.currentTarget));
    if(!list.data){setError('请等待学校列表加载。');return;}
    if(list.data.required&&!list.data.schools.some(s=>s.id===fields.school_id)){setError('请选择当前开放的学校。');return;}
    const parsed=profileSchema.safeParse(fields);
    if (!parsed.success) { setError(parsed.error.issues[0].message); return; }
    setBusy(true);
    try { await onSave(parsed.data); } catch(e) { setError((e as Error).message); } finally { setBusy(false); }
  }
  return <>
    {!first && <Back title="修改个人资料" />}
    <div className={`profile-intro ${first ? 'first' : ''}`}>
      {first && <div className="welcome-icon"><ShoppingBag size={33} strokeWidth={1.5} /><span><Check size={14} /></span></div>}
      <div className="eyebrow">{first ? '你好，同学' : '你的联系方式'}</div>
      <h1>{first ? <>快递、外卖，<br />顺路帮你带回来<span>。</span></> : '方便找到你，安心送到。'}</h1>
      <p>{first ? '补全送达信息，下次不用再填。' : '资料保存在云端，修改后对新订单生效。'}</p>
    </div>
    <form className="profile-form" onSubmit={submit}>
      <label>怎么称呼你<div className="input-icon"><UserRound size={19} /><input name="name" aria-label="姓名" placeholder="填写你的姓名" autoComplete="name" maxLength={24} required defaultValue={initial.name} /></div></label>
      {list.error&&<Notice>暂时无法获取学校列表。<button type="button" className="text-button" onClick={list.refresh}>重试</button></Notice>}
      {list.data?.required&&(list.data.schools.length?<SchoolPicker schools={list.data.schools} value={school} onChange={setSchool}/>:<Notice>目前没有开放的学校，请稍后再来。</Notice>)}
      <fieldset className="address-fields"><legend>送到哪个宿舍 <span className="required-label">两项都要填</span></legend>
        <div className="address-grid">
          <label>几号楼<div className="input-icon"><MapPin size={18} /><input name="building" aria-label="几号楼" placeholder="例如：2 或 二" maxLength={24} required value={building} onChange={e => setBuilding(e.target.value)} /></div></label>
          <label>宿舍号<input name="room" aria-label="宿舍号" placeholder="例如：502" maxLength={24} required defaultValue={initial.room} autoComplete="address-line2" /></label>
        </div>
        <p className={`address-hint ${building && !canonicalBuilding ? 'invalid' : ''}`}>{canonicalBuilding ? `将统一保存为「${canonicalBuilding}」` : building ? '楼栋写法不正确，请填写 2、二、2号或第2号楼。' : '支持 2、二、2号、第2号楼等写法，宿舍号请填在右侧。'}</p>
      </fieldset>
      <label>联系手机号<div className="input-icon"><Phone size={18} /><input name="phone" aria-label="手机号" type="tel" inputMode="tel" placeholder="填写 11 位手机号" autoComplete="tel" maxLength={11} pattern="1[3-9][0-9]{9}" required readOnly defaultValue={initial.phone} /></div></label>
      {error && <Notice>{error}</Notice>}
      {sessionError && <Notice>{sessionError}<button type="button" className="text-button" onClick={() => void retry()}>重试连接</button></Notice>}
      <Button type="submit" busy={busy} disabled={!ready||!list.data||!!(list.data.required&&!list.data.schools.length)}>{first ? '进入网站' : '保存资料'}<ArrowRight size={19} /></Button>
    </form>
    <button type="button" className="recover-entry" onClick={onSwitchPhone}>换个手机号进入</button>
  </>;
}
