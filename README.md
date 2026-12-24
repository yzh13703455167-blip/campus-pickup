# 校园代取

面向校园外卖和快递代取的移动网站。学生提交取件信息，配送员按服务范围接单，管理员维护校区、楼栋、价格和订单状态。

[访问线上站点](https://xiaoyuandaiqu.netlify.app/) · 线上站点可能使用较早版本。请在本地测试下单和付款流程。

## 三个入口

| 路径 | 功能 |
| --- | --- |
| `/` | 选择学校和楼栋、填取件信息、查看费用与订单进度 |
| `/courier` | 管理配送范围、查看任务、人工核实收款和更新配送状态 |
| `/admin` | 配置学校、配送员、营业状态及订单统计 |

## 本地体验

使用 Node.js 24 和 npm。下面的命令启用独立的界面演示，在浏览器打开 [配送工作台预览](http://127.0.0.1:3000/preview/delivery)。演示数据与线上服务隔离。

```sh
npm ci
DELIVERY_PREVIEW=1 npm run dev
```

如需测试完整流程，项目提供基于 PGlite 的临时数据库和 Playwright 测试。请在未连接生产服务的环境里运行。

```sh
npm test
npm run build
npx playwright install chromium webkit
npm run test:e2e
npx playwright test --config playwright.campus.config.ts
```

测试使用纯色图片模拟付款图片。仓库没有真实收款码、用户资料、订单数据或生产密钥。

## 自行配置后端

1. 准备独立的 Supabase 项目。空库先执行 [schema.sql](supabase/schema.sql)，再按文件名升序执行 [migrations](supabase/migrations) 下的 SQL。旧版升级脚本只供旧数据库使用。
2. 将 [.env.example](.env.example) 复制为 `.env.local`，填写自己的服务端凭据和管理员初始密码。用 `npm run secret` 生成 APP_SECRET。保留 `ORDER_MODE=test`。
3. 启动 `npm run dev`，从管理端配置学校和配送账号。请使用自己有权使用的图片，保留私有存储桶的访问限制。

**上线前请注意**，手机号入口没有短信验证。处理真实姓名、宿舍和取件码前，请先完善身份验证与访问控制。付款由人工核实，用户点击「已付款」不能证明实际到账。
