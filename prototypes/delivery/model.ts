/** Local prototype only. No production API, identity, ledger or database access. */
export type Campus = 'hejian' | 'other';
export const campuses: Record<Campus, string> = { 'hejian': '河间路校区', other: '其他校区' };
export type Stage = 'unverified' | 'choice' | 'queued' | 'offered' | 'delivering' | 'completed';
export type Rider = {
  id: string; name: string; phone: string; campus: Campus; buildings: number[];
  online: boolean; approved: boolean; score: number; misses: number; lastAssigned: number;
};
export type Job = {
  id: string; name: string; phone: string; campus: Campus; building: number; room: string;
  service: 'food' | 'parcel'; amount: number; stage: Stage; riderId?: string;
  method?: 'rider' | 'self'; verifiedAt?: number; offeredAt?: number; expiresAt?: number;
  completedAt?: number; riderShare?: number; attempted: string[];
  items: { code: string; location: string; note?: string; heavy?: boolean }[];
};
export type Customer = Pick<Job, 'name' | 'phone' | 'campus' | 'building' | 'room'>;
export type PreviewState = { version: 1; riders: Rider[]; jobs: Job[]; customers: Customer[] };
export const DEMO_PASSWORD = 'pickup123';
export const riderAmount = (amount: number) => Math.round(amount * 70 / 100);
export const money = (amount: number) => (amount / 100).toFixed(2);
export const isBusy = (state: PreviewState, riderId: string) => state.jobs.some(j => j.riderId === riderId && (j.stage === 'offered' || j.stage === 'delivering'));

export function seed(now = Date.now()): PreviewState {
  const base: Omit<Job, 'id' | 'stage' | 'amount'> = { name: '陈同学', phone: '13800138000', campus: 'hejian', building: 2, room: '503', service: 'food', attempted: [], items: [{ code: '8000', location: '河间路1186号美团外卖柜', note: '送到宿舍门口就好，谢谢。' }] };
  const initial: PreviewState = {
    version: 1, customers: [],
    riders: [
      { id: 'r1', name: '张同学', phone: '13800000001', campus: 'hejian', buildings: [1, 2], online: false, approved: true, score: 80, misses: 0, lastAssigned: 0 },
      { id: 'r2', name: '林同学', phone: '13800000002', campus: 'hejian', buildings: [2, 3], online: true, approved: true, score: 75, misses: 0, lastAssigned: 0 },
    ],
    jobs: [
      { ...base, id: 'H128', stage: 'unverified', amount: 200 },
      { ...base, id: 'H127', name: '许同学', phone: '13800138001', building: 1, room: '306', service: 'parcel', stage: 'choice', amount: 350, verifiedAt: now - 120000, items: [{ code: '3-2-1689', location: '校内1048号妈妈驿站' }, { code: '8-6-2150', location: '河间路1077号兔喜生活', note: '门口右侧 2 号快递柜' }] },
      { ...base, id: 'H126', name: '周同学', phone: '13800138002', campus: 'other', building: 1, stage: 'choice', amount: 200, verifiedAt: now - 180000 },
      { ...base, id: 'H125', name: '黄同学', phone: '13800138003', stage: 'delivering', amount: 200, riderId: 'r1', method: 'rider', riderShare: 140, verifiedAt: now - 300000 },
      { ...base, id: 'H121', name: '李同学', phone: '13800138004', stage: 'completed', amount: 350, service: 'parcel', riderId: 'r1', method: 'rider', riderShare: 245, completedAt: now - 3600000, verifiedAt: now - 4200000 },
      { ...base, id: 'H119', name: '王同学', phone: '13800138005', stage: 'completed', amount: 300, riderId: 'r1', method: 'rider', riderShare: 210, completedAt: now - 5400000, verifiedAt: now - 6000000 },
      { ...base, id: 'H116', stage: 'completed', amount: 200, method: 'self', completedAt: now - 7200000, verifiedAt: now - 7800000 },
    ],
  };
  initial.customers = [...new Map(initial.jobs.map(j => [j.phone, { name: j.name, phone: j.phone, campus: j.campus, building: j.building, room: j.room }])).values(), { name: '吴同学', phone: '13800138006', campus: 'other', building: 3, room: '206' }];
  return initial;
}

