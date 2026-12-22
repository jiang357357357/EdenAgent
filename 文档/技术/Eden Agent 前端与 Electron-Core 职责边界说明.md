# Eden Agent 前端与 Electron/Core 职责边界

桌面端使用 Electron 和 React。伊甸园与尘世分别由独立的 TypeScript/Node 服务进程承载。本文描述本机桌面链路，手机网关和远程接入另行配置。

## 请求路径

```text
React 界面 ── preload IPC ── Electron 桌面窗口、目录选择、媒体捕获
  ├─ /rpc、Blob ── 伊甸园 Agent Server :40092 ── Mon Core :40011
  └─ /rpc、Blob ── 尘世 Agent Server   :40093
```

| 组件 | 负责的工作 | 排查入口 |
| --- | --- | --- |
| React | 展示会话、发起请求、处理流式事件，使用所选世界的连接 | [前端源码](../../frontend/web/src/) |
| Electron | 管理桌面窗口，通过受限 IPC 暴露桌面操作 | [开发与运行](../开发与运行.md) |
| Agent Server | 校验连接和会话，组织角色与运行资料，管理工具、审批、模型调用和会话持久化 | [服务端](../../Server/src/)、[运行时适配](../../packages/runtime-pi/src/) |
| Mon Core | 提供伊甸园业务数据与设备服务。Agent 通过已验证的连接访问 | [Agent 侧业务适配](../../Server/src/modules/mon/) |

## 启动和隔离

运行 `npm run dev` 时，启动器检查两个世界已有的服务。工作区、世界、版本和令牌匹配时复用服务，只启动缺失的进程。退出时保留原先由 MonPM 管理的服务。开发 Web 端口默认是 `40091`，上图为默认服务端口，实际值以启动配置为准。

两个世界分别维护能力令牌、数据库、Blob 和模型配置。开发数据默认位于 `Data/realms/mon` 与 `Data/realms/local`。用户选择同一个工作区时，两边仍可能操作同一批文件。

## 连接失败时

1. 核对当前世界、端口和进程归属。端口被占用不代表目标服务可用。
2. 核对客户端与服务端的[协议定义](../../packages/api/src/rpc.ts)。当前 WebSocket 子协议为 `eden-agent-rpc-v3`。[握手入口](../../Server/src/transport/websocket/upgrade.ts)检查子协议与能力令牌，携带 Origin 时还检查允许列表。
3. 如果会话可用但伊甸园业务失败，单独检查 Core 连接、角色身份和操作权限。诊断记录中不要复制令牌或模型密钥。
