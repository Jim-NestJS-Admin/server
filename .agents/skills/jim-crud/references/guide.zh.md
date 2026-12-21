# 业务模块开发
## approval 单据审批
在代码生成的「选项」中开启业务单据审批。主表保留必填布尔字段 enabled、组织范围和软删除。reviewFields 选择 1–20 个必要的公开字段。单张明细表的 reviewLines.fields 应列出不重复、非空、公开的字段。
非金额单据选择 1–20 项，省略 quantity 和 unitPrice。设备巡检示例 jim://codegen/examples/inspection 使用 item 和 result。总目录安装时在 server 运行 `pnpm jim plan ../.agents/skills/jim-crud/references/inspection.json --approval`。使用 server 自带副本时，把下文所有 `../.agents/` 换成 `.agents/`。两份不一致时只使用当前技能旁的规格。
可选演示，导出时加 --with-examples。用 jim://codegen/examples/receiving 规划两行采购。查看 document.pricing，按分复算并保存送审快照。供应商归属要在事务中校验，核准后入库须另外按租户和单据去重。用 node examples/delivery/check.mjs 演练中断与回执。
核价单据选择 3–20 项，必须同时选中并映射整数 quantity 与两位小数金额 unitPrice。参考 jim://codegen/examples/supply。服务器计算行小计和总额。两类明细均禁止自审，驳回重提后应核对两次送审快照。
## generator 生成与安装

要查看英文步骤，在 `pnpm codegen` 的预览和写入命令中加 `--lang en`。完整开发 MCP 的 `preview_spec` 和 `write_spec` 传 `"lang": "en"`。省略时用中文。预览和写入沿用同一规格，文件变动后须重新预览并核对指纹。
默认用 jim://codegen/examples/resource 或 pnpm jim plan .agents/skills/jim-crud/references/resource.json。skipped 或 failed 非空时，先检查 written，保留手工修改再预览。
先 module_dependencies 查看依赖，例如 member 需要 cms。用 inspect_module 或 pnpm jim plan spec.json 核对 installation.steps。--approval 只附加接入建议，生成审批需要显式设置 reviewFields。离线工具不会读取数据库。
核对本机开发库与生成目录，设置 NODE_ENV=development、CODEGEN_ENABLED=true，去掉 --offline 并重连，再用 validate_spec 和 preview_spec 复核差异。仅经确认后将同一规格和指纹交给 write_spec。登记模块、迁移、菜单、导航与双语文案，更新 OpenAPI 和客户端。迁移执行和权限变更需独立授权。
写入后核对生成的 .jim.json，通过 preview_module_sync 和 pnpm jim sync 检查整批影响，确认后使用 pnpm jim sync --apply DIGEST。没有声明的旧模块才先调用 preview_install，再从 server 运行 pnpm jim install spec.json。核对摘要及三个登记文件后，才用相同参数加 --apply <digest>。--requires area/item 声明其他已安装组件，--disable 停用且保留数据。重建前后端再重启。数据库迁移、菜单同步和授权独立确认。
## verification 检查与验收
运行 project_doctor 和 audit_module。audit_module 未就绪时返回 isError=true，查看 ready 和缺项。grants 只传权限码。run_checks 会执行受信任项目的固定脚本，先确认项目来源。缺少运行证据时不能声称已上线。测试审批权限、撤权、失败回滚、并发、桌面和窄屏。业务 MCP 和开发工具不共享访问令牌。

升级存量模块。用 plan_upgrade 或 pnpm jim upgrade before.json after.json 比较主子表和权限。附 preview_spec 的结果文件 --preview preview.json，遇到 skip-modified、删除、权限或回填冲突先暂停。获准写入后重新预览，加 --check 验证全部 unchanged，再做 audit_module、授权后的 run_checks 及实际页面验收。先 --disable 再 --uninstall，每次重新预览并核对摘要。保留源码和业务数据，单独检查权限。

本机完整初始化使用独立 BOOTSTRAP_PASSWORD 或 jim init --setup。先核对 project_doctor 的 bootstrap 状态。仅在使用专用测试库的一次性项目启用 JIM_INSPECTION_E2E=1 验证巡检审批。

以下路径按总目录安装编写。使用 server 自带技能时把 `../.agents/` 换成 `.agents/`。从 `../.agents/skills/jim-crud/references/inspection.json` 复制一份 `inspection-v2.json`。仅在主表 `fields` 末尾追加下列字段，保留旧版规格。

