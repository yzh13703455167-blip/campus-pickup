import {test,expect,type APIRequestContext} from '@playwright/test';
import {randomUUID} from 'node:crypto';
const origin='http://127.0.0.1:3112';
const post=(ctx:APIRequestContext,path:string,data:object)=>ctx.post(path,{headers:{origin},data});

test('配送员用初始密码登录后可独立改密，其他设备及旧密码失效',async({page,playwright})=>{
  const context=()=>playwright.request.newContext({baseURL:origin});
  const admin=await context(), secondDevice=await context(), anonymous=await context();
  const suffix=randomUUID().slice(0,8);
  const username='test-'+suffix, initial='initial-pass-123', next='private-pass-456';
  const url='/api/courier/password';
  try{
    expect((await post(admin,'/api/admin/login',{password:'test-admin-password-123'})).ok()).toBe(true);
    const school=await post(admin,'/api/admin/schools',{name:'改密测试学校'+suffix});
    expect(school.ok()).toBe(true);
    const added=await post(admin,'/api/admin/couriers',{school_id:(await school.json()).id,building:'1',username,name:'改密测试配送员',password:initial,enabled:true});
    expect(added.ok()).toBe(true);
    expect(await added.json()).not.toHaveProperty('password_hash');
    const credentials={username,password:initial};
    expect((await post(secondDevice,'/api/courier/login',credentials)).ok()).toBe(true);
    expect((await post(anonymous,url,{current_password:initial,new_password:next})).status()).toBe(401);
    await page.goto('/courier');
    await page.getByLabel('登录账号').fill(username);
    await page.getByLabel('密码',{exact:true}).fill(initial);
    await page.getByRole('button',{name:'登录配送工作台'}).click();
    await page.getByRole('button',{name:'修改密码'}).click();
    expect((await post(page.request,url,{current_password:initial,new_password:initial})).status()).toBe(400);
    await page.getByLabel('当前密码',{exact:true}).fill('wrong-password');
    await page.getByLabel('新密码',{exact:true}).fill(next);
    const confirmation=page.getByLabel('确认新密码',{exact:true});
    await confirmation.fill('different-password');
    const submit=page.getByRole('button',{name:'保存新密码'});
    await submit.click();
    await expect(page.getByText('两次输入的新密码不一致。')).toBeVisible();
    await confirmation.fill(next);
    await submit.click();
    await expect(page.getByText('当前密码不正确。')).toBeVisible();
    await page.getByLabel('当前密码',{exact:true}).fill(initial);
    await submit.click();
    await expect(page.getByText('密码已修改，请用新密码重新登录。')).toBeVisible();
    expect((await secondDevice.get('/api/courier/session')).status()).toBe(401);
    expect((await post(anonymous,'/api/courier/login',credentials)).status()).toBe(401);
    await page.getByLabel('登录账号').fill(username);
    await page.getByLabel('密码',{exact:true}).fill(next);
    await page.getByRole('button',{name:'登录配送工作台'}).click();
    await expect(page.getByRole('heading',{name:'改密测试配送员 的工作台'})).toBeVisible();
    const list=await (await admin.get('/api/admin/couriers')).json();
    const courier=list.couriers.find((c:{username:string})=>c.username===username);
    expect(courier).toBeDefined();
    expect(courier).not.toHaveProperty('password_hash');
    expect(courier).not.toHaveProperty('password');
  }finally{
    await Promise.all([admin.dispose(),secondDevice.dispose(),anonymous.dispose()]);
  }
});
