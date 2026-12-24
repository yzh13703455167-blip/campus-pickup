'use client';

import { useEffect, useRef, useState, type ReactNode } from 'react';
import { ArrowDownLeft, ArrowRight, Bell, Bike, Building2, Check, CheckCheck, ChevronRight, CircleHelp, Clock3, Coffee, DoorOpen, Eye, EyeOff, LayoutDashboard, LogOut, MapPin, Package, Phone, Plus, Power, RotateCcw, Search, Settings2, ShieldCheck, ShoppingBag, Smartphone, UserRound, Users, Wallet, X } from 'lucide-react';
import { campuses, DEMO_PASSWORD, evolve, isBusy, money, seed, type Action, type Campus, type Job, type PreviewState, type Rider } from './model';

const STORAGE = 'campus-delivery-design-v1';
type View = 'rider' | 'admin';
type Tab = 'work' | 'income' | 'profile' | 'orders' | 'users' | 'riders';
const stages = { unverified: '待核实到账', choice: '请选择配送方式', queued: '等待可用配送员', offered: '等待确认接单', delivering: '配送中', completed: '已完成' };

function Glyph({ children, tone = '' }: { children: ReactNode; tone?: string }) { return <span className={`dp-glyph ${tone}`}>{children}</span>; }
function Pill({ children, tone = '' }: { children: ReactNode; tone?: string }) { return <span className={`dp-pill ${tone}`}>{children}</span>; }
function Blank({ title, children }: { title: string; children: ReactNode }) { return <div className="dp-blank"><Glyph><Coffee size={26} /></Glyph><h3>{title}</h3><p>{children}</p></div>; }
function ActionButton({ children, secondary, ...props }: React.ButtonHTMLAttributes<HTMLButtonElement> & { secondary?: boolean }) { return <button {...props} className={`dp-button ${secondary ? 'secondary' : ''} ${props.className ?? ''}`}>{children}</button>; }
function Dialog({ title, children, close }: { title: string; children: ReactNode; close: () => void }) {
  const first = useRef<HTMLButtonElement>(null); const closeRef = useRef(close); closeRef.current = close;
  useEffect(() => { const previous = document.activeElement as HTMLElement | null; first.current?.focus(); const key = (e: KeyboardEvent) => { if (e.key === 'Escape') closeRef.current(); if (e.key === 'Tab') { const controls = first.current?.closest('section')?.querySelectorAll<HTMLElement>('button:not(:disabled),a[href],input,select,textarea'); if (controls?.length) { const start = controls[0], end = controls[controls.length - 1]; if (e.shiftKey && document.activeElement === start) { e.preventDefault(); end.focus(); } else if (!e.shiftKey && document.activeElement === end) { e.preventDefault(); start.focus(); } } } }; document.addEventListener('keydown', key); return () => { document.removeEventListener('keydown', key); previous?.focus(); }; }, []);
  return <div className="dp-overlay" onClick={close}><section className="dp-dialog" role="dialog" aria-modal="true" aria-label={title} onClick={e => e.stopPropagation()}><header><h2>{title}</h2><button ref={first} className="dp-icon" aria-label="关闭" onClick={close}><X size={20} /></button></header>{children}</section></div>;
}

