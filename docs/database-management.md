# EDEN 数据库管理与离线恢复

## 数据归属

迁移前的源码环境有一份 Core 库、一份 Os 库、两份 Mon 账号库和一份 Local 库。只读查询 sqlite_schema 得到以下表名清单，不含 sqlite_ 系统表。合并后 Core 另有 semantic_tasks 和 eden_browser_task_store，旧 Os 任务库不再参与运行。

| 存储 | 每库表数 | 归属与入口 |
|---|---:|---|
| Data/Core/DB/SQLite/db.sqlite3 | 114 | 共享业务数据、账号、角色、跨会话记忆。workspace-account.ts 定位，upgrade_core_database.mjs 升级 |
| Data/Os/DB/SQLite/monos_db.sqlite3 | 1 | 浏览器兼容任务。openOsDatabase 管理结构，SemanticMemos 处理读写 |
| realms/local/eden-agent.db | 166 | Local 独立运行时，EdenDatabase 管理结构 |
| realms/mon/accounts/账号目录/storage/eden-agent.db | 166 | 按来源和用户标识隔离。account.json、目录摘要和 realm_meta 共同确定归属 |

[数据库表与调用候选清单](database-table-inventory.csv) 合并应用库中同名表，记录 281 行。扫描 Server/src 与 packages/store/src 中 TypeScript 的静态 SQL 关键字，路径相对于 Agent。53 行未匹配直接调用。动态 SQL、外部调用和历史迁移需单独核对，候选路径可能包含注释或历史转换器。空白不表示可以删除。

### 备忘与记忆

- semantic_tasks 由 modules/os/tools.ts 提供兼容操作。新建时写入 user/browser，不能从该标记推导出 EDEN 用户。合并仅改变存储文件，保留任务 ID 和主体。其他主体的记录随表保留，浏览器工具不能按 ID 读写它们。
- Core 的 user_memo 由 modules/os/core-memos.ts 和 identity-reminders.ts 按用户访问。memory_memo 由 modules/memories/shared-bank.ts 等访问，存在可见性过滤。
- 账号库的 memos 由 modules/memos/repository.ts 管理，并有通知、投递和重试记录。不能仅凭标题或时间将其与另外两类记录去重。迁移前需要确定来源、目标账号、旧 ID 对应关系、触发状态和投递去重规则。
- 账号库的 memories 与共享记忆具有不同的访问范围。当前保留独立 schema 和版本历史。

## 角色和记忆的业务入口

角色摘要、详情和模型绑定共用 characters/selection.ts。当前角色必须属于已认证账号。当前选择失效时按默认角色、创建时间倒序、角色 ID 倒序回退。显式指定的角色不可用时返回未找到，不回退到其他角色。

| 调用方 | 入口 | 数据范围 |
|---|---|---|
| 记忆宇宙 | /api/memories/ 及详情、标签、归档、恢复接口 | 当前账号拥有的角色，限定 character 范围 |
| 人工审核 | /api/memories/bank/角色编号/ | 角色共享记忆、待确认提案和置顶操作 |
| 单人应用聊天 | MonClient.characterMemory | 本机经 NativeCatalog 进入共享记忆服务，远程部署沿用原接口 |
| 私有记忆 | MemoryScopes 和 MemoryRepository | 当前账号库内的角色范围 |

角色共享记忆的修改与召回均使用 memory_memo。桌面管理可以查看归档记录，模型只接收有效且未过期的记录。管理端删除沿用遗忘记录流程。共享记忆的修订冲突返回 409，人工审核操作不下放给模型。

普通对话的召回与工具读写共用活动输入的参与者和渠道判断。异步等待后重新核对角色与共享资格。共享与私有记忆的文本完全相同时，提示词只展示一次，保留两边原有记录和编号。QQ 群聊不读取角色私有记忆。

验收可运行 Server/tests/integration/memories/character-service.test.ts 和 recall-policy.test.ts。前者使用独立的临时 SQLite 文件及随机回环端口，通过真实 HTTP 接口写入，再由本机智能体入口召回。

## 离线工具

在 Agent 目录执行。需要 Node 24 和工程依赖。使用前停止对应的 Mon、Local 及其他写入进程。工具尝试持有已有 realm 的进程锁，无法阻止其他直接写库的程序。仅支持下表中的标准本地路径，使用自定义数据库地址、远程服务或目录链接时，不能依靠此命令覆盖这些额外数据。

| 模式 | realms 相对工作区根路径 |
|---|---|
| source | Agent/Data/realms |
| portable | Data/Agent/realms |

以下为示例，目标必须是源目录之外尚未存在的绝对路径，父目录已存在。快照包含业务与账号数据，应保存在受控目录。仅从可信快照恢复。

```powershell
npm run db:offline -- audit source E:\EDEN
npm run db:offline -- snapshot source E:\EDEN E:\DB-Snapshot
npm run db:offline -- restore source E:\DB-Snapshot E:\DB-Restore
npm run db:offline -- upgrade-copy source E:\DB-Snapshot E:\DB-Upgrade
```

1. audit 校验完整性、外键、数据库类型及账号元数据，输出表名，不输出业务记录。
2. snapshot 使用 SQLite Backup API 收集标准 Core、存在的 Os、Local、旧 Mon 及账号库和账号元数据。全部通过检查后写入 database-snapshot.json。SHA-256 用于检测文件变化，不能证明来源可信。
3. restore 检查清单、文件数量、摘要和附属日志，再恢复到新目录，保留原数据库版本。
4. upgrade-copy 在新目录调用已有 Core 离线迁移、Agent 迁移和 Os 结构检查，再校验结果。失败时不替换源库。缺少最终清单的目标目录属于未完成的操作，不可用于接管业务。

## 合并旧 Os 任务库

使用已验证的离线快照创建独立候选目录。此操作包含 upgrade-copy 的版本升级步骤。不要直接指定正在运行的工作区作为输入。

```powershell
npm run db:offline -- consolidate-copy source E:\DB-Snapshot E:\DB-Consolidated
```

工具只读附加旧任务库，在 Core 副本的事务中复制 20 个字段和自增序列，双向比较记录，再提交版本 1 标记。失败时回滚该事务，不发布最终清单。输入快照保持原样。已合并的目标可再次作为输入，重复执行不会重复导入。缺少可信来源、未知表或字段、双库并存、迁移标记异常均需先核查。

标准便携包首次初始化且不存在旧任务库时自动启用这两张表。独立源码环境新建空库可向 init_core_database.mjs 的绝对目标路径后追加 --browser-tasks。旧安装继续使用原文件，运行时不自动迁移。自定义路径或外部部署需先单独确认实际数据来源。

合并后的宿主经 IdentityStore 访问 Core 表，浏览器任务操作不写入 user_memo 或账号库 memos，不重新入队。合并后的业务库和原独立任务库同时可见时，宿主拒绝启动该任务存储。候选验收时保持原安装独立，使用新宿主及匹配配置；不要将合并库单独覆盖进旧目录。旧宿主不识别合并标记。切换后若已有新写入，禁止直接退回旧快照，以免丢失新任务。

这些命令只处理数据库和 account.json。媒体、附件、工作区、向量、模型、机器配置及 DLC 数据须另外保全。恢复副本不自动切换线上目录。现行安装器与正式拉取后的离线迁移流程仍然有效。

## 验证

```powershell
node --import tsx --test Script/Project/database-offline.test.mjs Script/Project/browser-tasks.test.mjs Script/Project/business-schema.test.mjs
```

测试使用系统临时目录和合成数据，覆盖两种布局、运行锁、账号身份、库类型、摘要异常、拒绝覆盖和历史 schema 升级。
