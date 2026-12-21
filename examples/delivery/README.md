# 从核准单到入库流水 / From approval to stock movements

用 Node 22.13+ 在 server 运行 `node examples/delivery/check.mjs`。使用内置的实验性 SQLite、临时目录和回环 HTTP 接收器。成功时单据有两行，渠道计数为 4 次尝试、4 次接收、3 次接受、3 次生效。脚本只验证合成输入。不会加载应用环境、创建生产库存表或向外发消息。

## 用独立工程的审批结果重跑

1. 导出含 supplier 的项目。按 `.agents/skills/jim-approval/references/receiving.json` 生成并登记模块。比较生成的 `src/modules/receiving/request.review.ts`，合入同目录示例文件 `request.review.ts.txt` 中的供应商检查。例子假定同租户共享启用供应商，单价由申请人填写并由审批人复核。存在供应商行权限或正式报价时要另行执行可见范围及价格校验。
2. 分别给申请人和两级审批人授权。录入 PEN 两件、PAD 三件，单价分别为 1.25、0.10。退回后改 PEN 为四件，再送审。查两次审批快照，合计依次为 2.80 和 5.30。
3. 从受信任的服务端会话读取租户、用户。准备两个已认证的 post 函数，分别指向隔离环境的两个 API，按相对 /admin/ 的路径调用并返回响应中的 data，拒绝响应直接抛错。在空的临时文件上调用下列代码。

```js
import { approvedSource, verifyStock } from './examples/delivery/replay.mjs'
const first = approvedSource(tenant, actor, postA)
const other = approvedSource(tenant, actor, postB)
await verifyStock(tempPath, first, other, { id, version, key: 'receive' })
```

每次重试都重新授权。流水按租户和原单唯一，拒绝另一核准版本，库存由流水汇总。样例在读取审批和写入本机账本之间没有分布式事务。正式入库需要独立权限、同事务锁定核准版本和供应商、可靠投递与业务审计。渠道样例只处理已核实的结果，未实现外部回调验签或真实渠道投递。

## Local exercise

Run `node examples/delivery/check.mjs` on Node 22.13+ with built-in experimental SQLite. The fixture uses synthetic data and a loopback receiver. For an exported project, merge the supplier checks from the template, approve the revised PEN and PAD quantities above, then supply two authenticated clients to the example. Expect one posting, two movements and seven units. A lost reply must never trigger an automatic resend. A real deployment needs separate posting permissions, transactional authorization and verified provider receipts.
