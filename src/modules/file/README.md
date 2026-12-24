# 文件管理与私有存储

## 文件中心上传策略

先执行迁移 `1814906215555`，再到「文件中心 → 存储设置 → 上传策略」设置本租户的大小与格式。默认 500 MiB，范围 1–1024 MiB。Office 的解析上限仍为 10 MiB。旧整文件接口仍限 10 MiB，且服从租户策略。上传格式和预览能力分别判定，文件不公开托管。

客户端通过 `GET /admin/file/asset/upload-policy` 获取策略，传入小写扩展名、字节数和 SHA-256 开始上传，按返回的片长与偏移续传。超过 10 MiB 使用 4 MiB 分片，其余使用 512 KiB。代理请求体限制需留出 multipart 开销。Redis 保存任务、摘要与并发名额，30 分钟无进度后失效。私有文件根目录下的 `.upload-parts` 保存临时内容，成功、取消、替换后清理，后台每五分钟清理修改时间超过 40 分钟的残留文件。多实例必须共享该目录，升级前请先完成旧版上传。

按 8 个租户内并发、32 个全局并发估算临时空间，并为最终文件副本和云端下载临时文件留出余量。配置存储配额，限制私有目录的访问。仅做格式、结构和完整性检查，不能代替恶意软件扫描。

## T68 使用说明

正式 AppModule 使用数据库文件目录，默认保存在本地私有目录。部署时先执行迁移 `1814906215530` 并同步菜单。业务租户在「文件中心」使用「文件管理」和「存储设置」。普通上传接受 JPEG、PNG、WebP、PDF，单文件上限 10 MiB。执行迁移 `1814906215554` 后，配套文件中心还可通过分片接口上传 DOCX、XLSX、PPTX。普通网页超链接、静态 SVG 基本图形和图表引用的一层 XLSX 工作簿经检查后可上传。内嵌工作簿共享外层的解压和条目预算。浏览器取得授权后在沙箱内预览 Office，不向第三方上传文档。HTML、CSS、JS 仅按 UTF-8 源码接收，私有存储，下载响应使用二进制附件和 nosniff，不在站内执行。表单与 CMS 的上传类型保持不变。预览和下载共用服务端鉴权下载接口。

