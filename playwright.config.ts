import { defineConfig, devices } from '@playwright/test';
export default defineConfig({
  testDir:'./tests/e2e',fullyParallel:false,workers:1,timeout:60000,
  reporter:'list',
  use:{baseURL:'http://127.0.0.1:3100',trace:'retain-on-failure'},
  projects:[
    {name:'mobile-chromium',testIgnore:'**/compatibility.spec.ts',use:{...devices['iPhone 13'],browserName:'chromium'}},
    {name:'wechat-android',testMatch:'**/compatibility.spec.ts',dependencies:['mobile-chromium'],use:{...devices['Pixel 7'],browserName:'chromium',userAgent:'Mozilla/5.0 (Linux; Android 13; Pixel 7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/112.0.0.0 Mobile Safari/537.36 MicroMessenger/8.0.49 NetType/WIFI Language/zh_CN'}},
    {name:'wechat-ios',testMatch:'**/compatibility.spec.ts',dependencies:['mobile-chromium'],use:{...devices['iPhone 13'],browserName:'webkit',userAgent:'Mozilla/5.0 (iPhone; CPU iPhone OS 17_6 like Mac OS X) AppleWebKit/605.1.15 Mobile/15E148 MicroMessenger/8.0.49 NetType/WIFI Language/zh_CN'}},
    {name:'safari-ios',testMatch:'**/compatibility.spec.ts',dependencies:['mobile-chromium'],use:{...devices['iPhone 13'],browserName:'webkit'}},
  ],
  webServer:[
    {command:'npx tsx tests/support/supabase-fixture.ts',url:'http://127.0.0.1:54329/health',reuseExistingServer:false,timeout:30000},
    {command:'npm run start -- --port 3100',url:'http://127.0.0.1:3100',reuseExistingServer:false,timeout:30000,env:{SUPABASE_URL:'http://127.0.0.1:54329',SUPABASE_SERVICE_ROLE_KEY:'test-server-key',APP_SECRET:'isolated-test-secret-32-characters-long',ADMIN_INITIAL_PASSWORD:'test-admin-password-123',LEGACY_SINGLE_SCHOOL:'1'}},
  ],
});
