'use client';
import {useState} from 'react';
import {api,RequestError} from '@/lib/client';
import {passwordSchema} from '@/lib/validation';
import {Button,Notice} from './ui';

export default function CourierPassword({onChanged,onUnauthorized}:{onChanged:()=>void;onUnauthorized:()=>void}){
  const [busy,setBusy]=useState(false);
  const [error,setError]=useState('');
  async function save(e:React.FormEvent<HTMLFormElement>){
    e.preventDefault();
    if(busy)return;
    setError('');
    const form=e.currentTarget;
    const fields=new FormData(form);
    const current=String(fields.get('current_password')??'');
    const next=passwordSchema.safeParse(fields.get('new_password'));
    if(!next.success){setError(next.error.issues[0].message);return;}
    if(next.data!==fields.get('confirm_password')){setError('两次输入的新密码不一致。');return;}
    if(next.data===current){setError('新密码不能和当前密码相同。');return;}
    setBusy(true);
    try{
      await api('/api/courier/password',{method:'POST',body:JSON.stringify({current_password:current,new_password:next.data})});
      form.reset();onChanged();
    }catch(e){if(e instanceof RequestError&&e.status===401)onUnauthorized();else setError((e as Error).message);}
    finally{setBusy(false);}
  }
  return <form className="card settings-card courier-payment" onSubmit={save}>
    <h2>修改登录密码</h2>
    <p>第一次登录可以在这里替换初始密码。修改后，所有设备需要用新密码重新登录。</p>
    <label>当前密码<input type="password" name="current_password" autoComplete="current-password" required maxLength={128}/></label>
    <label>新密码<input type="password" name="new_password" autoComplete="new-password" placeholder="至少 7 位" required minLength={7} maxLength={128}/></label>
    <label>确认新密码<input type="password" name="confirm_password" autoComplete="new-password" required minLength={7} maxLength={128}/></label>
    {error&&<Notice>{error}</Notice>}
    <Button type="submit" busy={busy}>保存新密码</Button>
  </form>;
}
