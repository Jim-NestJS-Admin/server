# 独立计算服务

只拆分可重算的纯计算。认证和写操作留在主站。用 warehouse:parcel:calculate 权限测试 quantity=3、unitValue=125，期望 total=375。

在 server 规划 `pnpm jim plan .agents/skills/jim-crud/references/service.json` 或用 inspect_module + jim://codegen/examples/service (options.serviceEnabled=true)。生成、登记、迁移、授权各自确认。构建后先验证单机。

init、switch 先预览，运维核对后追加 `--apply DIGEST` 并替换为本次摘要。在主站设置 JIM_SERVICES_CONFIG=.env.services.json。不要分享清单、密钥或摘要。

1. `pnpm jim service init warehouse-parcel warehouse/warehouse-parcel`
2. `pnpm jim service start warehouse-parcel blue` （另开终端）
3. `pnpm jim service switch warehouse-parcel remote`
4. 重启主站，验证接口，再执行 `pnpm jim service status warehouse-parcel`
5. `pnpm jim service switch warehouse-parcel local` 重启主站，确认后再停独立进程。

inspect_services / preview_service_change 只读脱敏配置。local 状态仅检查磁盘构建，主站另验。
