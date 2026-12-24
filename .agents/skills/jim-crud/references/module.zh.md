# 独立 CRUD 模块

仅部署可信模块，主站和独立进程共用 MySQL、Redis 和授权。通过主站验证练习订单 QA-001 的增删改查和租户隔离。写入结果不明先核对。

在 server 规划 `pnpm jim plan .agents/skills/jim-crud/references/module.json` 或用 inspect_module + jim://codegen/examples/module (options.moduleEnabled=true)。生成、登记、迁移、授权各自确认。构建后先验证单机。

init、switch 先预览，运维核对后追加 `--apply DIGEST` 并替换为本次摘要。在主站设置 JIM_MODULES_CONFIG=.env.modules.json。不要分享清单、密钥或摘要。

1. `pnpm jim module init fulfillment-order fulfillment/order`
2. `pnpm jim module start fulfillment-order blue` （另开终端）
3. `pnpm jim module switch fulfillment-order remote`
4. 重启主站，验证接口，再执行 `pnpm jim module status fulfillment-order`
5. `pnpm jim module switch fulfillment-order local` 重启主站，确认后再停独立进程。

inspect_modules / preview_module_change 只读脱敏配置。local 状态仅检查磁盘构建，主站另验。
