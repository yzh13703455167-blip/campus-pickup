import { test } from 'node:test';
import assert from 'node:assert/strict';
import { evolve, riderAmount, seed, type PreviewState } from '../prototypes/delivery/model';

const time = 1800000000000;
function fresh(): PreviewState { const state = seed(time); state.jobs = state.jobs.filter(j => j.id === 'H128'); state.riders.forEach(r => { r.online = true; }); return state; }

test('配送预览：到账核实与配送选择为独立操作，未核实不能派单', () => {
  let s = fresh();
  s = evolve(s, { type: 'method', id: 'H128', method: 'rider' }, time);
  assert.equal(s.jobs[0].stage, 'unverified');
  s = evolve(s, { type: 'verify', id: 'H128' }, time);
  assert.equal(s.jobs[0].stage, 'choice'); assert.equal(s.jobs[0].riderId, undefined);
  s = evolve(s, { type: 'method', id: 'H128', method: 'rider' }, time);
  assert.equal(s.jobs[0].stage, 'offered'); assert.equal(s.jobs[0].riderId, 'r1');
  assert.equal(s.jobs[0].expiresAt, time + 60000); assert.equal(s.jobs[0].riderShare, 140);
  const repeated = evolve(s, { type: 'method', id: 'H128', method: 'rider' }, time + 100);
  assert.deepEqual(repeated.jobs, s.jobs);
});

test('配送预览：按校区、楼栋、审核、任务容量筛选，缺人保留队列', () => {
  const s = fresh(); s.jobs[0].campus = 'other';
  let next = evolve(evolve(s, { type: 'verify', id: 'H128' }, time), { type: 'method', id: 'H128', method: 'rider' }, time);
  assert.equal(next.jobs[0].stage, 'queued');
  next.jobs[0].campus = 'hejian'; next.jobs[0].building = 1;
  next.riders[0].approved = false;
  next = evolve(next, { type: 'tick' }, time); assert.equal(next.jobs[0].stage, 'queued');
  next.riders[0].approved = true;
  next = evolve(next, { type: 'tick' }, time); assert.equal(next.jobs[0].riderId, 'r1');
  next.jobs.push({ ...structuredClone(next.jobs[0]), id: 'second', stage: 'queued', riderId: undefined, attempted: [] });
  next = evolve(next, { type: 'tick' }, time); assert.equal(next.jobs[1].stage, 'queued');
});

test('配送预览：60秒超时释放转派；旧确认无效，一次漏接不扣分', () => {
  let s = fresh(); s = evolve(s, { type: 'verify', id: 'H128' }, time); s = evolve(s, { type: 'method', id: 'H128', method: 'rider' }, time);
  s = evolve(s, { type: 'accept', id: 'H128', riderId: 'r1' }, time + 60000);
  assert.equal(s.jobs[0].riderId, 'r2'); assert.equal(s.jobs[0].stage, 'offered');
  assert.equal(s.riders[0].score, 80); assert.equal(s.riders[0].misses, 1);
  s = evolve(s, { type: 'accept', id: 'H128', riderId: 'r1' }, time + 61000); assert.equal(s.jobs[0].stage, 'offered');
  s = evolve(s, { type: 'accept', id: 'H128', riderId: 'r2' }, time + 62000); assert.equal(s.jobs[0].stage, 'delivering');
});

test('配送预览：重复完成不重复计入，配送员70%，自己配送不产生分成', () => {
  for (const [amount, expected] of [[200,140],[350,245],[500,350],[850,595],[1,1]]) assert.equal(riderAmount(amount), expected);
  let s = fresh(); s = evolve(s, { type: 'verify', id: 'H128' }, time);
  s = evolve(s, { type: 'method', id: 'H128', method: 'self' }, time);
  assert.equal(s.jobs[0].riderShare, undefined);
  s = evolve(s, { type: 'finish', id: 'H128' }, time + 1000); assert.equal(s.jobs[0].stage, 'completed');
  assert.deepEqual(evolve(s, { type: 'finish', id: 'H128' }, time + 2000), s);
  s = fresh(); s = evolve(s, { type: 'verify', id: 'H128' }, time); s = evolve(s, { type: 'method', id: 'H128', method: 'rider' }, time);
  s = evolve(s, { type: 'accept', id: 'H128', riderId: 'r1' }, time + 1000);
  assert.equal(evolve(s, { type: 'finish', id: 'H128', riderId: 'r2' }, time + 2000).jobs[0].stage, 'delivering');
  s = evolve(s, { type: 'finish', id: 'H128', riderId: 'r1' }, time + 3000);
  assert.equal(s.jobs[0].riderShare, 140); assert.equal(s.riders[0].score, 81);
  assert.deepEqual(evolve(s, { type: 'finish', id: 'H128', riderId: 'r1' }, time + 4000), s);
});

test('配送预览：连续两次漏接自动暂停，不撤销已接受任务，资料需审核', () => {
  let s = fresh(); s.riders[1].online = false;
  s = evolve(s, { type: 'verify', id: 'H128' }, time); s = evolve(s, { type: 'method', id: 'H128', method: 'rider' }, time);
  s = evolve(s, { type: 'tick' }, time + 60000);
  s = evolve(s, { type: 'retry', id: 'H128' }, time + 61000);
  s = evolve(s, { type: 'tick' }, time + 121000);
  assert.equal(s.riders[0].online, false); assert.equal(s.riders[0].score, 76); assert.equal(s.jobs[0].stage, 'queued');
  s = evolve(s, { type: 'apply', name: '新同学', phone: '13900000000', campus: 'other', buildings: [1] }, time);
  const id = s.riders[2].id;
  s = evolve(s, { type: 'online', riderId: id, online: true }, time); assert.equal(s.riders[2].online, false);
  s = evolve(s, { type: 'approve', riderId: id }, time); assert.equal(s.riders[2].approved, true);
});
