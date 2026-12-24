import { test, expect } from '@playwright/test';
import { readFile } from 'node:fs/promises';
const id = '11111111-1111-4111-8111-111111111111';
const profile = { name:'付款同学',phone:'13800138000',building:'2号楼',room:'503' };
const order = { ...profile,id,dorm:'2号楼503',service:'food',pickup_code:'8000',note:'',amount:200,weather:'sunny',status:'pending_payment',payment_confirmed_at:null,is_test:true,created_at:new Date().toISOString(),updated_at:new Date().toISOString(),items:[],price_breakdown:null };
const settings = { site_name:'校园代取',is_open:true,weather:'sunny',sunny_price:200,rainy_price:300,payment_path:'test.jpg',updated_at:'2026-11-16T12:00:00Z',is_test_mode:true };
test('生产默认配置不开放配送演示入口',async({request})=>{
  expect((await request.get('/preview/delivery')).status()).toBe(404);
});
async function prepare(page: import('@playwright/test').Page) {
  await page.route('**/api/session', r=>r.fulfill({json:{ok:true}}));
  await page.route('**/api/profile', r=>r.fulfill({json:{profile,phone:profile.phone,draft:profile}}));
  await page.route('**/api/settings*', r=>r.fulfill({json:settings}));
  await page.route(`**/api/orders/${id}`, r=>r.fulfill({json:order}));
}

test('收款码加载后，等待和页面切回不会刷新订单或替换图片', async ({page}) => {
  await page.clock.install();
  await prepare(page);
  const requests = { settings: 0, order: 0, image: 0 };
  page.on('request', req => {
    const url = new URL(req.url());
    if (url.pathname === '/api/settings') requests.settings++;
    if (url.pathname === `/api/orders/${id}`) requests.order++;
    if (url.pathname === '/api/payment-code') requests.image++;
  });
  // 只模拟营业设置的更新时间变化，并未替换二维码。
  await page.route('**/api/settings*', route => route.fulfill({json:{
    ...settings, updated_at: requests.settings > 1 ? '2026-11-16T13:00:00Z' : settings.updated_at,
  }}));
  const jpeg = await readFile('tests/support/sample.jpg');
  await page.route('**/api/payment-code?*', route => route.fulfill({contentType:'image/jpeg',body:jpeg}));
  await page.goto(`/pay/${id}`);
  const qr = page.locator('img.payment-image');
  await expect(qr).toBeVisible();
  const original = await qr.elementHandle();
  const source = await qr.getAttribute('src');
  await expect.poll(() => requests).toEqual({ settings: 0, order: 1, image: 1 });

  const visibility = (state: 'hidden' | 'visible') => page.evaluate(value => {
    Object.defineProperty(document, 'visibilityState', { configurable: true, value });
    document.dispatchEvent(new Event('visibilitychange'));
  }, state);
  await visibility('hidden');
  await page.clock.fastForward(120000);
  await visibility('visible');
  await page.evaluate(() => {
    window.dispatchEvent(new Event('focus'));
    window.dispatchEvent(new Event('online'));
  });
  // 让回前台触发的旧请求有机会完成，检查有没有偷偷更换节点和图片地址。
  await page.waitForTimeout(350);
  expect(requests).toEqual({ settings: 0, order: 1, image: 1 });
  expect(await original?.evaluate(img => img === document.querySelector('img.payment-image'))).toBe(true);
  expect(await qr.getAttribute('src')).toBe(source);
  expect(await qr.evaluate(img => {
    img.scrollIntoView({block:'center'});
    const rect = img.getBoundingClientRect();
    const event = new MouseEvent('contextmenu', {bubbles:true,cancelable:true});
    return document.elementFromPoint(rect.x+rect.width/2, rect.y+rect.height/2) === img && img.dispatchEvent(event);
  })).toBe(true);
});

