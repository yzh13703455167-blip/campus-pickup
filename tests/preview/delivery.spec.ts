import { test, expect } from '@playwright/test';
async function login(page: import('@playwright/test').Page) {
  await page.goto('/preview/delivery');
  await page.getByRole('button', { name: /填入演示账号/ }).click();
  await page.getByRole('button', { name: '登录工作台', exact: true }).click();
}
test('本地完整体验：登录、完成、核实后选择、60秒接单、70%收入、全部用户', async ({ page }) => {
  const apiRequests: string[] = []; const errors: string[] = [];
  page.on('request', r => { if (r.url().includes('/api/')) apiRequests.push(r.url()); });
  page.on('pageerror', e => errors.push(e.message));
  await login(page);
  await page.getByRole('switch', { name: '开启接单' }).click();
  await page.locator('[data-job="H125"]').getByRole('button', { name: '确认送达', exact: true }).click();
  await page.getByRole('dialog').getByRole('button', { name: '确认送达', exact: true }).click();
  await expect(page.locator('.dp-stats section').first()).toContainText('5.95');
  await page.getByRole('button', { name: '管理员端', exact: true }).click();
  const pending = page.locator('[data-job="H128"]');
  await expect(pending.getByRole('button', { name: '分发给配送员', exact: true })).toHaveCount(0);
  await pending.getByRole('button', { name: '确认收到付款', exact: true }).click();
  await expect(pending).toContainText('请选择配送方式');
  await pending.getByRole('button', { name: '自己配送', exact: true }).click();
  await expect(pending).toContainText('自己配送 · 确认送达');
  const parcel = page.locator('[data-job="H127"]');
  await parcel.getByRole('button', { name: '分发给配送员', exact: true }).click();
  await expect(parcel).toContainText('已分配给 张同学');
  await page.getByRole('button', { name: '配送员端', exact: true }).click();
  const task = page.locator('[data-job="H127"]');
  await expect(task).toContainText('60s');
  await task.getByRole('button', { name: '确认接单', exact: true }).click();
  await expect(task).toContainText('3-2-1689'); await expect(task).toContainText('8-6-2150');
  await task.getByRole('button', { name: '确认送达', exact: true }).click();
  await page.getByRole('dialog').getByRole('button', { name: '确认送达', exact: true }).click();
  await page.getByRole('button', { name: '我的收入', exact: true }).first().click();
  await expect(page.locator('.dp-income-hero')).toContainText('8.40');
  await page.getByRole('button', { name: '管理员端', exact: true }).click();
  await page.getByRole('button', { name: '全部用户', exact: true }).first().click();
  await expect(page.getByRole('heading', { name: '吴同学', exact: true })).toBeVisible();
  const visitor = page.locator('.dp-user-card').filter({ hasText: '吴同学' });
  await expect(visitor).toContainText('0 单');
  await visitor.getByRole('button', { name: /历史订单/ }).click();
  await expect(page.getByRole('dialog', { name: '吴同学的历史订单' })).toContainText('还没有订单');
  await page.getByRole('button', { name: '关闭', exact: true }).click();
  await page.getByLabel('按校区筛选').selectOption('other');
  await expect(page.locator('.dp-user-card')).toHaveCount(2);
  await page.getByLabel('用户楼栋筛选').selectOption('3');
  await expect(page.locator('.dp-user-card')).toHaveCount(1);
  expect(apiRequests).toEqual([]); expect(errors).toEqual([]);
});

test('倒计时到期转派，不把已发出的旧确认当有效接单；无人覆盖保留队列', async ({ page }) => {
  await page.clock.install(); await login(page);
  await page.getByRole('button', { name: '管理员端', exact: true }).click();
  const pending = page.locator('[data-job="H128"]');
  await pending.getByRole('button', { name: '确认收到付款', exact: true }).click();
  await pending.getByRole('button', { name: '分发给配送员', exact: true }).click();
  await expect(pending).toContainText('已分配给 林同学');
  await page.clock.fastForward(61000);
  await expect(pending).toContainText('等待可用配送员');
  const remote = page.locator('[data-job="H126"]');
  await remote.getByRole('button', { name: '分发给配送员', exact: true }).click();
  await expect(remote).toContainText('等待可用配送员');
  await remote.getByRole('button', { name: '改为自己配送', exact: true }).click();
  await expect(remote).toContainText('自己配送 · 确认送达');
});

test('配送员申请先审核，再登录；手机、电脑布局不横向溢出，无空查', async ({ page }) => {
  await page.goto('/preview/delivery');
  await page.getByRole('button', { name: '申请加入', exact: true }).click();
  await page.getByLabel('姓名', { exact: true }).fill('新配送同学');
  await page.getByLabel('手机号', { exact: true }).fill('13900000099');
  await page.getByLabel('所在校区', { exact: true }).selectOption('other');
  await page.getByRole('button', { name: '提交加入申请', exact: true }).click();
  await page.getByRole('button', { name: '管理员端', exact: true }).click();
  await page.getByRole('button', { name: '配送员管理', exact: true }).first().click();
  const applicant = page.locator('.dp-rider-management').filter({ hasText: '新配送同学' });
  await expect(applicant).toContainText('待审核');
  await applicant.getByRole('button', { name: '通过审核', exact: true }).click();
  await expect(applicant.getByRole('button', { name: '通过审核', exact: true })).toHaveCount(0);
  await page.getByRole('button', { name: '配送员端', exact: true }).click();
  await page.getByLabel('手机号', { exact: true }).fill('13900000099');
  await page.getByLabel('密码', { exact: true }).fill('pickup123');
  await page.getByRole('button', { name: '登录工作台', exact: true }).click();
  await expect(page.getByRole('heading', { name: /你好，新配送同学/ })).toBeVisible();
  for (const width of [1440, 390, 320]) {
    await page.setViewportSize({ width, height: 900 });
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  }
  let requests = 0; page.on('request', r => { if (r.url().includes('/api/')) requests++; });
  await page.clock.install(); await page.clock.fastForward(10 * 60000);
  expect(requests).toBe(0);
});
