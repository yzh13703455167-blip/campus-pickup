import { test } from 'node:test';
import assert from 'node:assert/strict';
import { migrateProfile, normalizeBuilding, parcelPrice } from '../lib/delivery';
import { orderSchema, profileSchema } from '../lib/validation';

test('楼栋的数字、汉字和常见前后缀统一为同一楼栋', () => {
  for (const value of ['2', '二', '2号', '第2', '第2号楼', '第二栋', '２', '第 二 号 楼', '两号楼']) assert.equal(normalizeBuilding(value), '2号楼', value);
  for (const [value, expected] of [['十一', '11号楼'], ['第二十三栋', '23号楼'], ['一百零二', '102号楼'], ['二零一', '201号楼']]) assert.equal(normalizeBuilding(value), expected);
  for (const value of ['', '0', '1000', '宿舍', '2号楼502', '-2', '二十十']) assert.equal(normalizeBuilding(value), null, value);
});
test('楼栋与房间均必填；旧资料只有可明确拆分时迁移', () => {
  const p = { name: '小林', phone: '13800138000', building: '二', room: '502室' };
  assert.deepEqual(profileSchema.parse(p), { ...p, building: '2号楼', room: '502' });
  assert(!profileSchema.safeParse({ ...p, building: '' }).success);
  assert(!profileSchema.safeParse({ ...p, room: '' }).success);
  assert.deepEqual(migrateProfile({ name: '小林', phone: '13800138000', dorm: '第2号楼 502' }), { name: '小林', phone: '13800138000', building: '2号楼', room: '502' });
  assert.equal(migrateProfile({ dorm: '502' }).building, undefined);
});
test('普通件阶梯优惠、重物混单、雨天分别正确计费', () => {
  const normals = (count: number) => Array.from({ length: count }, () => ({ is_heavy: false }));
  for (const [count, total] of [[1, 200], [2, 350], [3, 500], [4, 700], [5, 900], [6, 1100], [20, 3900]]) assert.equal(parcelPrice(normals(count), 'sunny').total, total);
  assert.equal(parcelPrice(normals(2), 'rainy').total, 550);
  assert.equal(parcelPrice([...normals(1), { is_heavy: true }], 'sunny').total, 700);
  assert.equal(parcelPrice([...normals(2), { is_heavy: true }], 'sunny').total, 850);
  assert.equal(parcelPrice([...normals(2), { is_heavy: true }], 'rainy').total, 1050);
  assert.equal(parcelPrice([{ is_heavy: true }, { is_heavy: true }], 'rainy').total, 1000);
});
test('每件都要有取件码、位置；快递柜说明必须填写，外卖不能伪装重物价', () => {
  const item = { pickup_code: 'A12', location: '驿站', note: '', is_heavy: false, is_locker: false };
  const base = { name: '小林', building: '二', room: '502', phone: '13800138000', service: 'parcel', items: [item], request_id: crypto.randomUUID(), expected_amount: 200 };
  assert(orderSchema.safeParse(base).success);
  assert(!orderSchema.safeParse({ ...base, items: [{ ...item, location: '' }] }).success);
  assert(!orderSchema.safeParse({ ...base, items: [{ ...item, is_locker: true }] }).success);
  assert(!orderSchema.safeParse({ ...base, service: 'food', items: [{ ...item, is_heavy: true }] }).success);
});