export default function DeliveryPreview() {
  const [state, setState] = useState<PreviewState | null>(null);
  const [view, setView] = useState<View>('rider');
  const [tab, setTab] = useState<Tab>('work');
  const [riderId, setRiderId] = useState<string | null>(null);
  const [toast, setToast] = useState('');
  const [modal, setModal] = useState<'notifications' | 'rules' | 'reset' | null>(null);
  const [finish, setFinish] = useState<Job | null>(null);
  const [now, setNow] = useState(0);
  const [storageAvailable, setStorageAvailable] = useState(true);
  const [noticePermission, setNoticePermission] = useState('未检测');
  const [search, setSearch] = useState('');
  const [campus, setCampus] = useState('all');
  const [filter, setFilter] = useState('active');
  const [period, setPeriod] = useState('今日');
  const stateRef = useRef(state); stateRef.current = state;

  useEffect(() => {
    let initial = seed();
    try {
      const saved = localStorage.getItem(STORAGE);
      if (saved) { const parsed = JSON.parse(saved) as PreviewState; if (parsed.version === 1 && Array.isArray(parsed.riders) && Array.isArray(parsed.jobs) && Array.isArray(parsed.customers)) initial = parsed; }
      setRiderId(sessionStorage.getItem(`${STORAGE}-session`));
    } catch { setStorageAvailable(false); }
    setState(evolve(initial, { type: 'tick' })); setNow(Date.now());
    const sync = (e: StorageEvent) => { if (e.key !== STORAGE || !e.newValue) return; try { const next = JSON.parse(e.newValue); if (next.version === 1) setState(next); } catch { /* Ignore a corrupt local draft. */ } };
    addEventListener('storage', sync); return () => removeEventListener('storage', sync);
  }, []);
  useEffect(() => { if (!state) return; try { localStorage.setItem(STORAGE, JSON.stringify(state)); } catch { setStorageAvailable(false); } }, [state]);
  useEffect(() => { if (!toast) return; const timer = setTimeout(() => setToast(''), 3500); return () => clearTimeout(timer); }, [toast]);

  const hasOffer = !!state?.jobs.some(j => j.stage === 'offered');
  useEffect(() => {
    const tick = () => { if (document.visibilityState === 'hidden') return; const time = Date.now(); setNow(time); if (stateRef.current?.jobs.some(j => j.stage === 'offered' && (j.expiresAt ?? 0) <= time)) setState(s => s && evolve(s, { type: 'tick' }, time)); };
    // Local visual countdown only: zero API requests, no timer when there are no offers.
    const timer = hasOffer ? setInterval(tick, 1000) : undefined;
    document.addEventListener('visibilitychange', tick); addEventListener('focus', tick);
    return () => { clearInterval(timer); document.removeEventListener('visibilitychange', tick); removeEventListener('focus', tick); };
  }, [hasOffer]);

  function send(action: Action, message?: string) { setState(s => s && evolve(s, action)); setNow(Date.now()); if (message) setToast(message); }
  function switchView(next: View) { setView(next); setTab(next === 'admin' ? 'orders' : 'work'); setSearch(''); setCampus('all'); }
  function login(id: string | null) { setRiderId(id); setTab('work'); try { if (id) sessionStorage.setItem(`${STORAGE}-session`, id); else sessionStorage.removeItem(`${STORAGE}-session`); } catch { /* Session stays in memory. */ } }
  function notifySettings() { setNoticePermission(typeof Notification !== 'undefined' ? Notification.permission === 'granted' ? '已允许本机通知' : Notification.permission === 'denied' ? '系统已禁止通知' : '尚未授权' : '此打开方式不支持网页通知'); setModal('notifications'); }
  async function testNotification() {
    if (typeof Notification === 'undefined') { setToast('请使用支持通知的系统浏览器；iPhone 需先添加到主屏幕。'); return; }
    try {
      const permission = await Notification.requestPermission();
      setNoticePermission(permission === 'granted' ? '已允许本机通知' : '未获得通知权限');
      if (permission === 'granted') {
        try { new Notification('校园代取 · 测试提醒', { body: '这是一条本机测试提醒，不是真实派单。', tag: 'campus-preview-test' }); setToast('已尝试发送本机测试提醒，请查看系统通知。'); }
        catch { setToast('本机需要通过安装后的网页应用测试推送；本预览尚未接通后台推送。'); }
      }
    } catch { setToast('当前环境无法完成通知授权，请检查浏览器设置。'); }
  }

  if (!state) return <div className="dp-loading">正在打开配送工作台…</div>;
  const rider = state.riders.find(r => r.id === riderId && r.approved);
  const myJobs = state.jobs.filter(j => j.riderId === rider?.id);
  const tasks = myJobs.filter(j => ['offered', 'delivering'].includes(j.stage));
  const done = myJobs.filter(j => j.stage === 'completed');
  const activeTotal = tasks.reduce((sum, j) => sum + (j.riderShare ?? 0), 0);
  const earned = done.reduce((sum, j) => sum + (j.riderShare ?? 0), 0);
  const online = state.riders.filter(r => r.online && r.approved).length;
  const pending = state.jobs.filter(j => j.stage === 'unverified').length;
  const waiting = state.jobs.filter(j => ['choice', 'queued', 'offered'].includes(j.stage)).length;
  const queryMatches = (j: Job) => `${j.id}${j.name}${j.phone}${j.building}号楼${j.room}`.includes(search) && (campus === 'all' || j.campus === campus);
  const displayedOrders = state.jobs.filter(j => queryMatches(j) && (filter === 'all' || filter === 'completed' ? filter === 'all' || j.stage === 'completed' : j.stage !== 'completed'));
  const tabs: { id: Tab; title: string; icon: ReactNode; count?: number }[] = view === 'admin'
    ? [{ id: 'orders', title: '订单与派单', icon: <LayoutDashboard size={19} />, count: pending + waiting }, { id: 'users', title: '全部用户', icon: <Users size={19} /> }, { id: 'riders', title: '配送员管理', icon: <Bike size={19} /> }]
    : [{ id: 'work', title: '接单工作台', icon: <Bike size={20} /> }, { id: 'income', title: '我的收入', icon: <Wallet size={20} /> }, { id: 'profile', title: '我的', icon: <UserRound size={20} /> }];

  return <div className="dp-root">
    <div className="dp-preview-bar"><span><span className="dp-preview-dot" /> 设计预览 · 演示数据</span><div><span className="dp-local-label">仅保存在本机</span><button onClick={() => setModal('reset')}><RotateCcw size={13} /> 重置演示</button></div></div>
    <header className="dp-header"><div className="dp-brand"><Glyph><ShoppingBag size={23} /></Glyph><span>校园代取<small>{view === 'rider' ? '配送员工作台' : '管理工作台'}</small></span></div><div className="dp-role-switch" aria-label="切换预览身份"><button aria-pressed={view === 'rider'} onClick={() => switchView('rider')}><Bike size={16} /> 配送员端</button><button aria-pressed={view === 'admin'} onClick={() => switchView('admin')}><ShieldCheck size={16} /> 管理员端</button></div><button className="dp-icon dp-header-help" aria-label="查看演示说明" onClick={() => setModal('rules')}><CircleHelp size={20} /></button></header>
    {!storageAvailable && <p className="dp-storage-note">当前浏览器禁止本地保存，关闭页面后演示进度会清除。</p>}
    {view === 'rider' && !rider ? <Login state={state} login={login} apply={action => send(action, '申请已提交，请切换管理员端查看。')} /> : <div className="dp-frame">
      <aside className="dp-sidebar"><div className="dp-side-label">{view === 'rider' ? '配送中心' : '工作空间'}</div><nav aria-label="工作台导航">{tabs.map(item => <button key={item.id} className={tab === item.id ? 'active' : ''} onClick={() => { setTab(item.id); setSearch(''); }}>{item.icon}<span>{item.title}</span>{!!item.count && <em>{item.count}</em>}</button>)}</nav><div className="dp-side-bottom"><span className="dp-avatar">{view === 'admin' ? '管' : rider?.name.slice(0, 1)}</span><div><strong>{view === 'admin' ? '管理员' : rider?.name}</strong><small>{view === 'admin' ? '全校区管理' : campuses[rider!.campus]}</small></div>{view === 'rider' && <button className="dp-icon" onClick={() => { send({ type: 'online', riderId: rider!.id, online: false }); login(null); }} aria-label="退出登录"><LogOut size={16} /></button>}</div></aside>
      <main className="dp-main">
        {view === 'rider' && rider && <>
          {tab === 'work' && <>
            <div className="dp-page-title"><div><p className="dp-overline">今天也辛苦啦</p><h1>你好，{rider.name}<span className="dp-wave"> ☀</span></h1><p>把顺路的一程，变成一份收入。</p></div><button className="dp-icon" aria-label="通知设置" onClick={notifySettings}><Bell size={20} /></button></div>
            <section className={`dp-shift ${rider.online ? 'online' : ''}`}><div className="dp-shift-copy"><Pill tone={rider.online ? 'light' : 'dim'}><span className="dp-dot" />{rider.online ? '正在接单' : '休息中'}</Pill><h2>{rider.online ? isBusy(state, rider.id) ? '先安心送好这一单。' : '准备好了，等下一单。' : '准备好，随时出发。'}</h2><p>{rider.online ? '只接收你负责校区和楼栋的订单' : '开启接单后，系统才会为你分配订单'}</p><button className="dp-shift-toggle" role="switch" aria-label="开启接单" aria-checked={rider.online} onClick={() => send({ type: 'online', riderId: rider.id, online: !rider.online }, rider.online ? '已暂停接单，已接任务仍需完成。' : '已开启接单。通知功能仍需真机验证。')}><Power size={16} />{rider.online ? '暂停接单' : '开启接单'}<span><i /></span></button></div><div className="dp-route-art" aria-hidden="true"><div className="dp-art-orbit" /><span className="dp-art-building"><Building2 size={33} strokeWidth={1.3} /></span><span className="dp-art-bike"><Bike size={66} strokeWidth={1.3} /></span><span className="dp-art-pin"><MapPin size={20} /></span><span className="dp-art-caption">下一站，宿舍。</span></div></section>
            <div className="dp-stats"><section><span>今日已完成收入</span><strong><small>¥</small>{money(earned)}</strong><p>{done.length} 单已完成</p></section><section><span>配送中预计收入</span><strong><small>¥</small>{money(activeTotal)}</strong><p>{tasks.length} 单待完成</p></section><button onClick={() => setTab('income')}><Wallet size={20} /><span>收入明细</span><ChevronRight size={17} /></button></div>
            <div className="dp-work-grid"><section><div className="dp-section-title"><h2>当前任务 <span>{tasks.length}</span></h2><span>收入已按你的分成显示</span></div>{tasks.length ? <div className="dp-card-stack">{tasks.map(j => <RiderJob key={j.id} job={j} now={now} accept={() => send({ type: 'accept', id: j.id, riderId: rider.id }, '已接单，请核对取件信息。')} finish={() => setFinish(j)} />)}</div> : <Blank title={rider.online ? '下一份托付，正在路上' : '先休息一下吧'}>{rider.online ? '有适合你的订单时会分配到这里。' : '开启接单后，才能收到新的配送任务。'}</Blank>}</section><aside className="dp-context"><section className="dp-card dp-scope"><Glyph><MapPin size={20} /></Glyph><h3>我的配送范围</h3><p>{campuses[rider.campus]}</p><div>{rider.buildings.map(b => <Pill key={b}>{b} 号楼</Pill>)}</div><small>需要调整？请联系管理员确认。</small></section><button className="dp-card dp-notification-card" onClick={notifySettings}><Glyph tone="sand"><Bell size={20} /></Glyph><span><strong>别错过下一单</strong><small>查看通知设置与支持情况</small></span><ChevronRight size={18} /></button><div className="dp-small-note"><ShieldCheck size={15} /><p>仅核实到账并选择分发的订单，才会进入派单。</p></div></aside></div>
          </>}
          {tab === 'income' && <>
            <div className="dp-page-title"><div><p className="dp-overline">每一程，都有回报</p><h1>我的收入</h1><p>这里显示的都是你的 70% 服务费分成。</p></div><Glyph><Wallet size={24} /></Glyph></div>
            <div className="dp-period">{['今日', '本周', '本月'].map(p => <button key={p} aria-pressed={period === p} onClick={() => setPeriod(p)}>{p}</button>)}</div>
            <section className="dp-income-hero"><span>{period}已完成收入</span><strong><small>¥</small>{money(earned)}</strong><p>已完成 {done.length} 单 <span>·</span> 配送中预计 ¥{money(activeTotal)}</p><div><span>待结算 <b>¥{money(earned)}</b></span><span>已结算 <b>¥0.00</b></span></div></section>
            <p className="dp-subtle-note">演示记录均在今天，因此三个时间范围的数据相同。结算由管理员实际转账，本版不自动提现。</p>
            <div className="dp-section-title"><h2>收入明细</h2><span>{done.length} 笔</span></div><div className="dp-card dp-ledger">{done.map(j => <div key={j.id}><Glyph tone={j.service === 'food' ? 'sand' : ''}>{j.service === 'food' ? <ShoppingBag size={20} /> : <Package size={20} />}</Glyph><span><strong>{j.service === 'food' ? '外卖代取' : '快递代取'} · {j.building} 号楼</strong><small>{j.id} · 已完成 · 待结算</small></span><b>+ ¥{money(j.riderShare ?? 0)}</b></div>)}</div>
          </>}
          {tab === 'profile' && <>
            <div className="dp-page-title"><div><p className="dp-overline">配送员资料</p><h1>我的</h1><p>你的接单范围，由管理员审核确认。</p></div></div>
            <section className="dp-card dp-profile"><span className="dp-avatar large">{rider.name[0]}</span><h2>{rider.name}</h2><Pill>已审核配送员</Pill><dl><div><dt>登录手机号</dt><dd>{rider.phone}</dd></div><div><dt>所属校区</dt><dd>{campuses[rider.campus]}</dd></div><div><dt>负责楼栋</dt><dd>{rider.buildings.map(b => `${b} 号楼`).join('、') || '待设置'}</dd></div><div><dt>接单状态</dt><dd>{rider.online ? '接单中' : '休息中'}</dd></div><div><dt>任务分成</dt><dd>服务费的 70%</dd></div></dl><ActionButton secondary onClick={notifySettings}><Bell size={17} />通知设置</ActionButton><button className="dp-logout" onClick={() => { send({ type: 'online', riderId: rider.id, online: false }); login(null); }}><LogOut size={16} />暂停接单并退出登录</button></section>
          </>}
        </>}
        {view === 'admin' && <>
          <div className="dp-page-title"><div><p className="dp-overline">校园代取 · 管理中心</p><h1>{tab === 'orders' ? '订单与派单' : tab === 'users' ? '全部用户' : '配送员管理'}</h1><p>{tab === 'orders' ? '先确认到账，再决定由谁送到宿舍。' : tab === 'users' ? '按校区和楼栋查看用户，快速找到联系方式。' : '审核加入申请，分配校区和楼栋。'}</p></div><Pill><span className="dp-dot" />{online} 人接单中</Pill></div>
          {tab === 'orders' && <>
            <div className="dp-admin-stats"><div><span>待核实到账</span><strong>{pending}<small> 单</small></strong></div><div><span>待分配 / 待确认</span><strong>{waiting}<small> 单</small></strong></div><div><span>已完成服务费</span><strong><small>¥ </small>{money(state.jobs.filter(j => j.stage === 'completed').reduce((s, j) => s + j.amount, 0))}</strong></div><div><span>其中配送员分成</span><strong><small>¥ </small>{money(state.jobs.filter(j => j.stage === 'completed' && j.method === 'rider').reduce((s, j) => s + (j.riderShare ?? 0), 0))}</strong></div></div>
            <div className="dp-toolbar"><div className="dp-period">{[['active', '待处理'], ['completed', '已完成'], ['all', '全部']].map(([id, title]) => <button key={id} aria-pressed={filter === id} onClick={() => setFilter(id)}>{title}</button>)}</div><button className="dp-text-action" onClick={() => send({ type: 'sample' }, '已加入一笔演示订单，请先核实到账。')}><Plus size={15} />模拟新订单</button></div>
            <Filters search={search} setSearch={setSearch} campus={campus} setCampus={setCampus} />
            <div className="dp-admin-order-grid">{displayedOrders.map(j => <AdminJob key={j.id} job={j} rider={state.riders.find(r => r.id === j.riderId)} now={now} send={send} finish={() => setFinish(j)} />)}</div>{!displayedOrders.length && <Blank title="这里暂时没有订单">换个筛选条件看看。</Blank>}
          </>}
          {tab === 'users' && <UsersPanel state={state} search={search} setSearch={setSearch} campus={campus} setCampus={setCampus} />}
          {tab === 'riders' && <>
            <Filters search={search} setSearch={setSearch} campus={campus} setCampus={setCampus} />
            <div className="dp-rider-grid">{state.riders.filter(r => `${r.name}${r.phone}`.includes(search) && (campus === 'all' || r.campus === campus)).map(r => <section className="dp-card dp-rider-management" key={r.id}><header><span className="dp-avatar">{r.name[0]}</span><div><h3>{r.name}</h3><p>{r.phone}</p></div><Pill tone={!r.approved ? 'amber' : r.online ? '' : 'neutral'}>{!r.approved ? '待审核' : isBusy(state, r.id) ? '有任务' : r.online ? '可接单' : '休息中'}</Pill></header><p className="dp-campus-line"><MapPin size={14} />{campuses[r.campus]}</p><span className="dp-field-label">负责楼栋</span><div className="dp-building-picker">{[1, 2, 3, 4].map(b => <button key={b} aria-label={`${r.name}负责${b}号楼`} aria-pressed={r.buildings.includes(b)} disabled={isBusy(state, r.id)} onClick={() => send({ type: 'scope', riderId: r.id, building: b })}>{b} 号楼{r.buildings.includes(b) && <Check size={12} />}</button>)}</div>{isBusy(state, r.id) && <small className="dp-muted">当前有任务，完成后可调整楼栋。</small>}<div className="dp-rider-summary"><span>已完成 <b>{state.jobs.filter(j => j.riderId === r.id && j.stage === 'completed').length} 单</b></span><span>已完成收入 <b>¥{money(state.jobs.filter(j => j.riderId === r.id && j.stage === 'completed').reduce((s, j) => s + (j.riderShare ?? 0), 0))}</b></span></div><details><summary>派单表现 · 仅管理员可见</summary><p>隐藏分 {r.score} / 100 · 连续未确认 {r.misses} 次</p><small>此分数仅演示派单优先级，正式评分还需处理配送异常和申诉。</small></details>{!r.approved && <ActionButton disabled={!r.buildings.length} onClick={() => send({ type: 'approve', riderId: r.id }, '已通过演示申请，现在可以登录配送员端。')}><ShieldCheck size={16} />通过审核</ActionButton>}</section>)}</div>
          </>}
        </>}
        <footer className="dp-footer"><span>校园代取 <i>·</i> 配送协作</span><span>演示数据，不计入真实收入</span></footer>
      </main>
      <nav className="dp-mobile-nav" aria-label="手机工作台导航">{tabs.map(item => <button key={item.id} className={tab === item.id ? 'active' : ''} onClick={() => { setTab(item.id); setSearch(''); }}>{item.icon}<span>{item.title}</span></button>)}</nav>
    </div>}
    {toast && <div className="dp-toast" role="status"><Check size={17} />{toast}</div>}
    {finish && <Dialog title="确认已送达？" close={() => setFinish(null)}><p>请确认已将 {finish.building} 号楼 {finish.room} 室的物品送到约定位置。</p><div className="dp-dialog-summary"><span>{finish.id} · {finish.service === 'food' ? '外卖' : '快递'}</span><strong>{finish.method === 'self' ? '自己配送' : `本单收入 ¥${money(finish.riderShare ?? 0)}`}</strong></div><ActionButton onClick={() => { send({ type: 'finish', id: finish.id, riderId: finish.method === 'rider' ? rider?.id : undefined }, '订单已完成，收入记录已更新。'); setFinish(null); }}><CheckCheck size={17} />确认送达</ActionButton><ActionButton secondary onClick={() => setFinish(null)}>还未送达</ActionButton></Dialog>}
    {modal === 'notifications' && <Dialog title="接单通知" close={() => setModal(null)}><div className="dp-notice-preview"><Glyph><Bell size={23} /></Glyph><div><strong>校园代取 · 新任务</strong><p>2 号楼有一笔外卖任务，请在 60 秒内确认。</p></div></div><dl className="dp-device-info"><div><dt>当前环境</dt><dd>{noticePermission}</dd></div><div><dt>iPhone</dt><dd>iOS 16.4+，添加到主屏幕后授权</dd></div><div><dt>安卓</dt><dd>使用支持推送的浏览器，需真机验证</dd></div><div><dt>微信内打开</dt><dd>不能依赖网页收到锁屏通知</dd></div></dl><p className="dp-warning"><Smartphone size={18} />本版尚未接通后台推送。下方仅测试当前页面的本机通知能力，不能验证锁屏派单。</p><ActionButton onClick={() => void testNotification()}><Bell size={17} />尝试本机通知测试</ActionButton></Dialog>}
    {modal === 'rules' && <Dialog title="这一版可以体验什么" close={() => setModal(null)}><ol className="dp-instructions"><li>使用演示账号登录，查看任务、收入和配送范围。</li><li>完成现有任务，开启接单。</li><li>切换管理员端，核实到账后选择分发或自己配送。</li><li>回到配送员端，在 60 秒内确认并完成订单。</li><li>在管理端查看全部用户、配送员，并审核加入申请。</li></ol><p className="dp-warning">全部资料为虚构演示。本地登录不是真实身份验证，跨设备派单、后台推送和实际结算尚未接入。演示隐藏分不是正式评分标准。</p><ActionButton onClick={() => setModal(null)}>开始体验<ArrowRight size={17} /></ActionButton></Dialog>}
    {modal === 'reset' && <Dialog title="重置演示进度？" close={() => setModal(null)}><p>恢复初始演示订单、账号和收入，不会影响线上网站的任何数据。</p><ActionButton onClick={() => { setState(seed()); login(null); setModal(null); setToast('演示已重置。'); }}>重置演示</ActionButton></Dialog>}
  </div>;
}

