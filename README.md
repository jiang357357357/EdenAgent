<div align="center">

# Eden Agent

**为未说完的话，留一处相会的地方。**

[![CI](https://github.com/jiang357357357/EdenAgent/actions/workflows/ci.yml/badge.svg)](https://github.com/jiang357357357/EdenAgent/actions/workflows/ci.yml)
![TypeScript](https://img.shields.io/badge/TypeScript-host-3178c6?logo=typescript&logoColor=white)
![Node.js](https://img.shields.io/badge/Node.js-22.23.1-339933?logo=nodedotjs&logoColor=white)

**简体中文** · [English](README.en.md)

[快速开始](#快速开始) · [功能一览](#功能一览) · [项目结构](#项目结构) · [文档中心](文档/README.md)

</div>

> “要用皂荚木作一柜。”<br>
> “我要在那里与你相会。”
>
> ——[《出埃及记》25:10、25:22](https://zh.wikisource.org/zh-hans/聖經_(和合本)/出埃及記#第二十五章)，和合本节选。

Eden Agent 的灵感来自《蔚蓝档案》里的「什亭之匣」。

我们想让自己喜欢的角色住进电脑里。平时写代码，她可以待在桌面一角。碰到查了半天也没找到原因的 bug，就把项目文件夹打开，叫她一起看看。

## 功能一览

### 今天谁来值日？

你可以给每个角色单独设置档案、声线和模型。想换套衣服，打开「值日生」就能试穿。静态立绘、Spine 和 Live2D 都能移动、缩放和左右翻转。

收起聊天窗口后，还可以把她留在桌面上当桌宠。配置好语音服务，就能直接开口和她说话，也能听她念出回复。

### 一起工作

> 这份自检报告每次都得翻到最后才知道哪里没通过。帮我把失败的项目放到最前面。

给这段会话选好工作区，她就可以查找生成报告的代码、修改文件、运行命令。打开生成的 HTML，左边是源码，右边是预览，改完就能看效果。

![工作区分栏显示一份示例自检报告的 HTML 源码和预览](docs/assets/workspace-editor.png)

任务多的时候，可以让几个子智能体分头处理。切到别的窗口后，从原子岛也能看进度、停止当前任务。需要她操作电脑时，可以用桌面控制。

### 记忆与日记

我们希望下次打开聊天窗口时，你不用再从自我介绍开始。

比如你习惯用哪种编程语言，这类偏好可以存进长期记忆。想回头看看那天聊了什么，可以翻日记，也可以打开原来的会话接着聊。怕自己忘了的事，先记在备忘里。配置好调度服务和通知渠道后，还能安排提醒和自醒。

会话和长期记忆保存在本机。使用云端模型或外部服务时，相应请求会发给服务提供方。

### 扩展与共享

你可以安装技能和插件，也可以通过 MCP 接入工具，或用连接器接入其他消息平台。

Eden Agent 可以发现局域网里的共享资料库，配对后就能接收文件。自己发布资料库需要安装 SharedWorkspace 扩展包。

## 项目结构

| 源码 | 职责 |
| --- | --- |
| [EdenAgentFrontend](https://github.com/jiang357357357/EdenAgentFrontend) | React 与 Vite 界面、Electron 窗口和桌面桥接 |
| [EdenAgentServer](https://github.com/jiang357357357/EdenAgentServer) | TypeScript 与 Node.js 宿主、JSON-RPC、工具执行和数据持久化 |
| [共享包](packages) · [工程脚本](Script/Project) | 公共代码、开发启动和构建工具 |

## 快速开始

从源码运行需要 **Node.js 22.23.1、npm 和 Git**。前后端都依赖主仓库的共享包和脚本，克隆时请带上子模块。

```sh
git clone --recurse-submodules https://github.com/jiang357357357/EdenAgent.git
cd EdenAgent
npm ci
npm --prefix frontend ci
```

首次克隆后，从 `.monconfig.example` 创建本机 `.monconfig`：

<details>
<summary>Windows PowerShell</summary>

```powershell
if (-not (Test-Path .monconfig)) { Copy-Item .monconfig.example .monconfig }
```

</details>

<details>
<summary>Linux / macOS shell</summary>

```sh
test -e .monconfig || cp .monconfig.example .monconfig
```

</details>

选择一个世界，配置好模型后启动。

| 世界 | 默认端口 | 准备工作 |
| --- | --- | --- |
| 尘世 | `40093` | 配置服务商，在本地选择模型或设置 `EDEN_AGENT_MODEL=provider/model` |
| 伊甸园 | `40092` | 连接 Mon Core，完成认证并绑定角色或导演模型 |

```sh
npm run dev
```

开发 Web 默认地址为 `http://127.0.0.1:40091`。进入刚配置的世界，新建会话并确认有可用模型。

## 项目文档

- [开发与运行](文档/开发与运行.md)：运行结构、模型与数据、脚本、扩展和执行策略。
- [文档目录](文档/README.md)：设计说明、操作手册与历史参考。
- [实施跟踪](文档/技术/Eden%20Agent%20TS%20迁移实施跟踪.md)：实际验证结果与未完成项。
- [贡献指南](CONTRIBUTING.md) · [版本记录](CHANGELOG.md) · [安全策略](SECURITY.md)。

## 使用与授权

终端、插件、技能、MCP 和连接器当前使用系统账户权限本机执行，OS 沙箱处于暂停状态；工具审批、超时和取消仍然生效。双世界分别保存进程与数据，本机执行不提供两个世界之间的 OS 文件或网络隔离。

源码依据 [PolyForm Noncommercial 1.0.0](LICENSE) 提供非商业使用，商业使用须取得[单独书面授权](COMMERCIAL-LICENSE.md)。这是一项源代码公开项目，并非 OSI 定义的开源许可。许可历史见 [LICENSING.md](LICENSING.md)。

本项目与《蔚蓝档案》官方无关联。第三方角色，以及 Spine、Live2D、声线、模型等资源不包含在本项目软件授权中；代码仓库不附带角色二进制资源。资源说明见[第三方声明](THIRD-PARTY-NOTICES.md)。
