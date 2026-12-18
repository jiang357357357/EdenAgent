# Eden Agent 工作台内嵌浏览器设计

在桌面工作台里打开网页，让用户边看对话边操作网页。在用户分享标签后，Agent 读取和操作同一个页面。网页使用 EDEN 随 Electron 提供的 Chromium，工作台继续使用现有的标签、分栏和主题。

## 界面和操作

- 点击工作台顶栏「命令」旁的「浏览器」，在当前编辑组创建浏览器标签。「命令 → 打开网页」和对话链接的「在工作台打开」也能创建标签。用户可以用现有的分栏和标签移动操作，把网页放到对话旁。
- 浏览器标签复用工作台的标题栏和关闭按钮。标签内容上方只有后退、前进、刷新或停止、地址栏和「更多」。地址栏显示跳转后的实际地址。加载、断网、证书错误和渲染崩溃的反馈放在网页区域。更多菜单提供复制地址、系统浏览器打开，以及面向当前对话的共享操作。
- 新标签页自动聚焦地址栏，下方显示当前工作台最近访问的六个网站。访问记录仅在当前窗口内存中保留站点地址，按账号、世界和工作区隔离。地址栏底边显示网页加载状态。
- 用户可以打开公开网站和本机开发页。无协议的普通域名默认使用 HTTPS，`localhost` 和回环 IP 默认使用 HTTP，显式地址保持原协议。浏览器标签按窗口存活，切换标签或分栏移动时保留页面、滚动位置和导航历史。站点存储在同一 EDEN 账号和世界下跨重启保留，登录时效由站点决定。
- 标签分享后，在地址栏旁显示「已共享」和「接管」操作。点击「接管」后撤销该页的 Agent 访问并取消待执行操作，用户可以在当前网页登录或填写验证信息。点击「继续共享」后，Agent 从新的页面快照继续。关闭标签、退出当前账号或切换世界会结束共享。

```text
Eden  工作台   命令   浏览器   扩展   队列
┌───────────────────┬─────────────────────────────────┐
│ 对话              │ 开发预览                     ×   │
│                   │ ←  →  ↻  http://localhost:5173 ⋯ │
│                   ├─────────────────────────────────┤
│                   │                                 │
│                   │             实际网页             │
└───────────────────┴─────────────────────────────────┘
```

界面入口接入现有命令注册，浏览器作为新的工作台文档类型进入现有编辑组。桌面桥报告可用时注册入口。工作台布局按账号、世界和工作区保存常规标签与编辑组。首版浏览器标签和当前地址随主窗口生命周期管理。 [工作台文档类型](../../frontend/web/src/components/workbench/workbench-state.ts) · [命令注册](../../frontend/web/src/components/workbench/workbench-commands.ts) · [布局保存](../../frontend/web/src/components/workbench/use-workbench.ts)

## 桌面进程和网页视图

| 组件 | 职责 |
| --- | --- |
| React 工作台 | 管理标签归属、分栏、地址栏、焦点和遮挡。按网页区域测量的矩形提交布局。|
| Electron 主进程 | 创建和销毁 `WebContentsView`，保存实时标签状态，处理导航和网页权限。按主窗口与标签 ID 校验每次调用。|
| Agent Server | 在会话权限内发现共享标签，审批并转发浏览器请求，处理取消、超时和结果。|

