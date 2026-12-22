<div align="center">

# Eden Agent Documentation

Design decisions, operations, extension protocols, and acceptance material

[简体中文](README.md) · **English** · [Back to project home](../README.en.md)

</div>

> [!NOTE]
> The project README and this index are maintained in both Chinese and English. Most in-depth design documents currently remain in Chinese; the summaries below help English readers identify the relevant source material.

## Getting started and publishing

| Document | Purpose | Language |
| --- | --- | --- |
| [Development and runtime (current TS host)](开发与运行.md) | Current architecture, source entry points, models, data, extensions and execution policy | Chinese |
| [Suggested learning order](学习/顺序.md) | Recommended path through the source and architecture | Chinese |
| [GitHub publishing checklist](PUBLISHING.md) | Credential, license, asset, and test checks before a public release | Chinese |

## Architecture and boundaries

| Document | Purpose | Language |
| --- | --- | --- |
| [TypeScript host and pi implementation plan](技术/Eden%20Agent%20TypeScript%20宿主与%20pi%20实现方案.md) | Proposed migration: TS host, pi adapter, agent-authored plugins, data recovery, and phased acceptance; implementation in progress | Chinese |
| [TypeScript engineering rules](技术/Eden%20Agent%20TypeScript%20工程约束.md) | Approved directory boundaries, file-size limits, and CI checks | Chinese |
| [TS migration tracker](技术/Eden%20Agent%20TS%20迁移实施跟踪.md) | Long-term milestones, verification evidence, and remaining work | Chinese |
| [Shared QQ group session design](技术/Eden%20Agent%20QQ%20群聊共享会话设计.md) | One Agent history per group, per-input execution identity, incremental messages, approvals, and legacy transition. Implemented, with verification scope in section 12 | Chinese |
| [Frontend and Electron/Core boundary](技术/Eden%20Agent%20前端与%20Electron-Core%20职责边界说明.md) | Responsibilities of the desktop shell, renderer, and Server | Chinese |

## Extensions and connectors

| Document | Purpose | Language |
| --- | --- | --- |
| [Unified plugin system](技术/Eden%20Agent%20统一插件系统.md) | Unified model for plugins, skills, workers, MCP, and permissions | Chinese |
| [DSH native plugin compatibility design](技术/Eden%20Agent%20DSH%20原生插件兼容设计.md) | Cordis plugin loading, bridges, permission boundaries, and phased acceptance; not yet implemented | Chinese |
| [Installable connector protocol and package format](技术/Eden%20Agent%20可安装连接器协议与包格式.md) | Connector packages, worker protocol, and trust model | Chinese |

## Acceptance and utilities

| Document | Purpose | Language |
| --- | --- | --- |
| [Background-removal pipeline](技术/去背景流程_先远程裁剪再绿转透明.md) | Processing order for transparent character art | Chinese |

## Implementation guides

- [Tools and skills on demand](技术/Eden%20Agent%20工具与技能按需加载.md)
- [Built-in tool naming](技术/Eden%20Agent%20内置工具命名规范.md)
- [Agent UI extensions](技术/智能体前端扩展.md)
- [Eden extension platform API 2](技术/Eden%20扩展平台%20API%202.md)
- [Extension verification with live models](技术/Eden%20扩展真实模型验收.md)
- [Embedded workspace browser](技术/Eden%20Agent%20工作台内嵌浏览器设计.md)
- [Process diagnostics](技术/运行时进程资源与故障诊断.md)
- [Frontend color guidelines](技术/Eden%20Agent%20前端全局配色规范.md)

## Historical archive

These documents cover earlier desktop and Rust implementations, including retired game connectors. For current startup instructions see [Development and runtime](开发与运行.md).

| Document | Historical scope | Language |
| --- | --- | --- |
| [Rust operations and recovery runbook](历史归档/Eden%20Agent%20Rust%20运行与故障恢复手册.md) | Build, startup, health checks, and failure recovery | Chinese |
| [Long-term all-Rust server architecture](历史归档/Eden%20Agent%20全%20Rust%20服务端长期架构方案.md) | Structure and dependency direction of the single-process Rust Server | Chinese |
| [All-Rust migration record](历史归档/Eden%20Agent%20全%20Rust%20迁移执行清单.md) | Historical switch from the Python host/sidecar to Rust | Chinese |
| [Complete capability migration plan](历史归档/Eden%20Agent%20全%20Rust%20完整功能迁移计划.md) | Product-capability migration status and external prerequisites | Chinese |
| [`eden-agent-app` module boundary](历史归档/Eden%20Agent%20eden-agent-app%20运行时模块边界.md) | Session runtime and application orchestration responsibilities | Chinese |
| [`eden-agent-provider` module boundary](历史归档/Eden%20Agent%20eden-agent-provider%20模块边界与拆分说明.md) | Model-provider adapter responsibilities | Chinese |
| [Hearts of Iron IV observer connector](历史归档/Eden%20Agent%20Hearts%20of%20Iron%20IV%20观察连接器.md) | Read-only HOI4 log-observation path | Chinese |
| [Victoria 3 observer mode](历史归档/Eden%20Agent%20Victoria%203%20观察模式.md) | Victoria 3 snapshots, probes, and permission boundaries | Chinese |
| [Archived-behavior acceptance matrix](历史归档/Eden%20Agent%20归档行为验收矩阵.md) | Maps legacy behavior to coverage in the Rust architecture | Chinese |
| [Real external acceptance runbook](历史归档/Eden%20Agent%20真实外部验收手册.md) | Safe acceptance steps that require real external services | Chinese |
| [Tauri desktop boundary](历史归档/Eden%20Agent%20前端与%20Tauri-Core%20职责边界说明.md) | Former desktop shell | Chinese |

## Maintenance rules

- Add every new document to both the Chinese and English indexes.
- Use titles that identify the decision or subsystem; avoid time-sensitive labels such as “final version.”
- Procedures with real external side effects must state permissions, safety prerequisites, and rollback behavior.
- Never place API keys, tokens, passwords, or personal paths in documentation, examples, or screenshots.
