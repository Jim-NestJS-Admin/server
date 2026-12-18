# 业务模块开发
## approval 单据审批
在代码生成的「选项」中开启业务单据审批。主表需有非空布尔字段 enabled，组织数据范围和软删除自动启用。只选择审批人确实需要的公开字段。主表 1–20 项，单张明细表 3–20 项。数量选整数，单价选两位小数金额。服务器重新计算行小计和总额，申请人不能审批自己的明细单据。
参考 jim://codegen/examples/supply。reviewFields 控制主表，reviewLines.fields 控制明细，quantity 与 unitPrice 必须同时被选中。驳回重提后核对两次送审快照。
## generator 生成与安装
先 module_dependencies 查看依赖，例如 member 需要 cms。用 inspect_module 或 pnpm jim plan spec.json 核对 installation.steps。--approval 只附加接入建议，生成审批需要显式设置 reviewFields。离线工具不会读取数据库。
用开发环境的 preview_spec 复核差异。仅经确认后将同一规格和指纹交给 write_spec。登记模块、迁移、菜单、导航与双语文案，更新 OpenAPI 和客户端。迁移执行和权限变更需独立授权。
写入后先调用 preview_install，再从 server 运行 pnpm jim install spec.json。核对摘要及三个登记文件后，才用相同参数加 --apply <digest>。--requires area/item 声明其他已安装组件，--disable 停用且保留数据。重建前后端再重启。数据库迁移、菜单同步和授权独立确认。
## verification 检查与验收
运行 project_doctor 和 audit_module。audit_module 未就绪时返回 isError=true，查看 ready 和缺项。grants 只传权限码。run_checks 会执行受信任项目的固定脚本，先确认项目来源。缺少运行证据时不能声称已上线。测试审批权限、撤权、失败回滚、并发、桌面和窄屏。业务 MCP 和开发工具不共享访问令牌。

升级存量模块。用 plan_upgrade 或 pnpm jim upgrade before.json after.json 比较主子表和权限。附 preview_spec 的结果文件 --preview preview.json，遇到 skip-modified、删除、权限或回填冲突先暂停。获准写入后重新预览，加 --check 验证全部 unchanged，再做 audit_module、授权后的 run_checks 及实际页面验收。先 --disable 再 --uninstall，每次重新预览并核对摘要。保留源码和业务数据，单独检查权限。