- 按需分配列表、详情、下载、上传权限。`file:storage:info` 查看存储位置，`file:storage:update` 允许变更新上传文件的目的地，仅授予可信的租户管理员。
- 启用云存储前，在服务端安全配置并备份 `INTEGRATION_MASTER_KEY`。仅通过 HTTPS 提交云凭据。使用专用私有桶，限定对象前缀与必要的读写、失败清理权限。凭据只写，租户和配置版本绑定到密文，查询不回显。管理端不接受自定义 endpoint。
- 腾讯云 COS 填含 APPID 的桶名与地域（如 `ap-guangzhou`），按[腾讯云 S3 兼容方案](https://intl.cloud.tencent.com/zh/document/product/436/32537)使用已有 AWS SDK。阿里云 OSS 填地域（如 `oss-cn-hangzhou`），Amazon S3 填 AWS 地域（如 `us-east-1`）。保存会检查配置格式与版本，不验证实际云权限。上线前需使用独立测试桶核验上传、下载与禁止覆盖策略。
- 切换只影响后续上传。历史本地文件路径保持不变，云对象以 `tenants/<租户>/storage-<配置ID>/` 为前缀，读取时按原配置取文件。请保留历史配置、主密钥、云凭据和桶访问权限。切换配置不会迁移对象或更新已有配置的凭据。缺少原配置时读取失败。
- `test/file-storage.e2e-spec.ts` 使用隔离数据库与模拟云读写，覆盖加密存储、跨租户隔离、版本冲突和历史路径。

## T09 初始开发记录（以下为当时的状态）

本批在 `codex/T09-file-module`，已将已审 server main `679dbe7`（T03 全部及 T04）合入自己的独立分支。包含实际内容检测、本地/OSS/S3 适配器、鉴权前置 multipart 上传、私有附件下载与失败补偿；本轮补齐文件元数据实体、迁移和持久化接入口。**未注册到正式 AppModule，T09 整体仍在进行中**。

## 本轮：元数据持久化接入

- `FileAssetEntity extends BaseEntity`，新增 `file_asset`；文件名、类型、大小只读。对象名和 SHA256 不在可读字段白名单内，SQL 默认也不选出它们，不进入页面描述/分页/详情响应。
- `FileAssetService extends BaseService` 实现 `FileCatalog`。插入经 `transaction` / `insertRow`，身份与审计字段由 core 填写；查询用 `select(..., 'info')` 的租户与软删除范围，仅内部下载查询额外选择对象名和摘要。输入只取文件元数据白名单，不接受身份、编号或版本字段。
- `FileModule.register({ store, policy, catalog: 'database' })` 显式开启持久化，自动登记实体及只读 CRUD 控制器（`page`、`info`）；不开放通用新增/修改/删除。未选择数据库目录时保持原有未配置503或显式适配器行为。上传控制器已改为 `@AdminController('file/asset')`，符合 T04 启动检查。
- 新增元数据控制器也经过 `FileGuard`；没有正式 `FileAccess` 时仍默认401拒绝，不能因为注册了目录就免登录读列表。T05/T06 接入后才替换该临时边界，本轮没有自行实现或修改 core 的认证/权限。
- 迁移在 `src/database/migrations/1793923200000-CreateFileAsset.ts`，含基类列、软删除生成列及租户索引。**本轮只定义迁移，没有执行DDL**；等 T10 统一迁移入口登记后执行，不在模块启动时自动建表。
- `test/file.e2e-spec.ts` 补充独立测试库用例：真实目录持久化、上下文身份、公开响应裁剪、跨租户详情/下载与不存在一致、列表隔离、无通用写路由。它使用合成文件和测试认证/存储，不能代表真实认证或云存储已联调；本机尚未执行这组数据库用例。

本轮没有增加依赖。集中验证：新增7项元数据检查与既有20项文件检查通过（定向分批执行），类型、lint、构建和格式检查通过；导出正式 OpenAPI 无差异，因为尚未注册正式 AppModule。真实 MySQL/认证/云联调、正式配置、T06 权限及 T25 限流/幂等仍待后续完成。

## 已实现

- `file-type` 从文件实际内容识别类型，不信任客户端 MIME/扩展名。基础策略限制为 PNG/JPEG/WebP/PDF，文件中心的 Office 分片合并还须通过结构和解压量检查，单文件配置上限最大20 MiB；HTTP解析层和服务层都限制大小，下载流也限量。类型探测是签名识别，不是病毒扫描或完整文件格式校验。
- 系统生成 `tenants/<可信租户>/<UUID>.<检测到的扩展名>`，不使用客户端名称，不接受存储路径、URL、桶或 endpoint 入参。适配器逐一校验对象名；本地对象禁止覆盖、限制文件权限、拒绝目录链接与文件链接，必须放私有非静态目录。
- OSS/S3 使用官方 SDK，不自行实现签名；OSS 上传显式 private，两个适配器都禁止覆盖。S3 **必须**配置私有桶和 Block Public Access，IAM 仅授权指定桶/前缀；本批没有访问真实云或验证你的云权限。SDK客户端由管理员配置，并应设置网络超时和有限重试，不能从用户请求创建客户端。
- Guard 在 multipart 解析器前执行，默认拒绝。下载先查询有范围约束的元数据，再二次检查对象租户前缀，跨租户/不存在同404，拒绝时不读取存储；下载检查大小和SHA256，强制 attachment / application/octet-stream / nosniff / private,no-store，不生成公网直链。
- 对象写入后元数据保存失败会清理刚写的对象；清理失败只写固定维护提示，不把SDK错误/凭据/文件内容写日志。对象存储与SQL不构成同一个事务：进程崩溃仍可能留下孤立对象，正式接入需维护清理任务，不能把补偿描述为完全原子。

### S3 兼容性要求

S3 适配器通过 `PutObject` 的 `IfNoneMatch: '*'` 条件写入防止覆盖。部署到兼容 S3 的服务前，必须确认该服务和版本支持此条件；不支持时上传会失败，不会降级为允许覆盖的无条件写入。本批只验证了 SDK 命令参数，未验证真实云服务兼容性。

上传目前整份缓存在内存中，单文件最多20 MiB；全局请求体上限与上传并发限制待 T25 统一接入。

## 待接入的正式接口

`FileModule.register` 可在装配时传入存储和策略；不读 process.env，不新增绕过启动校验的环境变量。

- `FileAccess.current('upload'|'read')`：由 T05/T06 的 core 适配器每次核对后台会话、当前组织和 `file:asset:upload` / `file:asset:read`，返回可信租户/用户（字符串编号）。默认 DenyFileAccess 返回401，不能用未验证JWT或请求体身份代替。
- `FileCatalog.ready/insert/find`：本轮已提供 BaseService 数据库实现，见上文显式 `catalog: 'database'` 选项；未配置目录仍返回503。没有生产内存替身或默认租户回退。
- T25：统一上传限流、幂等入口和维护任务；T09 不另开跳过这些要求的通道。
- 正式配置接 AppConfigService + 启动校验，AppModule 注册、正式 OpenAPI 导出和 T12 生成客户端；按部署规定将上传内容放独立存储域/私有桶，不作为后台同源可执行静态资源。

上述接入完成前不开放正式接口、不标记整体验收通过。本轮已定义实体和迁移，尚未执行建表或操作真实用户数据。不能用测试中的内存 Catalog 作为正式实现。

## 独立测试应用中的接口契约

| 路径                            | 请求                                | 结果                                                                            |
| ------------------------------- | ----------------------------------- | ------------------------------------------------------------------------------- |
| POST /admin/file/asset/upload   | multipart/form-data，仅 `file` 一项 | `{code:1000,data:{id,name,mime,bytes},message}`，不返回对象key/原名称/云SDK URL |
| POST /admin/file/asset/download | `{id:string}`，其他字段拒绝         | 原始二进制附件；错误仍是统一中文响应                                            |

OpenAPI 带 operationId、multipart binary、下载binary响应及 `x-permission`。真实认证尚未装配，此处是后端可测试契约，不表示正式应用已开放或通过联调。导出正式 admin.json 没有这些端点是因为模块未注册；没有把测试接口混进正式客户端。

## 依赖与验证

新增运行依赖 `file-type`（内容识别）、`@aws-sdk/client-s3`、`ali-oss`（官方云SDK）；开发类型 `@types/ali-oss`、`@types/multer`（云客户端和Nest上传参数类型），不自写识别或签名逻辑。参考 [Nest上传](https://docs.nestjs.com/techniques/file-upload)、[file-type](https://github.com/sindresorhus/file-type)、[AWS SDK](https://docs.aws.amazon.com/sdk-for-javascript/v3/developer-guide/getting-started-nodejs.html)、[OSS SDK](https://github.com/ali-sdk/ali-oss)。

`file.spec.ts` 的20项新增测试：内容识别/拒绝脚本与截断/大小/路径，本地读写/覆盖/链接边界，两个云SDK命令替身，真实 Nest HTTP 上传与下载、跨租户404且不读存储、额外字段/超大文件、元数据失败清理、OpenAPI、未配认证401/未配Catalog503。加既有46项，共66项。HTTP测试仅用合成文件/内存Catalog，云SDK不联网；这不能替代真实租户数据库隔离和云访问策略验收。

本机 lint/类型/66测试/build/格式/OpenAPI 导出通过；本地真实 MySQL/Redis e2e 未跑，正式 Catalog 与认证装配后的数据库端到端测试仍必须补齐。生产依赖审计结果见 TASKS 交接，不将未运行的云/数据库验证说成通过。
