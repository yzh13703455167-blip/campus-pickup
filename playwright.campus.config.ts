import {defineConfig,devices} from '@playwright/test';
const origin='http://127.0.0.1:3112';
export default defineConfig({
  testDir:'./tests/campus',workers:1,timeout:90000,reporter:'list',outputDir:'test-results-campus',
  use:{baseURL:origin,trace:'retain-on-failure',...devices['iPhone 13'],browserName:'webkit'},
  webServer:[
    {command:'npx tsx tests/support/supabase-fixture.ts',url:'http://127.0.0.1:54332/health',timeout:30000,env:{FIXTURE_PORT:'54332'}},
    {command:'npm run start -- --port 3112',url:origin,timeout:30000,env:{SUPABASE_URL:'http://127.0.0.1:54332',SUPABASE_SERVICE_ROLE_KEY:'test-server-key',APP_SECRET:'isolated-test-secret-32-characters-long',ADMIN_INITIAL_PASSWORD:'test-admin-password-123',ORDER_MODE:'test',LEGACY_SINGLE_SCHOOL:'0',DELIVERY_PREVIEW:'0'}},
  ],
});
