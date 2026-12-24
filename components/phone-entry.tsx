'use client';
import { useState } from 'react';
import { ArrowRight, Check, Phone, ShoppingBag } from 'lucide-react';
import { api } from '@/lib/client';
import { profileSchema } from '@/lib/validation';
import type { CloudProfile } from '@/lib/types';
import { Button, Notice } from './ui';

export default function PhoneEntry({initial,onEntered}:{initial?:string;onEntered:(cloud:CloudProfile)=>void}) {
  const [busy,setBusy]=useState(false);const [error,setError]=useState('');
  async function submit(e:React.FormEvent<HTMLFormElement>){
    e.preventDefault();setError('');
    const parsed=profileSchema.shape.phone.safeParse(new FormData(e.currentTarget).get('phone'));
    if(!parsed.success){setError(parsed.error.issues[0].message);return;}
    setBusy(true);
    try{onEntered(await api<CloudProfile>('/api/phone',{method:'POST',body:JSON.stringify({phone:parsed.data})}));}
    catch(e){setError((e as Error).message);}finally{setBusy(false);}
  }
  return <><div className="profile-intro first"><div className="welcome-icon"><ShoppingBag size={33} strokeWidth={1.5}/><span><Check size={14}/></span></div><div className="eyebrow">你好，同学</div><h1>少跑一趟，<br/>多一点方便<span>。</span></h1><p>先填手机号。来过的同学，资料和订单会自动回来。</p></div>
    <form className="profile-form" onSubmit={submit}><label>联系手机号<div className="input-icon"><Phone size={18}/><input aria-label="手机号" name="phone" type="tel" inputMode="tel" autoComplete="tel" placeholder="填写 11 位手机号" maxLength={11} pattern="1[3-9][0-9]{9}" defaultValue={initial} required/></div></label>{error&&<Notice>{error}</Notice>}<Button type="submit" busy={busy}>继续<ArrowRight size={19}/></Button></form>
    <p className="form-footnote">第一次使用，再填写姓名和宿舍；以后填写同一手机号即可。</p></>;
}