function Login({ state, login, apply }: { state: PreviewState; login: (id: string) => void; apply: (action: Extract<Action, { type: 'apply' }>) => void }) {
  const [mode, setMode] = useState<'login' | 'apply'>('login');
  const [phone, setPhone] = useState(''); const [password, setPassword] = useState('');
  const [visible, setVisible] = useState(false); const [error, setError] = useState(''); const [sent, setSent] = useState(false);
  const [name, setName] = useState(''); const [campus, setCampus] = useState<Campus>('hejian'); const [buildings, setBuildings] = useState([1]);
  function submit(e: React.FormEvent) {
    e.preventDefault(); setError('');
    if (mode === 'apply') {
      if (!name.trim() || !/^1\d{10}$/.test(phone) || !buildings.length) { setError('请填写姓名、11 位手机号，并选择至少一栋楼。'); return; }
      if (state.riders.some(r => r.phone === phone)) { setError('这个手机号已有记录，请登录或联系管理员。'); return; }
      apply({ type: 'apply', name: name.trim(), phone, campus, buildings }); setSent(true); return;
    }
    const found = state.riders.find(r => r.phone === phone);
    if (!found || password !== DEMO_PASSWORD) { setError('演示手机号或密码不正确。'); return; }
    if (!found.approved) { setError('你的申请尚待管理员审核。'); return; }
    login(found.id);
  }
  return <main className="dp-login-stage"><section className="dp-login-story"><p className="dp-overline">校园里的配送搭子</p><h1>顺路送一程，<br />收获一份<span>小收入。</span></h1><p>只接你熟悉的校区和楼栋，<br />什么时候有空，什么时候出发。</p><div className="dp-login-visual" aria-hidden="true"><div className="dp-visual-grid" /><span className="dp-visual-pin"><MapPin size={30} /></span><div className="dp-visual-route" /><div className="dp-visual-building"><Building2 size={73} strokeWidth={1.15} /><span>你的配送范围</span></div><div className="dp-visual-task"><Glyph tone="sand"><ShoppingBag size={21} /></Glyph><div><b>新的配送任务</b><small>送往 2 号楼 · 本单收入</small></div><strong>¥1.40</strong></div><span className="dp-visual-bike"><Bike size={62} strokeWidth={1.4} /></span><span className="dp-visual-check"><Check size={21} /></span></div><div className="dp-login-benefits"><span><ShieldCheck size={16} />审核后接单</span><span><MapPin size={16} />按范围分配</span><span><Wallet size={16} />70% 收入归你</span></div></section>
    <section className="dp-login-card"><div className="dp-login-card-top"><Glyph><Bike size={27} /></Glyph><Pill tone="neutral">配送员专属</Pill></div><h2>{mode === 'login' ? '欢迎回来' : sent ? '申请已提交' : '加入校园配送'}</h2><p>{mode === 'login' ? '登录后，开始今天的配送。' : sent ? '管理员确认校区和配送范围后，即可登录。' : '先填写你的资料和希望负责的楼栋。'}</p>
      {sent && mode === 'apply' ? <div className="dp-application-sent"><Glyph><CheckCheck size={30} /></Glyph><p>可切换上方「管理员端」体验审核。<br />本版申请通过后使用统一演示密码 pickup123 登录。</p><ActionButton secondary onClick={() => { setMode('login'); setSent(false); setPassword(DEMO_PASSWORD); }}>返回登录</ActionButton></div> : <form onSubmit={submit}>
        {mode === 'apply' && <label>姓名<input value={name} onChange={e => setName(e.target.value)} autoComplete="name" placeholder="怎么称呼你" maxLength={20} required /></label>}
        <label>手机号<div className="dp-input-icon"><Phone size={17} /><input type="tel" inputMode="tel" autoComplete="username" value={phone} onChange={e => setPhone(e.target.value)} placeholder="请输入登录手机号" pattern="1[0-9]{10}" maxLength={11} required /></div></label>
        {mode === 'login' ? <label>密码<div className="dp-password"><input type={visible ? 'text' : 'password'} autoComplete="current-password" value={password} onChange={e => setPassword(e.target.value)} placeholder="请输入密码" required /><button type="button" aria-label={visible ? '隐藏密码' : '显示密码'} onClick={() => setVisible(!visible)}>{visible ? <EyeOff size={18} /> : <Eye size={18} />}</button></div></label> : <><label>所在校区<select aria-label="所在校区" value={campus} onChange={e => setCampus(e.target.value as Campus)}>{Object.entries(campuses).map(([id, text]) => <option key={id} value={id}>{text}（示例）</option>)}</select></label><fieldset><legend>希望负责的楼栋</legend><div className="dp-building-picker">{[1, 2, 3, 4].map(b => <button type="button" key={b} aria-pressed={buildings.includes(b)} onClick={() => setBuildings(buildings.includes(b) ? buildings.filter(x => x !== b) : [...buildings, b])}>{b} 号楼</button>)}</div></fieldset></>}
        {error && <p className="dp-form-error" role="alert">{error}</p>}
        <ActionButton type="submit">{mode === 'login' ? '登录工作台' : '提交加入申请'}<ArrowRight size={17} /></ActionButton>
        {mode === 'login' && <button className="dp-demo-fill" type="button" onClick={() => { setPhone('13800000001'); setPassword(DEMO_PASSWORD); setError(''); }}>填入演示账号 <span>13800000001 / pickup123</span></button>}
      </form>}
      <div className="dp-login-switch">{mode === 'login' ? '想成为配送员？' : '已经有配送员账号？'}<button onClick={() => { setMode(mode === 'login' ? 'apply' : 'login'); setError(''); setSent(false); }}>{mode === 'login' ? '申请加入' : '返回登录'}<ChevronRight size={13} /></button></div><div className="dp-login-disclaimer"><ShieldCheck size={13} />本地交互预览，尚未接入真实登录系统</div>
    </section></main>;
}