Electron 在现有主窗口的 `contentView` 挂载每个网页视图。React 上报内容区坐标、可见状态和布局序号，主进程根据窗口内容区和渲染缩放校正矩形。标签移动、分隔条拖动、最大化和 DPI 变化更新同一个视图的边界。按编辑组显示活跃视图。命令菜单、弹窗和跨区域拖拽遮挡网页时先隐藏对应的原生视图，结束后按最新布局恢复。关闭标签、主渲染器重载或窗口关闭时回收其网页实例。切换账号或世界时，先撤销旧共享并关闭旧视图。崩溃后的「重新加载」为同一标签创建新实例。 [Electron WebContentsView](https://www.electronjs.org/docs/latest/api/web-contents-view) · [原生视图布局](https://www.electronjs.org/docs/latest/api/view#viewsetboundsbounds-options) · [OpenCode 的窗口挂载与布局](https://github.com/anomalyco/opencode/blob/3df2df71600cfc0ed64ffbd9fca06e710debc066/packages/desktop/src/main/plugin/embeds.ts#L174)

网页使用按 EDEN 账号和运行世界命名的独立持久分区。主进程按照受信任的当前身份选择分区，外部网页使用 Chromium 的沙箱和上下文隔离。工作台的 preload、EDEN 凭据和内部协议留在受信任的应用界面。浏览器导航支持 HTTP(S)，隔离分区按实际配置隔离 Agent、Core 和桌面辅助服务的受保护端点。证书验证走 Electron 默认规则。受信任的主窗口才能发起浏览器 IPC，按操作分别验证参数和标签归属。 [桌面桥](../../frontend/desktop/src/preload.cjs) · [Electron 会话分区](https://www.electronjs.org/docs/latest/api/session#sessionfrompartitionpartition-options) · [Electron IPC 安全](https://www.electronjs.org/docs/latest/tutorial/security#17-validate-the-sender-of-all-ipc-messages)

## Agent 使用同一张页面

```mermaid
flowchart LR
    UI["工作台标签和地址栏"] <-->|桌面 IPC| Desktop["Electron 主进程"]
    Desktop <-->|原生视图与网页操作| Page["WebContentsView"]
    Server["当前世界的 Agent Server"] <-->|已认证的桌面连接| Desktop
```

1. 用户从浏览器标签的「更多」选择「共享给当前对话」。共享绑定桌面窗口、EDEN 账号、运行世界、对话和标签，并以当前站点源为授权范围。Agent 可根据对话请求发起打开网页，沿用现有权限流程，主进程在该对话所在窗口创建工作台标签。用户批准打开时可同时授权该站点的共享。
2. Agent Server 按当前账号、会话和角色策略筛选共享标签。模型按 `tabId` 选择页面，先读取结构化快照。页面正文、截图和元素引用沿用已有文本与 Blob 结果通路，工具说明与网页结果区分。工具读取阶段覆盖共享列表、查看页面和截图。交互阶段增加导航、点击、滚动和处理普通输入。
3. Electron 复用现有主进程 RPC 的账号和世界连接方式，在受管本地 `/rpc` 建立浏览器专用连接。请求与取消通知定向到拥有标签的连接。响应按请求 ID 及当前连接校验，在独立于对话执行的通路处理。共用协议由 `packages/api` 定义，桌面只接收有限的浏览器操作。 [现有主进程 RPC](../../frontend/desktop/src/processes/realm-rpc.cjs) · [RPC 契约](../../packages/api/src/rpc-methods.ts) · [OpenCode 的服务端到桌面连接](https://github.com/anomalyco/opencode/blob/3df2df71600cfc0ed64ffbd9fca06e710debc066/packages/plugin-browser/README.md#L60)
4. 主进程使用当前标签的 Chromium 调试接口获取页面状态并执行结构化操作。每张标签的 Agent 操作串行。导航、接管、取消或网页实例更换时，旧操作与元素引用失效。遇到不同站点源，网页正常显示，Agent 访问等待用户重新共享。用户接管时，停止向模型转发页面数据。恢复后读取新快照，密码框值和站点凭据留在浏览器内。 [Electron Debugger](https://www.electronjs.org/docs/latest/api/debugger)

现有 `browser_inspect` 继续用于服务器侧的一次性页面检查。工作台工具取得的是用户明确共享的桌面标签，工具列表和失败提示按当前连接状态更新。桌面断开或 Agent Server 重启时，未完成请求以明确状态结束，用户仍能手动浏览，恢复共享后再执行新请求。遇到可能已经生效的点击或提交，等待重新核对页面，避免重放。 [现有 browser_inspect](../../Server/src/modules/browser/tools.ts) · [Agent 工具装配](../../Server/src/bootstrap/services.ts)

## 实施顺序和验收

| 阶段 | 交付 | 验收 |
| --- | --- | --- |
| 1 桌面浏览 | 工作台标签、原生网页、导航和独立站点存储 | 在打包的 EDEN 桌面端打开 HTTPS 网站和本机开发页。在真实双栏里切换、移动和关闭网页，检查弹窗、快捷键、焦点及 125% 和 150% 缩放。用带持久登录的测试站点验证跨重启恢复和账号、世界隔离。|
| 2 共享和读取 | 桌面连接、会话授权、页面快照和截图 | 用户操作网页后，Agent 能看到同一页面的变化。未共享的其他标签和对话无法访问。测试关闭标签、跨站导航、重启与断线的回收行为。|
| 3 交互和接管 | Agent 打开及操作网页、用户接管与归还 | 在测试页面完成一次「Agent 打开、用户登录、Agent 继续」的闭环。验证接管时的取消和恢复后的新元素引用。让提交后、回执前的连接断开，核对页面状态并验证恢复流程避免重复提交。|

首阶段以 Windows 桌面端作为验收基线。需要浏览器扩展或独立弹窗协作的站点，可以从「更多」在系统浏览器打开。验收使用隔离账号和临时配置。
