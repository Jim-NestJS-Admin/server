# Nuxt 4 会员页示例

把 `app/pages/member.vue` 复制进已有 Nuxt 项目，在该项目执行 `pnpm add altcha-lib@2.8.0`。在 Nuxt 的 runtimeConfig.public 声明 memberTenant 和 memberClient 两个字符串。每个部署分别设置 NUXT_PUBLIC_MEMBER_TENANT 与 NUXT_PUBLIC_MEMBER_CLIENT，例如 default 与 au，或 default 与 sg。两项都是公开编码。

网站必须使用 HTTPS。在同一个域名下将 /web/member/ 反向代理到 Nest，保留真实 Origin、Cookie 与 Set-Cookie。不要用客户端输入指定上游。不要缓存会员请求、把 cookie 或请求正文写入日志。后台「会员管理 → 登录设置」创建网站入口，选择相同域名，填写短信凭证后启用。可选微信网站应用的回调路径为 /member/wechat/callback。

示例仅演示短信登录、微信回调、页面重新加载时刷新、查看本人和退出。正式站点需替换协议入口及文案，处理 60 秒重发倒计时，按需实现多标签页互斥刷新。当前示例会真实请求短信服务，不要使用生产凭证测试。

## 仅会员可读的帮助页

`private-help.ts` 放在服务端，绑定专用站点、入口与独立分发密钥。示例要求站点和入口同编码，域名和租户必须与该入口一致。只把 `GET /private/help/:locale` 和 `GET /private/help/:locale/media/:id` 映射到 `privateHelp(config, authorization, locale, id)`，正文请求省略 id。逐次检查会话，保留 no-store，异常时拒绝访问。该站不能再提供公用分发代理。分发凭据本身能读发布内容，不能交给浏览器。

Keep the helper and the dedicated CMS credential on the server. Bind one trusted tenant, origin, client and matching site per deployment. Pass the member Authorization header on every request, including PNG downloads. Clear rendered content and object URLs on logout. Never expose a public proxy for the same site.