function RiderJob({ job, now, accept, finish }: { job: Job; now: number; accept: () => void; finish: () => void }) {
  const offer = job.stage === 'offered'; const seconds = Math.max(0, Math.ceil(((job.expiresAt ?? now) - now) / 1000));
  return <article className={`dp-card dp-task ${offer ? 'offered' : ''}`} data-job={job.id}><header><Glyph tone={job.service === 'food' ? 'sand' : ''}>{job.service === 'food' ? <ShoppingBag size={21} /> : <Package size={21} />}</Glyph><div><h3>{job.service === 'food' ? '外卖代取' : `快递代取 · ${job.items.length} 件`}</h3><small>{job.id} · {campuses[job.campus]}</small></div><Pill tone={offer ? 'amber' : ''}>{offer ? '新任务' : '配送中'}</Pill></header>{offer && <div className="dp-offer-time"><Clock3 size={16} /><span>请在 <strong>{seconds}s</strong> 内确认接单</span><span className="dp-countdown-track"><i style={{ width: `${seconds / 60 * 100}%` }} /></span></div>}<div className="dp-task-route">{job.items.map((item, index) => <div className="dp-route-point" key={index}><span className="dp-route-dot pickup">取</span><div><small>{job.items.length > 1 ? `第 ${index + 1} 件 · ` : ''}取件位置</small><strong>{item.location}</strong>{!offer && <div className="dp-task-code"><span>取件码</span><b>{item.code}</b></div>}{item.note && !offer && <p>{item.note}</p>}</div></div>)}<div className="dp-route-point"><span className="dp-route-dot destination">送</span><div><small>送达宿舍</small><strong>{job.building} 号楼 <span>{job.room} 室</span></strong><p>{job.name}{!offer && ` · ${job.phone}`}</p></div></div></div><div className="dp-task-bottom"><div><span>本单收入</span><strong><small>¥</small>{money(job.riderShare ?? 0)}</strong></div>{offer ? <ActionButton onClick={accept} disabled={seconds <= 0}>确认接单<ArrowRight size={17} /></ActionButton> : <div className="dp-task-actions"><a className="dp-phone" href={`tel:${job.phone}`} aria-label={`联系${job.name}`}><Phone size={17} /></a><ActionButton onClick={finish}><CheckCheck size={17} />确认送达</ActionButton></div>}</div></article>;
}