export type Action =
  | { type: 'verify'; id: string }
  | { type: 'method'; id: string; method: 'self' | 'rider' }
  | { type: 'online'; riderId: string; online: boolean }
  | { type: 'accept'; id: string; riderId: string }
  | { type: 'finish'; id: string; riderId?: string }
  | { type: 'tick' }
  | { type: 'retry'; id: string }
  | { type: 'apply'; name: string; phone: string; campus: Campus; buildings: number[] }
  | { type: 'approve'; riderId: string }
  | { type: 'scope'; riderId: string; building: number }
  | { type: 'sample' };

export function evolve(previous: PreviewState, action: Action, now = Date.now()): PreviewState {
  const state = structuredClone(previous);
  // Expiry is reconciled on every local action and on returning to the page.
  for (const job of state.jobs) {
    if (job.stage !== 'offered' || !job.expiresAt || now < job.expiresAt) continue;
    const rider = state.riders.find(r => r.id === job.riderId);
    if (rider) {
      rider.misses += 1;
      // A single missed notification is not evidence of poor delivery performance.
      if (rider.misses >= 2) { rider.online = false; rider.score = Math.max(0, rider.score - 4); }
    }
    job.stage = 'queued'; job.riderId = undefined; job.riderShare = undefined;
    job.expiresAt = undefined;
  }
  const job = 'id' in action ? state.jobs.find(j => j.id === action.id) : undefined;
  const rider = 'riderId' in action ? state.riders.find(r => r.id === action.riderId) : undefined;
  if (action.type === 'verify' && job?.stage === 'unverified') { job.stage = 'choice'; job.verifiedAt = now; }
  if (action.type === 'method' && job?.verifiedAt && ['choice', 'queued'].includes(job.stage)) {
    job.method = action.method;
    job.stage = action.method === 'self' ? 'delivering' : 'queued';
    job.riderId = undefined; job.riderShare = undefined;
  }
  if (action.type === 'online' && rider?.approved) { rider.online = action.online; }
  if (action.type === 'accept' && job?.stage === 'offered' && job.riderId === action.riderId && (job.expiresAt ?? 0) > now) {
    job.stage = 'delivering'; job.expiresAt = undefined;
    if (rider) { rider.misses = 0; }
  }
  if (action.type === 'finish' && job?.stage === 'delivering' && ((job.method === 'self' && !action.riderId) || job.riderId === action.riderId)) {
    job.stage = 'completed'; job.completedAt = now;
    if (rider) rider.score = Math.min(100, rider.score + 1);
  }
  if (action.type === 'retry' && job?.stage === 'queued') job.attempted = [];
  if (action.type === 'apply' && !state.riders.some(r => r.phone === action.phone)) state.riders.push({ id: `r-${now}`, name: action.name, phone: action.phone, campus: action.campus, buildings: action.buildings, approved: false, online: false, score: 75, misses: 0, lastAssigned: 0 });
  if (action.type === 'approve' && rider) rider.approved = true;
  if (action.type === 'scope' && rider && !isBusy(state, rider.id)) {
    rider.buildings = rider.buildings.includes(action.building) ? rider.buildings.filter(b => b !== action.building) : [...rider.buildings, action.building].sort();
  }
  if (action.type === 'sample') {
    const template = state.jobs[0];
    state.jobs.unshift({ ...structuredClone(template), id: `N${now.toString().slice(-6)}`, stage: 'unverified', verifiedAt: undefined, method: undefined, riderId: undefined, riderShare: undefined, expiresAt: undefined, offeredAt: undefined, completedAt: undefined, attempted: [] });
  }
  // Event driven: only paid orders explicitly sent to riders enter this queue.
  for (const queued of state.jobs.filter(j => j.stage === 'queued').sort((a, b) => (a.verifiedAt ?? 0) - (b.verifiedAt ?? 0))) {
    const eligible = state.riders.filter(r => r.approved && r.online && r.campus === queued.campus && r.buildings.includes(queued.building) && !isBusy(state, r.id) && !queued.attempted.includes(r.id));
    // Small idle-time bonus keeps new/less active riders from permanent starvation.
    const priority = (r: Rider) => r.score + Math.min(10, Math.max(0, now - r.lastAssigned) / 60000 / 6);
    eligible.sort((a, b) => priority(b) - priority(a) || a.lastAssigned - b.lastAssigned || a.id.localeCompare(b.id));
    const candidate = eligible[0];
    if (!candidate) continue;
    queued.stage = 'offered'; queued.riderId = candidate.id; queued.riderShare = riderAmount(queued.amount);
    queued.offeredAt = now; queued.expiresAt = now + 60000; queued.attempted.push(candidate.id);
    candidate.lastAssigned = now;
  }
  return state;
}
