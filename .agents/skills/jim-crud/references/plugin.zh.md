# 业务插件

平台管理 → 插件管理。先读 read_guide 的 plugin 主题。无须在宿主预登记模块源码。平台信任清单 JIM_PLUGINS 只放公钥引用和允许的插件 ID。仅信任熟悉的签发人。

1. 在开发环境的 server 构建后运行 `pnpm jim plugin create fulfillment ./my-plugin`，或在代码生成器从普通单表规格导出 plugin.json。导出只转换字段，原表数据、约束和权限不迁移。敏感字段或依赖复杂授权时停止。
2. inspect_plugin 的 manifest 只传公开声明，先删掉脚本和文件引用。核对 /plugin/fulfillment/order、plugin-fulfillment:order:page 及各动作权限。工具不读文件、不执行、不验签、不授权。严禁给模型私钥、签名包或业务数据。
3. 开发者在本机执行 `pnpm jim plugin check ./my-plugin/plugin.json`，审核后执行 `pnpm jim plugin build ./my-plugin/plugin.json ./orders.json`。可选 validateFile 和 pageFile 对应同目录 order.validate.js、order.page.js。另行测试运行效果。
4. 签发人离线签发 .jim，平台管理员上传、安装并启用。模型不得代签或执行生命周期操作。用测试账号查改 QA-001，验证只读角色和跨租户拒绝、升级和回滚后数据保留。写入结果不明先核实。
