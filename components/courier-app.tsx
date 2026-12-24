'use client';
import { useEffect,useRef,useState } from 'react';
import { ArrowRight,Check,LockKeyhole,LogOut,RefreshCw,Upload } from 'lucide-react';
import { api,RequestError,useLive } from '@/lib/client';
import { dateTime,money,serviceNames,statusNames } from '@/lib/types';
import type { CourierSession,Order } from '@/lib/types';
import { remainingLicenseDays } from '@/lib/courier-license';
import { LicenseBadge,useLicenseClock } from './courier-license';
import CourierPassword from './courier-password';
import CourierPricing from './courier-pricing';
import { Brand,Button,Empty,Loading,Notice,OrderCard,Pagination } from './ui';

const sessionPath='/api/courier/session';
export default function CourierApp(){
  const session=useLive<CourierSession>(sessionPath,true,{staleTimeMs:15000});
  const [passwordChanged,setPasswordChanged]=useState(false);
  if(session.error?.status===401)return <CourierLogin passwordChanged={passwordChanged} onLogin={()=>{setPasswordChanged(false);session.refresh();}}/>;
  if(session.error)return <main className="admin-main"><Notice>{session.error.message}</Notice><Button onClick={session.refresh}>重试连接</Button></main>;
  if(!session.data)return <div className="admin-loading"><Loading/></div>;
  return <CourierDashboard courier={session.data} reload={session.refresh} onPasswordChanged={()=>{setPasswordChanged(true);session.refresh();}}/>;
}

function CourierLogin({onLogin,passwordChanged}:{onLogin:()=>void;passwordChanged:boolean}){
  const [error,setError]=useState(''),[busy,setBusy]=useState(false);
  async function login(e:React.FormEvent<HTMLFormElement>){
    e.preventDefault();const data=new FormData(e.currentTarget);setBusy(true);setError('');
    try{await api('/api/courier/login',{method:'POST',body:JSON.stringify(Object.fromEntries(data))});onLogin();}
    catch(e){setError((e as Error).message);}finally{setBusy(false);}
  }
  return <div className="customer-stage"><main className="customer-shell login-shell"><header className="site-header"><Brand href="/courier"/><span className="admin-tag">配送员端</span></header>
    <div className="admin-login"><span className="welcome-icon"><LockKeyhole size={31}/></span><div className="eyebrow">你的配送工作台</div><h1>配送员登录</h1><p>请使用总管理台为你开通的账号。</p>
    {passwordChanged&&<Notice kind="success">密码已修改，请用新密码重新登录。</Notice>}<form onSubmit={login}><label>登录账号<input name="username" autoComplete="username" autoCapitalize="none" spellCheck={false} maxLength={40} required/></label><label>密码<input name="password" type="password" autoComplete="current-password" required maxLength={128}/></label>
    {error&&<Notice>{error}</Notice>}<Button type="submit" busy={busy}>登录配送工作台<ArrowRight size={18}/></Button></form></div>
  </main></div>;
}