function AdminJob({ job, rider, now, send, finish }: { job: Job; rider?: Rider; now: number; send: (action: Action, message?: string) => void; finish: () => void }) {
  return <article className="dp-card dp-admin-job" data-job={job.id}><header><div><strong>{job.name}</strong><span>{job.id}</span></div><Pill tone={job.stage === 'unverified' || job.stage === 'queued' ? 'amber' : ''}>{stages[job.stage]}</Pill></header><p className="dp-admin-address"><Building2 size={16} />{campuses[job.campus]} · {job.building} 号楼 {job.room} 室</p><a className="dp-admin-phone" href={`tel:${job.phone}`}><Phone size={13} />{job.phone}</a><div className="dp-admin-service"><span>{job.service === 'food' ? '外卖代取' : `快递代取 · ${job.items.length} 件`}</span><strong>¥{money(job.amount)}</strong></div><div className="dp-admin-pickups">{job.items.map((item, i) => <p key={i}><MapPin size={13} /><span>{item.location}<small>取件码 {item.code}</small></span></p>)}</div>
    {job.stage === 'unverified' && <><p className="dp-inline-note">用户已声明付款，请先核对微信实际到账。</p><ActionButton onClick={() => send({ type: 'verify', id: job.id }, '已核实到账，请选择配送方式。')}><ShieldCheck size={16} />确认收到付款</ActionButton></>}
    {job.stage === 'choice' && <div className="dp-dispatch-choices"><ActionButton onClick={() => send({ type: 'method', id: job.id, method: 'rider' }, '已进入派单队列，按校区和楼栋分配。')}><Bike size={16} />分发给配送员</ActionButton><ActionButton secondary onClick={() => send({ type: 'method', id: job.id, method: 'self' }, '已选择自己配送，本单不产生配送员分成。')}><UserRound size={16} />自己配送</ActionButton></div>}
    {job.stage === 'queued' && <><p className="dp-inline-note">目前没有可接单且覆盖此楼栋的配送员，订单仍然保留。</p><div className="dp-dispatch-choices"><ActionButton secondary onClick={() => send({ type: 'retry', id: job.id }, '已重新检查可用配送员。')}>重新分配</ActionButton><ActionButton secondary onClick={() => send({ type: 'method', id: job.id, method: 'self' }, '已改为自己配送。')}>改为自己配送</ActionButton></div></>}
    {job.stage === 'offered' && <div className="dp-assigned"><Clock3 size={16} /><span>已分配给 {rider?.name}<small>等待确认 · 剩余 {Math.max(0, Math.ceil(((job.expiresAt ?? now) - now) / 1000))} 秒</small></span><strong>¥{money(job.riderShare ?? 0)}</strong></div>}
    {job.stage === 'delivering' && (job.method === 'self' ? <ActionButton onClick={finish}><CheckCheck size={16} />自己配送 · 确认送达</ActionButton> : <div className="dp-assigned"><Bike size={18} /><span>{rider?.name} 正在配送<small>配送员收入 ¥{money(job.riderShare ?? 0)} · 你的分成 ¥{money(job.amount - (job.riderShare ?? 0))}</small></span></div>)}
    {job.stage === 'completed' && <div className="dp-assigned"><CheckCheck size={17} /><span>{job.method === 'self' ? '自己配送 · 全部服务费归你' : `${rider?.name} · 已完成`}<small>{job.method === 'rider' ? `配送员 ¥${money(job.riderShare ?? 0)} / 你的分成 ¥${money(job.amount - (job.riderShare ?? 0))}` : `你的收入 ¥${money(job.amount)}`}</small></span></div>}
  </article>;
}

