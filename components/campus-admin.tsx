'use client';
import { useState } from 'react';
import { Plus, RefreshCw } from 'lucide-react';
import {api,RequestError,useLive} from '@/lib/client';
import { remainingLicenseDays } from '@/lib/courier-license';
import { LicenseBadge, useLicenseClock } from './courier-license';
import type {Courier,Profile,School} from '@/lib/types';
import {Button,Empty,Loading,Notice,Pagination} from './ui';

type Props={tab:'schools'|'couriers'|'customers'; unauthorized:()=>void};
export default function CampusAdmin({tab,unauthorized}:Props){
  const schools=useLive<{schools:School[]}>('/api/admin/schools',true,{refreshOnFocus:false});
  const couriers=useLive<{couriers:Courier[]}>('/api/admin/couriers',tab==='couriers',{staleTimeMs:15000});
  const now=useLicenseClock();
  const [page,setPage]=useState(0);
  const users=useLive<{customers:{id:string;phone:string;profile:Partial<Profile>|null}[];total:number}>(`/api/admin/customers?page=${page}`,tab==='customers',{refreshOnFocus:false});
  const [error,setError]=useState(''),[message,setMessage]=useState(''),[busy,setBusy]=useState(false);
  const items=schools.data?.schools??[];
  const labels=new Map(items.map(s=>[s.id,s.name]));
  const current=tab==='schools'?schools:tab==='couriers'?couriers:users;
  async function change(path:string,method:string,value:object|null,onSuccess:()=>void,success:string){
    setBusy(true);setError('');setMessage('');
    try{await api(path,{method,...(value?{body:JSON.stringify(value)}:{})});onSuccess();setMessage(success);}
    catch(e){if(e instanceof RequestError&&e.status===401)unauthorized();else setError((e as Error).message);}
    finally{setBusy(false);}
  }
  function addSchool(e:React.FormEvent<HTMLFormElement>){
    e.preventDefault();const form=e.currentTarget;
    void change('/api/admin/schools','POST',Object.fromEntries(new FormData(form)),()=>{form.reset();schools.refresh();},'学校已添加。');
  }
  function addCourier(e:React.FormEvent<HTMLFormElement>){
    e.preventDefault();const form=e.currentTarget, data=new FormData(form);
    void change('/api/admin/couriers','POST',{...Object.fromEntries(data),enabled:data.has('enabled')},()=>{form.reset();couriers.refresh();},'配送员账号已创建，许可为 30 天。');
  }
  return <div className="campus-admin">
    <div className="scope-toolbar"><span>{tab==='schools'?'学校或校区只有启用后才会出现在注册选项里。':tab==='couriers'?'新账号默认有 30 天许可。每个月按 30 天计算，北京时间凌晨 4 点换日。':'总管理台可以查看全部学校的用户资料。'}</span>
      <Button className="secondary compact" onClick={()=>{current.refresh();if(tab!=='schools')schools.refresh();}} disabled={current.loading}><RefreshCw size={15}/>刷新</Button></div>
    {error&&<Notice>{error}</Notice>}{message&&<Notice kind="success">{message}</Notice>}
    {(current.error||schools.error)&&<Notice>{(current.error||schools.error)?.message}</Notice>}
    {!current.data&&!current.error&&<Loading/>}
    {tab==='schools'&&<>
      <form className="card settings-card scope-form" onSubmit={addSchool}><h2>新增学校或校区</h2><label>学校名称<input name="name" required maxLength={60} placeholder="例如：某某大学（东校区）"/></label><Button busy={busy} type="submit"><Plus size={17}/>添加学校</Button></form>
      <div className="scope-grid">{items.map(s=><section className="card settings-card scope-entry" key={s.id}><div><h3>{s.name}</h3><p>{s.active?'已开放注册和下单':'已停用 · 历史订单保留'}</p></div><Button className="secondary compact" disabled={busy} onClick={()=>void change(`/api/admin/schools/${s.id}`,'PATCH',{active:!s.active},schools.refresh,s.active?'已从用户选项移除，历史数据保留。':'学校已恢复。')}>{s.active?'停用学校':'恢复学校'}</Button></section>)}</div>
    </>}
    {tab==='couriers'&&<>
      <form className="card settings-card scope-form" onSubmit={addCourier}><h2>新增配送员</h2>
        <div className="scope-form-grid"><label>配送员姓名<input name="name" required maxLength={24}/></label><label>登录账号<input name="username" required minLength={3} maxLength={40} autoCapitalize="none" spellCheck={false}/></label>
        <label>学校或校区<select name="school_id" required defaultValue=""><option value="">请选择</option>{items.filter(s=>s.active).map(s=><option key={s.id} value={s.id}>{s.name}</option>)}</select></label>
        <label>负责楼栋<input name="building" placeholder="例如：2号楼" required maxLength={24}/></label>
        <label>初始密码<input name="password" type="password" autoComplete="new-password" minLength={7} maxLength={128} required/></label></div>
        <p>把账号和初始密码交给配送员，请他登录后在「修改密码」换成自己的密码。</p>
        <label className="scope-check"><input name="enabled" type="checkbox"/>买断已确认，开通配送资格</label>
        <Button busy={busy} type="submit" disabled={!items.some(s=>s.active)}><Plus size={17}/>创建配送员账号</Button>
      </form>
      <div className="scope-grid">{couriers.data?.couriers.map(c=>{const days=remainingLicenseDays(c.license_expires_at,now);return <section className="card settings-card scope-entry" key={c.id}>
        <div><h3>{c.name} <small>@{c.username}</small></h3><p>{labels.get(c.school_id)||'学校'} · {c.building}</p><p>{!c.enabled?'未开通／已停用':!days?'许可到期 · 停止接新单':c.online?'接单中':'已开通 · 未接新单'} · {c.has_payment_code?'已配置收款码':'未配置收款码'}</p><LicenseBadge expiresAt={c.license_expires_at} days={days}/></div>
        <div className="scope-actions"><Button className="secondary compact" disabled={busy} onClick={()=>void change(`/api/admin/couriers/${c.id}`,'PATCH',{enabled:!c.enabled},couriers.refresh,c.enabled?'账号已停用。':'配送资格已开通。')}>{c.enabled?'停用账号':'开通资格'}</Button>
        <details><summary>续期</summary><form onSubmit={e=>{
          e.preventDefault();const form=e.currentTarget, months=Number(new FormData(form).get('months'));
          void change(`/api/admin/couriers/${c.id}/renew`,'POST',{months},()=>{form.reset();couriers.refresh();},`已续期 ${months*30} 天。`);
        }}><label>续期月数<select name="months" defaultValue="1" aria-label={`${c.name}续期月数`}>{[1,2,3,6,12].map(n=><option key={n} value={n}>{n} 个月（{n*30} 天）</option>)}</select></label>
        <Button type="submit" className="secondary compact" disabled={busy}>确认续期</Button></form></details>
        <details><summary>重置密码</summary><form onSubmit={e=>{e.preventDefault();const form=e.currentTarget;void change(`/api/admin/couriers/${c.id}`,'PATCH',Object.fromEntries(new FormData(form)),()=>form.reset(),'密码已重置，旧会话失效。');}}>
          <label>新密码<input type="password" name="password" minLength={7} maxLength={128} required autoComplete="new-password"/></label><Button type="submit" className="secondary compact" disabled={busy}>保存新密码</Button>
        </form></details></div>
      </section>;})}</div>
    </>}
    {tab==='customers'&&users.data&&<>
      <div className="scope-grid">{users.data.customers.map(u=><section className="card settings-card scope-entry" key={u.id}><div><h3>{u.profile?.name||'资料未填完'}</h3><p>{u.profile?.school_id?labels.get(u.profile.school_id)||'学校':'尚未选择学校'}{u.profile?.building?` · ${u.profile.building} ${u.profile.room||''}`:''}</p><p>{u.phone}</p></div></section>)}</div>
      {!users.data.customers.length&&<Empty title="暂无用户">用户资料填写后会显示在这里。</Empty>}<Pagination page={page} total={users.data.total} onChange={setPage}/>
    </>}
  </div>;
}
