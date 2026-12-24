'use client';
import { useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import { ArrowRight, Check, ChevronRight, ClipboardList, Home, Package, ShieldCheck, ShoppingBag, UserRound, Download, RefreshCw } from 'lucide-react';
import { api, syncTime, useLive } from '@/lib/client';
import { CloudProfile, money, Order, Profile, Schools, Service, ServiceArea, serviceNames, Settings } from '@/lib/types';
import { foodPrice, startingParcelPrice } from '@/lib/courier-pricing';
import { profileSchema } from '@/lib/validation';
import { migrateProfile } from '@/lib/delivery';
import {useSettings} from '@/lib/settings-client';
import ProfileForm from './profile-form';
import PhoneEntry from './phone-entry';
import OrderForm from './order-form';
import { Aside, Back, Brand, Button, Empty, Loading, Notice, OrderCard, Pagination, WeatherIcon } from './ui';
const profileKey='campus-profile-v2';

export default function CustomerApp(){
  const pathname=usePathname();const router=useRouter();
  const [loaded,setLoaded]=useState(false);const [profile,setProfile]=useState<Profile|null>(null);
  const [profileDraft,setProfileDraft]=useState<Partial<Profile>>({});
  const [session,setSession]=useState(false);const [sessionError,setSessionError]=useState('');
  const paying=pathname.startsWith('/pay/');
  const settings=useSettings({enabled:!paying,poll:!!profile&&(pathname==='/'||pathname.startsWith('/order/'))});
  useEffect(()=>{if(!paying)void settings.check();},[pathname,paying]);
  const localDraft=useRef<Partial<Profile>>({});
  const [phoneNeeded,setPhoneNeeded]=useState(true);
  const [cloudSaved,setCloudSaved]=useState(false);
  function cacheProfile(value:Profile){try{localStorage.setItem(profileKey,JSON.stringify(value));}catch{/* 云端资料仍可正常使用。 */}}
  function applyCloud(cloud:CloudProfile){
    const parsed=profileSchema.safeParse(cloud.profile);
    setPhoneNeeded(!cloud.phone);
    if(parsed.success){setProfile(parsed.data);cacheProfile(parsed.data);}
    else{
      setProfile(null);
      const local=localDraft.current.phone===cloud.phone?localDraft.current:{};
      setProfileDraft({...local,...cloud.draft,phone:cloud.phone||localDraft.current.phone});
    }
  }
  async function connect(){
    setSessionError('');
    try{
      await api('/api/session',{method:'POST'});
      applyCloud(await api<CloudProfile>('/api/profile'));setSession(true);
    }catch(e){setSession(false);setSessionError((e as Error).message);}
    finally{setLoaded(true);}
  }
  useEffect(()=>{
    try{const saved=localStorage.getItem(profileKey)||localStorage.getItem('campus-profile-v1');if(saved){localDraft.current=migrateProfile(JSON.parse(saved));setProfileDraft(localDraft.current);}}
    catch{/* 浏览器存储受限时仍从云端恢复。 */}
    void connect();
  },[]);
  async function saveProfile(value:Profile){
    const cloud=await api<CloudProfile>('/api/profile',{method:'POST',body:JSON.stringify(value)});
    applyCloud(cloud);localDraft.current=value;setCloudSaved(true);router.push('/');
  }
  function entered(cloud:CloudProfile){applyCloud(cloud);setSession(true);setSessionError('');if(cloud.profile)router.replace('/');}
  function switchPhone(){setPhoneNeeded(true);setProfile(null);router.replace('/');}
  const editing=pathname==='/profile';
  const ordering=pathname.startsWith('/order/');
  const areaReady=session&&!!profile&&(pathname==='/'||ordering);
  const areas=useLive<ServiceArea>(`/api/service-area?profile=${encodeURIComponent(`${profile?.school_id??''}:${profile?.building??''}`)}`,areaReady&&!!profile?.school_id,{refreshOnFocus:false});
  const schoolList=useLive<Schools>('/api/schools',areaReady&&!profile?.school_id,{refreshOnFocus:false});
  const schoolNeeded=!profile?.school_id&&schoolList.data?.required===true;
  const deliveryAvailable=profile?.school_id?areas.data?.available===true:!!settings.data?.payment_path&&!schoolNeeded&&!!schoolList.data;
  function refreshDelivery(){void settings.refresh();if(profile?.school_id)areas.refresh();else if(profile)schoolList.refresh();}
  const onboarding=loaded&&!profile;
  const full=pathname.startsWith('/order/')||paying;
  return <div className="customer-stage"><Aside/><main className={`customer-shell ${full?'flow-shell':''} ${onboarding?'onboarding-shell':''}`}><header className="site-header"><Brand name={paying?undefined:settings.data?.site_name}/>{!paying&&<div className="site-status-actions">{settings.data&&<span className={`business ${settings.data.is_open?'':'closed'}`}><i/>{settings.data.is_open?'营业中':'暂停营业'}</span>}<button type="button" className="settings-refresh" aria-label="刷新营业与价格" onClick={refreshDelivery} disabled={settings.loading}><RefreshCw size={16}/></button></div>}</header>
    <div className="customer-content">{!paying&&settings.data?.is_test_mode&&<div className="test-mode-note">体验模式 · 当前下单不会计入正式收入</div>}
      {!loaded?<Loading/>:phoneNeeded?<>{sessionError&&<Notice>{sessionError}<button className="text-button" onClick={()=>void connect()}>重试连接</button></Notice>}<PhoneEntry initial={profileDraft.phone} onEntered={entered}/></>:onboarding||editing?<ProfileForm key={profile?.phone||profileDraft.phone} initial={profile||profileDraft} onSave={saveProfile} first={onboarding} ready={session} sessionError={sessionError} retry={connect} onSwitchPhone={switchPhone}/>:
      <>{cloudSaved&&pathname==='/'&&<Notice kind="success">资料已保存，下次填写同一手机号即可恢复。</Notice>}{sessionError&&<Notice>{sessionError}<button className="text-button" onClick={()=>void connect()}>重试连接</button></Notice>}
      {!paying&&settings.error&&<Notice>{settings.error.message}{settings.data?' 页面显示的是上次同步数据。':''}<button className="text-button" onClick={settings.refresh}>重试</button></Notice>}
      {pathname==='/orders'?<MyOrders ready={session}/>:paying?<Payment key={pathname} id={pathname.split('/')[2]} ready={session}/>:ordering?<OrderForm key={pathname.split('/')[2]} profile={profile!} settings={settings.data} service={pathname.split('/')[2]} ready={session} deliveryAvailable={deliveryAvailable} area={areas.data} schoolNeeded={schoolNeeded} refresh={refreshDelivery}/>:settings.data?<HomePage settings={settings.data} profile={profile!} deliveryAvailable={deliveryAvailable} area={areas.data} schoolNeeded={schoolNeeded} refreshingArea={!!profile?.school_id&&areas.loading}/>:!settings.error&&<Loading/>}</>}
    </div>
    {!onboarding&&loaded&&!full&&<nav className="bottom-nav" aria-label="主要导航"><Link href="/" className={pathname==='/'?'active':''}><Home size={21}/><span>首页</span></Link><Link href="/orders" className={pathname==='/orders'?'active':''}><ClipboardList size={21}/><span>我的订单</span></Link><Link href="/profile" className={editing?'active':''}><UserRound size={21}/><span>个人资料</span></Link></nav>}
    {onboarding&&<div className="onboarding-footer"><ShieldCheck size={14}/> 仅用于本次代取联系，无需注册账号</div>}
  </main></div>;
}

function HomePage({settings:s,profile,deliveryAvailable,area,schoolNeeded,refreshingArea}:{settings:Settings;profile:Profile;deliveryAvailable:boolean;area:ServiceArea|null;schoolNeeded:boolean;refreshingArea:boolean}){
  const available=s.is_open&&deliveryAvailable;
  const rates=area?.rates??undefined;
  const food=foodPrice(s,rates), parcel=startingParcelPrice(s.weather,rates);
  const showPrices=!profile.school_id||!!rates;
  return <><section className="home-greeting"><div className="eyebrow">让便利，住进校园</div><h1>你好，{profile.name}<span className="greeting-dot"> ☺</span></h1><p>{area?.school_name?`${area.school_name} · ${profile.building}`:'今天也有小事，可以交给我。'}</p></section><section className={`weather-card ${s.weather}`}><div className="weather-copy"><span className="weather-label"><WeatherIcon rain={s.weather==='rainy'} size={17}/>{s.weather==='sunny'?'今天是晴天':'今天下雨啦'}</span><h2>{s.weather==='sunny'?<>好天气，<br/>少跑一趟。</>:<>下雨天，<br/>我帮你跑。</>}</h2><div className="weather-price"><span>¥</span><strong>{showPrices?money(food):'—'}</strong><span>/ 单</span></div><p>外卖代取价 · 快递另享多件优惠</p></div><div className="weather-illustration" aria-hidden="true"><div className="weather-halo"/><WeatherIcon rain={s.weather==='rainy'} size={100}/><span className="weather-spark one"/><span className="weather-spark two"/></div></section>
    {!s.is_open?<Notice kind="info">暂时休息一下，恢复营业后就可以下单啦。</Notice>:schoolNeeded?<Notice kind="info">请先<Link href="/profile">在个人资料选择学校</Link>，历史订单仍可查看。</Notice>:!deliveryAvailable?<Notice kind="info">{refreshingArea?'正在确认配送范围…':profile.school_id?'你所在的学校和楼栋目前没有可接单的配送员。':'收款方式准备中，暂时不能下单。'}</Notice>:null}
    <section className="services"><div className="section-title"><h2>需要帮你带什么？</h2><span>送到宿舍</span></div><div className="service-grid">{(['food','parcel'] as Service[]).map(service=><Link prefetch={false} href={available?`/order/${service}`:'#'} aria-disabled={!available} onClick={e=>{if(!available)e.preventDefault();}} className={`service-card ${service} ${!available?'disabled':''}`} key={service}><span className={`service-icon ${service}`}>{service==='food'?<ShoppingBag size={28} strokeWidth={1.6}/>:<Package size={28} strokeWidth={1.6}/>}</span><h3>{serviceNames[service]}</h3><p>{service==='food'?'热乎美味，帮你送到':'多件一起取，更划算'}</p><div><strong>{showPrices?`¥ ${money(service==='food'?food:parcel)}`:'—'}<small>{service==='food'?' / 单':' 起'}</small></strong><span className="service-arrow"><ArrowRight size={17}/></span></div></Link>)}</div></section>
    <Link href="/orders" className="home-orders"><span className="soft-icon"><ClipboardList size={21}/></span><span><strong>我的订单</strong><small>看看你的代取订单</small></span><ChevronRight size={19}/></Link><div className="home-note"><ShieldCheck size={15}/> 小小一单，也会认真送达。</div></>;
}

function Payment({id,ready}:{id:string;ready:boolean}){
  const router=useRouter();const paidLock=useRef(false);
  const order=useLive<Order>(`/api/orders/${id}`,ready,{refreshOnFocus:false});
  const [busy,setBusy]=useState(false);const [error,setError]=useState('');
  const [imageVersion,setImageVersion]=useState(0);
  const [loadedSource,setLoadedSource]=useState('');const [failedSource,setFailedSource]=useState('');
  const [confirming,setConfirming]=useState(false);
  const image=useRef<HTMLImageElement>(null);const confirmation=useRef<HTMLButtonElement>(null);const paidButton=useRef<HTMLDivElement>(null);
  const o=order.data;
  // 付款页的图片独立于营业设置，地址仅在用户主动重试时变化。
  const source=`/api/payment-code?retry=${imageVersion}${o?.school_id?`&order=${encodeURIComponent(id)}`:''}`;
  const imageFailed=failedSource===source;
  const imageReady=loadedSource===source&&!imageFailed;
  useEffect(()=>{
    setConfirming(false);
    if(o?.status!=='pending_payment')return;
    if(image.current?.complete&&image.current.naturalWidth>0){setLoadedSource(source);return;}
    const timer=setTimeout(()=>{
      if(image.current?.complete&&image.current.naturalWidth>0)setLoadedSource(source);
      else setFailedSource(source);
    },20000);
    return()=>clearTimeout(timer);
  },[source,id,o?.status]);
  useEffect(()=>{
    if(!confirming)return;
    const previous=document.activeElement as HTMLElement|null;
    confirmation.current?.focus();
    const key=(e:KeyboardEvent)=>{
      if(e.key==='Escape'&&!paidLock.current)setConfirming(false);
      if(e.key==='Tab'){
        const controls=paidButton.current?.querySelectorAll<HTMLButtonElement>('button:not(:disabled)');
        if(!controls?.length)return;
        const first=controls[0],last=controls[controls.length-1];
        if(e.shiftKey&&document.activeElement===first){e.preventDefault();last.focus();}
        else if(!e.shiftKey&&document.activeElement===last){e.preventDefault();first.focus();}
      }
    };
    document.addEventListener('keydown',key);
    return()=>{document.removeEventListener('keydown',key);previous?.focus();};
  },[confirming]);
  async function paid(){
    if(paidLock.current||!imageReady||o?.status!=='pending_payment')return;
    paidLock.current=true;setBusy(true);setError('');
    try{
      await api<Order>(`/api/orders/${id}/paid`,{method:'POST'});
      try{sessionStorage.setItem('campus-payment-submitted','1');}catch{/* 受限存储不影响跳转。 */}
      router.replace('/orders');
    }catch(e){setError((e as Error).message);paidLock.current=false;setBusy(false);setConfirming(false);}
  }
  return <>
    <Back title="订单付款" href="/orders"/>
    {order.error&&<Notice>{order.error.message}<button className="text-button" onClick={order.refresh}>重试读取订单</button></Notice>}{!o&&!order.error&&<Loading/>}
    {o&&<>
      {o.is_test&&<div className="test-mode-note">体验模式 · 请勿实际付款</div>}
      <div className="payment-heading"><span className="eyebrow">{serviceNames[o.service]}</span><h2><small>¥</small>{money(o.amount)}</h2><p>{o.status==='pending_payment'?'微信扫码付款，轻松完成这一单':o.status==='pending_verification'?(o.payment_confirmed_at?'已核实到账，代取安排中':'已提交付款声明，等待核实'):o.status==='completed'?'这一单，已安心送达':'订单已取消，请勿继续付款'}</p></div>
      {o.status==='pending_payment'?<>
        <div className="payment-card"><div className="payment-card-label"><ShieldCheck size={18}/> {o.courier_name?`${o.courier_name} · 微信收款码`:'微信收款码'}</div>
            <div className="payment-code-frame" aria-busy={!imageReady&&!imageFailed}>
              {!imageReady&&!imageFailed&&<div className="payment-code-loading" role="status"><RefreshCw size={24} className="spin"/><span>正在加载收款码…</span></div>}
              <img ref={image} width={828} height={1124} className={`payment-image ${imageFailed?'hidden':''}`} style={!imageReady?{visibility:'hidden'}:undefined} src={source} alt="微信个人收款码，请在微信付款前核对收款人" onLoad={e=>{if(e.currentTarget.naturalWidth>0){setLoadedSource(source);setFailedSource(value=>value===source?'':value);}}} onError={()=>setFailedSource(source)}/>
              {imageFailed&&<Notice>收款码加载失败，请重新加载后再付款。<button className="text-button" onClick={()=>setImageVersion(x=>x+1)}>重新加载收款码</button></Notice>}
            </div>
            {imageReady&&<>
              <p>在微信里长按二维码，选择「识别图中二维码」。</p>
              <details className="payment-save">
                <summary>保存收款码</summary>
                <p>长按原图可选择「保存图片」。如果没有保存选项，可截图保留完整二维码，再到微信「扫一扫」打开相册选择图片。</p>
                <div className="payment-save-links">
                  <a className="download-link" href={source}>打开原图</a>
                  <a className="download-link" href={`${source}&download=1`} download><Download size={16}/>下载图片</a>
                </div>
              </details>
            </>}
        </div>
        <Notice kind="info">请手动输入 ¥{money(o.amount)}，核对收款人后付款。{o.courier_name?'付款后由收款配送员核实。':'付款完成后，点击下方按钮。'}</Notice>
        {error&&<Notice>{error}</Notice>}
        <Button busy={busy} onClick={()=>setConfirming(true)} disabled={!imageReady}><Check size={18}/>我已付款</Button>
        {confirming&&<div className="payment-confirm-overlay"><div className="payment-confirm-dialog" role="dialog" aria-modal="true" aria-labelledby="payment-confirm-title" aria-describedby="payment-confirm-description" ref={paidButton}>
          <span className="payment-confirm-icon"><ShieldCheck size={27}/></span><h2 id="payment-confirm-title">已在微信完成付款？</h2>
          <p id="payment-confirm-description">请确认已向收款码支付 <strong>¥{money(o.amount)}</strong>。还未付款，请返回收款码完成支付。</p>
          <Button busy={busy} onClick={()=>void paid()} disabled={!imageReady}><span ref={node=>{confirmation.current=node?.closest('button')??null;}}>确认已付款</span></Button>
          <Button className="secondary" disabled={busy} onClick={()=>setConfirming(false)}>还未付款，返回收款码</Button>
        </div></div>}
      </>:<>
        <div className={`payment-result ${o.status==='cancelled'?'cancelled':''}`}><span><Check size={35}/></span><h3>{o.status==='pending_verification'?(o.payment_confirmed_at?'付款已核实':'已提交，等待核实'):o.status==='completed'?'订单已完成':'订单已取消'}</h3><p>{o.status==='cancelled'?'如果已经付款，请联系管理员处理退款。':o.status==='pending_verification'?'不需要重复付款，可在我的订单中查看状态。':'感谢你的信任，下次有需要再找我。'}</p></div><Link className="button" href="/orders">查看我的订单<ArrowRight size={18}/></Link>
      </>}
    </>}
  </>;
}

function MyOrders({ready}:{ready:boolean}){
  const [submitted,setSubmitted]=useState(false);
  useEffect(()=>{try{if(sessionStorage.getItem('campus-payment-submitted')){setSubmitted(true);sessionStorage.removeItem('campus-payment-submitted');}}catch{}},[]);
  const [page,setPage]=useState(0);const list=useLive<{orders:Order[];total:number}>(`/api/orders?page=${page}`,ready);
  return <><div className="page-intro order-list-intro"><div className="eyebrow">每一份托付，都在这里</div><h1>我的订单</h1><p>查看付款与完成状态，切回页面或点击刷新更新。</p><button type="button" className="text-button sync-label" onClick={list.refresh} disabled={list.loading}><RefreshCw size={12}/>刷新我的订单 · {syncTime(list.updatedAt)}</button></div>{submitted&&<Notice kind="success">付款信息已提交，等待核实。</Notice>}{list.error&&<Notice>{list.error.message}</Notice>}{!list.data&&!list.error&&<Loading/>}{list.data&&<>{list.data.orders.length===0?<Empty title="还没有代取订单">有快递、外卖要取时，随时来找我。<Link href="/" className="button">去下第一单<ArrowRight size={17}/></Link></Empty>:<div className="order-list">{list.data.orders.map(o=><OrderCard key={o.id} order={o}>{o.status==='pending_payment'&&<Link className="button secondary compact" prefetch={false} href={`/pay/${o.id}`}>去付款<ArrowRight size={15}/></Link>}{o.status==='pending_verification'&&<Link prefetch={false} href={`/pay/${o.id}`} className="order-detail-link">{o.payment_confirmed_at?'付款已核实':'等待人工核实'}<ChevronRight size={15}/></Link>}{o.status==='cancelled'&&<p className="form-footnote">如已付款，请联系管理员处理退款。</p>}</OrderCard>)}</div>}<Pagination page={page} total={list.data.total} onChange={setPage}/><p className="form-footnote">显示当前手机号的全部订单，换浏览器也可找回。</p></>}</>;
}