```json
{"property":"location","column":"location","type":"string","label":"巡检地点","length":80,"nullable":true}
```

在 server 构建后执行以下只读对照。离线开发 MCP 的 `plan_upgrade` 接收两份 JSON 对象作为 `before`、`after`，并传入 `versions` 的 `from` 和 `to`。两端应返回相同的摘要、`minimumBump=minor`、`add:equipment_inspection.location` 和 `databaseChanged=false`。

```sh
pnpm jim upgrade ../.agents/skills/jim-crud/references/inspection.json inspection-v2.json --from 1.0.0 --to 1.1.0
node dist/scripts/codegen-mcp.js --offline
```

用完整开发 MCP 的 `preview_spec` 核对实际文件。出现 `skip-modified` 时先备份、人工合并或将定制移到扩展文件。核对 SQL 后，仅将 `spec` 和完整的文件清单（`files[].key`、`files[].action`）保存到本机 `preview.json`，不保存写入令牌。给上面的 CLI 升级命令追加 `--preview preview.json`，或将该对象作为 `plan_upgrade` 的 `preview` 参数。核对 `compatibility`。`migrationOrder` 只列出本次预览的迁移，可能只有 Update。

获准写入后，在 server 运行 `pnpm jim audit inspection-v2.json --approval`，核对完整的 `migrations` 清单依次为 CreateEquipmentInspection、CreateEquipmentLine、UpdateEquipmentInspection。审查 `pnpm jim sync` 的登记差异，再用当次摘要确认。重新预览并更新 `preview.json` 后，在升级命令上加 `--check`。生成器不执行迁移。文件全部 unchanged 仍须单独查迁移记录和旧数据。

**回退前**先验证旧代码能否在新表结构上运行。代码可以单独回退时保留已生效的迁移和新增列。恢复数据前要有已验证可还原的备份，处理迁移后的新增数据。不要直接执行会丢失新列数据的 down。

### 巡检连续升级与迁移历史

保留三份完整规格。V2 在主表追加可空字符串 `location`（长度 80，巡检地点）。V3 复制 V2，在 `children[0].fields` 末尾追加下面一列。核对中文与英文显示为「巡检备注」和「Remark」。

```json
{"property":"remark","column":"remark","type":"string","label":"巡检备注","length":120,"nullable":true}
```

分两次执行升级。每次先检查手改和生成差异，获准后再登记、构建和执行版本化迁移。用 `pnpm jim audit v3.json --approval` 核对本模块登记的迁移文件。未传 `--grants` 时，`checks.package` 为 `null`，即使登记完整也可能退出 1。单独核对 `checks.migrations` 和每条迁移的 `registered`，再逐项排除其他阻塞项，才能判定模块是否就绪。把已登记的完整文件名按时间戳顺序放入 `history.json` 的 `registered` 数组（含 `.ts`），把数据库迁移表中**仅本模块**的类名按实际执行顺序放入 `applied` 数组。分别保留主表和明细的 Create、主表和明细的 Update。不要把预计执行顺序当成实测历史。

```sh
pnpm jim upgrade v2.json v3.json --from 1.1.0 --to 1.2.0 --preview preview.json --history history.json --check
```

开发 MCP 的 `plan_upgrade` 传入相同的 `before`、`after`、`versions`、`preview`、`history` 和 `check: true`。两端应返回同一摘要。离线检查只核对所传清单。缺少历史时不能证明数据库已升级。若历史顺序分叉，先核实实际表结构和迁移记录。待执行文件见 `remainingMigrations`。重跑前确认没有部分生效的 DDL，禁止直接补写记录或覆盖手改文件。停用后再恢复应保留声明格式。

在专用副本上验证重复执行无变化、旧单据和审批快照不变、新列默认空和新值可写。备份后在另一空副本恢复，对照主表、明细、快照和迁移记录，并用旧版字段读取。代码回退前单独核对兼容性。

### 核对新增列与迁移记录

在导出项目的 server 中构建后执行。第一条命令未传 `--grants`，可能返回 1。继续前核实生成了当前模块的有效审计 JSON，逐项检查 `checks`。

```sh
node dist/scripts/jim.js audit v3.json --approval > audit.json
node dist/scripts/jim.js upgrade v2.json v3.json --history history.json --audit audit.json > report.json
```

在 `history.json` 的 `registered`、`applied` 旁可增加 `observed` 数组。每个新增列写一项，迁移文件名以本次登记为准。例中从 V2 到 V3 只新增明细备注。