function Filters({ search, setSearch, campus, setCampus }: { search: string; setSearch: (value: string) => void; campus: string; setCampus: (value: string) => void }) { return <div className="dp-filters"><div><Search size={17} /><input aria-label="搜索姓名、手机号或订单号" placeholder="搜索姓名、手机号…" value={search} onChange={e => setSearch(e.target.value)} /></div><select aria-label="按校区筛选" value={campus} onChange={e => setCampus(e.target.value)}><option value="all">全部校区</option>{Object.entries(campuses).map(([id, text]) => <option key={id} value={id}>{text}</option>)}</select></div>; }
function UsersPanel({ state, ...filters }: { state: PreviewState; search: string; setSearch: (value: string) => void; campus: string; setCampus: (value: string) => void }) {
  const [selected, setSelected] = useState<string | null>(null);
  const [building, setBuilding] = useState('all');
  const users = state.customers.filter(j => `${j.name}${j.phone}${j.building}号楼`.includes(filters.search) && (filters.campus === 'all' || j.campus === filters.campus) && (building === 'all' || j.building === Number(building)));
  const histories = state.jobs.filter(j => j.phone === selected);
  return <><Filters {...filters} /><div className="dp-user-building-filter"><label>按楼栋查看<select aria-label="用户楼栋筛选" value={building} onChange={e => setBuilding(e.target.value)}><option value="all">全部楼栋</option>{[...new Set(state.customers.map(c => c.building))].sort().map(b => <option key={b} value={b}>{b} 号楼</option>)}</select></label><span>包括尚未下单的用户</span></div><div className="dp-section-title"><h2>用户资料</h2><span>{users.length} 位演示用户</span></div><div className="dp-user-grid">{users.map(u => { const orders = state.jobs.filter(j => j.phone === u.phone); return <section className="dp-card dp-user-card" key={u.phone + u.name}><header><span className="dp-avatar">{u.name[0]}</span><div><h3>{u.name}</h3><a href={`tel:${u.phone}`}>{u.phone}</a></div><Pill tone="neutral">用户</Pill></header><p><MapPin size={15} />{campuses[u.campus]}</p><p><Building2 size={15} />{u.building} 号楼 · {u.room} 室</p><button onClick={() => setSelected(u.phone)}><span>历史订单 <b>{orders.length} 单</b></span><ChevronRight size={17} /></button></section>; })}</div>{!users.length && <Blank title="没有找到用户">试试其他姓名、手机号或校区。</Blank>}{selected && <Dialog title={`${state.customers.find(c => c.phone === selected)?.name ?? '用户'}的历史订单`} close={() => setSelected(null)}><div className="dp-user-history">{!histories.length && <Blank title="还没有订单">资料已保存，尚未提交过订单。</Blank>}{histories.map(j => <div key={j.id}><span><strong>{j.service === 'food' ? '外卖代取' : '快递代取'} · {j.id}</strong><small>{stages[j.stage]} · {j.building} 号楼 {j.room} 室</small></span><b>¥{money(j.amount)}</b></div>)}</div></Dialog>}</>;
}