test('付款保护：收款码延迟时不能提交；先确认再请求，取消不跳转',async({page})=>{
  await prepare(page);
  let release!:()=>void; const waiting = new Promise<void>(resolve=>{release=resolve;}); let payments=0;
  await page.route('**/api/payment-code?*',async r=>{await waiting;await r.fulfill({contentType:'image/jpeg',body:await readFile('tests/support/sample.jpg')});});
  await page.route(`**/api/orders/${id}/paid`, r=>{payments++;return r.fulfill({json:{...order,status:'pending_verification'}});});
  await page.route('**/api/orders?page=0',r=>r.fulfill({json:{orders:[{...order,status:'pending_verification'}],total:1}}));
  await page.goto(`/pay/${id}`);
  await expect(page.getByText('正在加载收款码…')).toBeVisible();
  await expect(page.getByRole('button',{name:'我已付款',exact:true})).toBeDisabled();
  await page.waitForTimeout(350); expect(payments).toBe(0); await expect(page).toHaveURL(/\/pay\//);
  release(); await expect(page.locator('.payment-image')).toBeVisible();
  await page.getByRole('button',{name:'我已付款',exact:true}).click();
  await expect(page.getByRole('dialog')).toContainText('¥2'); expect(payments).toBe(0);
  await page.getByRole('button',{name:'还未付款，返回收款码',exact:true}).click();
  await expect(page.getByRole('dialog')).toHaveCount(0); expect(payments).toBe(0); await expect(page).toHaveURL(/\/pay\//);
  await page.getByRole('button',{name:'我已付款',exact:true}).click();
  await page.getByRole('button',{name:'确认已付款',exact:true}).click();
  await expect(page).toHaveURL(/\/orders$/); expect(payments).toBe(1);
});

test('付款保护：图片失败保持禁用，重试加载成功才可确认',async({page})=>{
  await prepare(page);let reads=0;
  await page.route('**/api/payment-code?*', async r=>{reads++;if(reads===1)return r.fulfill({status:503,body:'unavailable'});return r.fulfill({contentType:'image/jpeg',body:await readFile('tests/support/sample.jpg')});});
  await page.goto(`/pay/${id}`);
  await expect(page.getByText('收款码加载失败，请重新加载后再付款。')).toBeVisible();
  await expect(page.getByRole('button',{name:'我已付款',exact:true})).toBeDisabled();
  await page.getByRole('button',{name:'重新加载收款码',exact:true}).click();
  await expect(page.locator('.payment-image')).toBeVisible();
  await expect(page.getByRole('button',{name:'我已付款',exact:true})).toBeEnabled();
  expect(reads).toBe(2);
});

test('付款保护：重新进入时等待重新读取图片；双击确认仅提交一次',async({page})=>{
  await prepare(page);let changed=false;let release!:()=>void;const waiting=new Promise<void>(resolve=>{release=resolve;});let payments=0;
  await page.route('**/api/payment-code?*',async r=>{if(changed)await waiting;await r.fulfill({contentType:'image/jpeg',body:await readFile('tests/support/sample.jpg')});});
  await page.route(`**/api/orders/${id}/paid`,async r=>{payments++;await page.waitForTimeout(150);return r.fulfill({status:503,json:{error:'模拟网络异常，请重试'}});});
  await page.goto(`/pay/${id}`);await expect(page.getByRole('button',{name:'我已付款',exact:true})).toBeEnabled();
  changed=true;await page.reload({waitUntil:'domcontentloaded'});
  await expect(page.getByText('正在加载收款码…')).toBeVisible();
  await expect(page.getByRole('button',{name:'我已付款',exact:true})).toBeDisabled();release();
  await expect(page.getByRole('button',{name:'我已付款',exact:true})).toBeEnabled();
  await page.getByRole('button',{name:'我已付款',exact:true}).click();
  await page.getByRole('button',{name:'确认已付款',exact:true}).evaluate((button:HTMLButtonElement)=>{button.click();button.click();});
  await expect(page.getByText('模拟网络异常，请重试')).toBeVisible();expect(payments).toBe(1);await expect(page).toHaveURL(/\/pay\//);
});