function CourierDashboard({courier:c,reload,onPasswordChanged}:{courier:CourierSession;reload:()=>void;onPasswordChanged:()=>void}){
  const days=remainingLicenseDays(c.license_expires_at,useLicenseClock());
  const [tab,setTab]=useState<'orders'|'payment'|'pricing'|'password'>('orders');
  const [view,setView]=useState<'active'|'history'>('active'),[page,setPage]=useState(0);
  const [busy,setBusy]=useState(''),[error,setError]=useState(''),[message,setMessage]=useState(''),[version,setVersion]=useState(0);
  const [confirm,setConfirm]=useState<Order|null>(null);
  const [file,setFile]=useState<File|null>(null),[preview,setPreview]=useState('');
  const input=useRef<HTMLInputElement>(null);
  const orders=useLive<{orders:Order[];total:number}>(`/api/courier/orders?tab=${view}&page=${page}`,tab==='orders',{staleTimeMs:1000});
  const income=useLive<{amount:number;count:number;is_test_mode:boolean}>('/api/courier/income',tab==='orders',{refreshOnFocus:false});
  useEffect(()=>{if(!file){setPreview('');return;}const url=URL.createObjectURL(file);setPreview(url);return()=>URL.revokeObjectURL(url);},[file]);
  useEffect(()=>{if(orders.error?.status===401||income.error?.status===401)reload();},[orders.error,income.error,reload]);
  async function change(key:string,url:string,method:string,data:object|FormData|null,done:()=>void,text:string){
    if(busy)return;setBusy(key);setError('');setMessage('');
    try{await api(url,{method,...(data?{body:data instanceof FormData?data:JSON.stringify(data)}:{})});done();setMessage(text);}
    catch(e){if(e instanceof RequestError&&e.status===401)reload();else setError((e as Error).message);}
    finally{setBusy('');}
  }
  function orderAction(order:Order,action:'confirm_payment'|'accept'|'complete'){
    setConfirm(null);
    void change(order.id,`/api/courier/orders/${order.id}`,'PATCH',{action},()=>{
      orders.refresh();if(action==='confirm_payment')income.refresh();
    },action==='confirm_payment'?'已确认到账，可接单。':action==='accept'?'接单成功，取件信息已显示。':'订单已完成。');
  }
  return <div className="admin-stage"><header className="admin-header"><Brand href="/courier"/><div className="admin-header-actions"><span className="admin-tag">配送员端</span><button onClick={()=>void change('logout','/api/courier/logout','POST',null,reload,'')}><LogOut size={16}/>退出</button></div></header>
    <main className="admin-main courier-main">
      <div className="admin-heading"><div><div className="eyebrow">{c.school_name} · {c.building}</div><h1>{c.name} 的工作台</h1></div><div className="admin-tabs"><button type="button" className={tab==='orders'?'active':''} onClick={()=>{setTab('orders');setMessage('');setError('');}}>我的订单</button><button type="button" className={tab==='payment'?'active':''} onClick={()=>{setTab('payment');setMessage('');setError('');}}>我的收款码</button><button type="button" className={tab==='pricing'?'active':''} onClick={()=>{setTab('pricing');setMessage('');setError('');}}>配送价格</button><button type="button" className={tab==='password'?'active':''} onClick={()=>{setTab('password');setMessage('');setError('');}}>修改密码</button></div></div>
      <section className="card courier-status"><div><strong>{!days?'许可已到期':c.online&&c.school_active?'接单中':'未接新单'}</strong><p>{!days?'请联系总管理员续期。已经收到的订单仍可核实和配送。':!c.school_active?'学校已暂停新订单，已有订单仍可继续处理。':!c.has_payment_code?'上传自己的收款码后可以上线。':c.online?'本校本楼的新订单会使用你的收款码。':'上线后接收本校本楼的新订单。已有订单仍可处理。'}</p><LicenseBadge expiresAt={c.license_expires_at} days={days}/></div>
        <Button className="secondary compact" disabled={!!busy||!days||(!c.online&&(!c.school_active||!c.has_payment_code))} onClick={()=>void change('online','/api/courier/online','PATCH',{online:!c.online},reload,c.online?'已停止接收新订单。':'已上线。')}>{days>0&&c.online?'暂停接单':'上线接单'}</Button></section>
      {error&&<Notice>{error}</Notice>}{message&&<Notice kind="success">{message}</Notice>}
      {tab==='password'?<CourierPassword onChanged={onPasswordChanged} onUnauthorized={reload}/>:tab==='pricing'?<CourierPricing onUnauthorized={reload}/>:tab==='payment'?<section className="card settings-card courier-payment"><h2>我的微信收款码</h2><p>订单费用由你直接收取并核实，平台不抽成。更换图片只影响新订单。</p>
        {(preview||c.has_payment_code)&&<div className="qr-preview"><img alt="我的收款码预览" src={preview||`/api/courier/payment-code?v=${version}`}/></div>}
        <label>选择收款码图片<input ref={input} type="file" accept="image/jpeg,image/png,image/webp" onChange={e=>setFile(e.target.files?.[0]??null)}/></label>
        <Button busy={busy==='upload'} disabled={!file||!!busy} onClick={()=>{if(!file)return;const form=new FormData();form.set('file',file);void change('upload','/api/courier/payment-code','POST',form,()=>{setFile(null);if(input.current)input.current.value='';setVersion(x=>x+1);reload();},'你的收款码已保存。');}}><Upload size={16}/>保存收款码</Button>
      </section>:<>
        <section className="card courier-income"><div><span>{income.data?.is_test_mode?'验收用测试流水':'已核实收款'}</span><strong>{income.data?`¥ ${money(income.data.amount)}`:'—'}</strong><p>{income.data?`${income.data.count} 笔 · 全额归你，平台不抽成`:'全额归配送员'}</p></div>
          <Button className="secondary compact" onClick={income.refresh} disabled={income.loading}><RefreshCw size={15}/>刷新收入</Button></section>
        {income.error&&<Notice>{income.error.message}</Notice>}
        <div className="scope-toolbar"><div className="filter-tabs"><button className={view==='active'?'active':''} onClick={()=>{setView('active');setPage(0);}}>待处理</button><button className={view==='history'?'active':''} onClick={()=>{setView('history');setPage(0);}}>历史订单</button></div>
          <Button className="secondary compact" disabled={orders.loading} onClick={orders.refresh}><RefreshCw size={15}/>刷新订单</Button></div>
        {orders.error&&<Notice>{orders.error.message}</Notice>}{!orders.data&&!orders.error&&<Loading/>}
        {orders.data&&!orders.data.orders.length&&<Empty title={view==='active'?'暂无待处理订单':'暂无历史订单'}>{view==='active'?'用户提交付款声明后会出现在这里。请核对实际到账再接单。':'已处理订单会留在这里。'}</Empty>}
        {orders.data&&<><div className="admin-order-grid courier-orders">{orders.data.orders.map(o=>
          view==='active'&&o.delivery_accepted_at?<OrderCard key={o.id} order={o} admin><Button className="compact" disabled={!!busy} onClick={()=>orderAction(o,'complete')}><Check size={16}/>完成订单</Button></OrderCard>:
          <section className="card settings-card courier-order" key={o.id}><div className="scope-toolbar"><h3>{serviceNames[o.service]} · ¥{money(o.amount)}</h3><span>{dateTime(o.created_at)}</span></div><p>订单尾号 {o.id.slice(-6).toUpperCase()} · {view==='history'?statusNames[o.status]:o.payment_confirmed_at?'已核实到账，待接单':'用户已声明付款，请核实'}</p>
          {view==='active'&&(o.payment_confirmed_at?<Button className="compact" disabled={!!busy} onClick={()=>orderAction(o,'accept')}>确认接单</Button>:<Button className="compact" disabled={!!busy} onClick={()=>setConfirm(o)}>核对并确认到账</Button>)}</section>)}</div><Pagination page={page} total={orders.data.total} onChange={setPage}/></>}
      </>}
      {confirm&&<div className="confirmation-backdrop"><section className="confirmation-dialog" role="dialog" aria-modal="true" aria-labelledby="courier-confirm"><h2 id="courier-confirm">确认自己已收到付款？</h2><p>请核对自己的微信账单，确认收到 ¥{money(confirm.amount)} 后再继续。用户点击「我已付款」不会自动核实。</p><div><Button className="secondary" onClick={()=>setConfirm(null)}>返回</Button><Button onClick={()=>orderAction(confirm,'confirm_payment')}>确认到账</Button></div></section></div>}
    </main>
  </div>;
}