```json
{
  "table": "equipment_line",
  "column": "remark",
  "migration": "1866886546296-UpdateEquipmentLine-48378d3b48.ts",
  "actual": { "type": "varchar(120)", "nullable": true }
}
```

仅在专用副本核对 `information_schema.columns` 的 `COLUMN_TYPE` 和 `IS_NULLABLE`。确定表存在而列不存在时传 `actual: null`。未查库时省略整个 `observed`。同时跨两版比较还要列出主表 location。开发 MCP 的 `plan_upgrade` 接收相同的 `history`、`audit` 对象。在向导的预览步骤展开“核对升级报告”，粘贴 CLI 的 JSON 或 MCP 的结构化报告，不含凭据和写入令牌。

- `grants_unknown` 表示缺少套餐授权材料。用授权清单重新审计，另验角色及字段权限。
- `registration`、`diverged` 分别提示登记或顺序异常。先核对真实文件、模块登记及数据库历史。
- `pending` 提示尚未记账。若同时出现 `schema` 或 `blocked`，停止重放。列已存在但没有执行记录时会出现 `schema:unrecorded`。保留现场，在另一空副本恢复上个版本的备份，用版本化迁移续跑，重复执行应无新增。用旧版构建读取原单据、明细和审批快照并比对。
- 新生成的增量迁移在第一条变更前核对所有待新增列。发现任一列已存在就停止，先核对备份和记账情况。旧迁移仍按原有逻辑执行。
- 离线比较仅检查提供的材料。即使 `valid` 为真也不代表可发布。工具不会改库、补写迁移记录或授予权限。

### 升级报告与执行前检查

用同一份目标规格生成预览，再将完整预览、登记历史与审计结果传给 `jim upgrade before.json after.json --preview preview.json --history history.json --audit audit.json`。开发 MCP 的 `plan_upgrade` 对应参数为 `before`、`after`、`preview`、`history`、`audit`。请在本机保管完整预览，其中包含写入确认值。

`diagnostics.version=3` 的 `target` 与 `preview` 分别为目标规格和预览指纹的摘要。向导仅在安全上下文中计算摘要。模块相同也要核对当前规格与最新预览。旧版报告、预览变化或缺少审计、历史和本次必需的观测时，请更新材料。报告不能证明实际库、授权或应用已就绪。

`jim upgrade` 和开发 MCP 的 `plan_upgrade` 共用 v3 报告。分别查看 `evidence.columns` 和 `evidence.indexes`。仅改标题或标签时两项均为 `not_applicable`。新增列使用 `history.observed`。增删唯一索引使用 `history.indexes`，每项填写登记文件名 `migration`、表名 `table`、列名 `column` 和 `actual`。索引不存在填 `null`，存在时提供 `{"unique":true,"columns":["tenant_id","code","active_guard"]}`，将 code 换成实际列名。混合变更同时提供两组材料。`missing` 需补证，`conflict` 停止重放，`verified` 仅说明所交材料一致。改列、增删唯一约束仍需人工审查。

新生成的增量迁移先在同一数据库连接申请表级命名锁，再核对结构和有效记录的重复值。锁仅协调遵守同一约定的执行者。执行前暂停其他写入，单独备份并演练恢复。若 DDL 已生效但未记账，暂停重放，核对审批快照、迁移表和备份。

新生成的增量迁移在第一条 DDL 前读取一次表结构，核对待新增列、待改列原定义、待建索引及待删索引的名称、列顺序和唯一性。发现差异后停止，核实登记与执行顺序，从独立备份恢复并验证旧单据、审批快照后再续跑。不要修改既有迁移或补造执行记录。预检无法回滚 MySQL DDL，也无法排除检查后的并发结构变化。

Docker 交付先运行 pnpm jim deployment 或开发 MCP inspect_deployment。它们仅检查 deploy/stack 下的本地输入。请勿发送凭据。初始化与升级分开，记录容器启动、HTTPS 和独立备份恢复的实测结果。

从客户档案练习字段权限。规格在 server/.agents/skills/jim-crud/references/customer.json，若安装在项目根目录，改从 ../.agents/skills 读取。先运行 pnpm jim plan 对照 code、name、phone、enabled。电话默认 masked，不加入搜索或精确过滤。只给普通角色 page 和 info，分别验证列表、详情、搜索和导出。两个租户可用同一编号，管理员导出不得含另一租户数据。撤权后用原页面及原令牌再验。先完成套餐、角色及会话刷新。
