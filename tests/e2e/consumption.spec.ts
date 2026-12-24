import {test,expect,Page} from '@playwright/test';
const initial={site_name:'校园代取',is_open:true,weather:'sunny',sunny_price:200,rainy_price:300,payment_path:null,updated_at:'2026-11-16T00:00:00Z',is_test_mode:true};
async function setup(page:Page){
  const counts={overview:0,settings:0,patch:0,legacy:0};let fail=0;let settings={...initial};
  await page.clock.install({time:new Date('2026-11-16T10:00:00Z')});
  await page.clock.pauseAt(new Date('2026-11-16T10:00:01Z'));
  await page.route('**/api/**',async route=>{
    const req=route.request();const url=new URL(req.url());let body:unknown={ok:true},status=200;
    if(url.pathname==='/api/admin/overview'){
      counts.overview++;
      if(fail){status=fail;body={error:'测试服务暂不可用'};}
      else{
        const income={day:{amount:0,count:0},week:{amount:0,count:0},month:{amount:0,count:0},total:{amount:0,count:0},as_of:'2026-11-16T10:00:00Z',timezone:'Asia/Shanghai',is_test_mode:true};
        body={orders:[],total:0,page:0,pageSize:20,settings,revision:'unchanged',...(url.searchParams.get('since')==='unchanged'?{}:{stats:{income,buildings:[],updated_at:new Date().toISOString()}})};
      }
    }else if(url.pathname==='/api/settings'){counts.settings++;body=settings;}
    else if(url.pathname==='/api/admin/settings'){counts.patch++;settings={...settings,...req.postDataJSON(),updated_at:new Date().toISOString()};body=settings;}
    else if(url.pathname==='/api/schools')body={schools:[],required:false};
    else if(url.pathname==='/api/profile')body={profile:{name:'省心同学',building:'2号楼',room:'502',phone:'13800138000'},phone:'13800138000',draft:{}};
    else if(['/api/admin/orders','/api/admin/income','/api/admin/order-buildings'].includes(url.pathname))counts.legacy++;
    await route.fulfill({status,contentType:'application/json',body:JSON.stringify(body)});
  });
  return {counts,fail:(status:number)=>{fail=status;}};
}
const advance=async(page:Page,ms:number)=>{await page.clock.fastForward(ms);await page.waitForTimeout(80);};
async function visibility(page:Page,hidden:boolean){await page.evaluate(value=>{Object.defineProperty(document,'visibilityState',{configurable:true,get:()=>value?'hidden':'visible'});document.dispatchEvent(new Event('visibilitychange'));},hidden);}

test('订单仅在打开、回前台或手动操作时更新，没有接单监控和定时请求',async({page})=>{
  const {counts}=await setup(page);await page.goto('/admin');
  await expect.poll(()=>counts.overview).toBe(1);
  await expect(page.getByText('接单监控')).toHaveCount(0);
  await advance(page,600000);expect(counts).toEqual({overview:1,settings:0,patch:0,legacy:0});
  await page.getByRole('button',{name:'刷新订单',exact:true}).click();await expect.poll(()=>counts.overview).toBe(2);
  await visibility(page,true);await advance(page,300000);expect(counts.overview).toBe(2);
  await visibility(page,false);await expect.poll(()=>counts.overview).toBe(3);
  await page.evaluate(()=>window.dispatchEvent(new Event('focus')));await page.waitForTimeout(100);
  expect(counts.overview).toBe(3);
  await expect(page.getByTestId('income-total')).toHaveText('¥ 0');
  await page.getByRole('button',{name:'网站设置',exact:true}).click();await expect.poll(()=>counts.settings).toBe(1);
  const beforeSettings=counts.overview;await advance(page,600000);expect(counts.overview).toBe(beforeSettings);
  await page.getByLabel('外卖晴天价格（元 / 单）').fill('3.5');await page.getByRole('button',{name:'保存设置',exact:true}).click();
  await expect(page.getByText(/设置已保存/)).toBeVisible();expect(counts.patch).toBe(1);expect(counts.settings).toBe(1);
  await page.getByRole('button',{name:'订单管理',exact:true}).click();await expect.poll(()=>counts.overview).toBe(beforeSettings+1);
  await page.setViewportSize({width:320,height:844});expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBe(true);
});

test('读取失败不定时重试，手动刷新收到 401 后退出',async({page})=>{
  const fixture=await setup(page);await page.goto('/admin');await expect.poll(()=>fixture.counts.overview).toBe(1);
  fixture.fail(503);await page.getByRole('button',{name:'刷新订单',exact:true}).click();
  await expect(page.getByText('测试服务暂不可用')).toBeVisible();
  await advance(page,600000);expect(fixture.counts.overview).toBe(2);
  fixture.fail(401);await page.getByRole('button',{name:'刷新订单',exact:true}).click();
  await expect(page.getByRole('button',{name:'登录工作台'})).toBeVisible();
  await advance(page,600000);expect(fixture.counts.overview).toBe(3);
});

test('用户设置共享缓存60秒；前台切换防重复请求；资料页不定时刷新',async({page})=>{
  const {counts}=await setup(page);await page.goto('/');await expect(page.getByRole('heading',{name:/你好，省心同学/})).toBeVisible();
  expect(counts.settings).toBe(1);await advance(page,5000);expect(counts.settings).toBe(1);
  await page.evaluate(()=>{window.dispatchEvent(new Event('focus'));document.dispatchEvent(new Event('visibilitychange'));});await page.waitForTimeout(100);expect(counts.settings).toBe(1);
  await advance(page,55100);await expect.poll(()=>counts.settings).toBe(2);
  await page.getByRole('link',{name:'个人资料',exact:true}).click();await expect(page.getByRole('button',{name:'保存资料',exact:true})).toBeVisible();
  await advance(page,300000);expect(counts.settings).toBe(2);
  await page.getByRole('button',{name:'刷新营业与价格'}).click();await expect.poll(()=>counts.settings).toBe(3);
});

test('缓存旧价格被服务端拒绝后，强制取得新价供用户重新确认',async({page})=>{
  await setup(page);
  const old={...initial,payment_path:'test.jpg'};let newPrice=false,freshReads=0;
  await page.route('**/api/settings*',route=>{
    if(new URL(route.request().url()).searchParams.has('fresh'))freshReads++;
    return route.fulfill({contentType:'application/json',body:JSON.stringify({...old,sunny_price:newPrice?400:200,updated_at:newPrice?'2026-11-16T10:01:00Z':old.updated_at})});
  });
  await page.route('**/api/orders',route=>{newPrice=true;return route.fulfill({status:409,contentType:'application/json',body:JSON.stringify({error:'当前价格已更新，请确认新价格后再次提交。',code:'PRICE_CHANGED'})});});
  await page.goto('/');await page.getByRole('link',{name:/代取外卖/}).click();
  await expect(page.locator('.price-summary strong')).toHaveText('¥ 2');
  await page.getByRole('button',{name:'确认下单',exact:true}).click();
  await expect(page.getByText('当前价格已更新，请确认新价格后再次提交。')).toBeVisible();
  await expect(page.locator('.price-summary strong')).toHaveText('¥ 4');expect(freshReads).toBe(1);
  await expect(page.getByRole('button',{name:'确认下单',exact:true})).toBeEnabled();
});
