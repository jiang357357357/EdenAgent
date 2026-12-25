<div align="center">

# Eden Agent

**A place to meet again, with room for words left unfinished.**

[![CI](https://github.com/jiang357357357/EdenAgent/actions/workflows/ci.yml/badge.svg)](https://github.com/jiang357357357/EdenAgent/actions/workflows/ci.yml)
![TypeScript](https://img.shields.io/badge/TypeScript-host-3178c6?logo=typescript&logoColor=white)
![Node.js](https://img.shields.io/badge/Node.js-22.23.1-339933?logo=nodedotjs&logoColor=white)

[简体中文](README.md) · **English**

[Quick start](#quick-start) · [Features](#features) · [Architecture](#architecture) · [Documentation](文档/README.en.md)

</div>

> “And they shall make an ark of shittim wood…”<br>
> “And there I will meet with thee…”
>
> — [Exodus 25:10, 25:22](https://en.wikisource.org/wiki/Bible_(King_James)/Exodus), King James Version, excerpts.

The Shittim Chest in *Blue Archive* gave us the idea for Eden Agent.

We wanted a favorite character to have a place on our desktop. She can keep us company in the corner of the screen while we code. When we get stuck on a bug, we can open the project folder and ask her to take a look.

## Features

### Who’s on duty today?

Choose a character from the duty roster. Each character can have her own profile, voice and model. Pick an outfit, move the portrait around, zoom in or flip it to face the other way. These controls work with still images, Spine and Live2D.

She can stay on your desktop as a pet while the chat window is out of the way. Set up speech services to talk to her and hear her replies.

### Working together

> I keep scrolling to the bottom of this report to find out what went wrong. Can you put the failed checks first?

Choose a workspace for the conversation. She can find the code that generates the report, edit it and run commands. Open the resulting HTML file to see the source and the rendered page side by side.

![A sample diagnostic report with HTML source on the left and a preview on the right](docs/assets/workspace-editor.png)

You can split a larger job among several subagents. If you switch to another window, the desktop island lets you check progress or stop the task. Desktop controls let her interact with your computer.

### Memory and diary

We’d like you to be able to come back tomorrow without having to introduce yourself again.

You can save preferences in long-term memory, like which programming language you usually work in. Look back through the diary or reopen a conversation to pick up where you left off. Use memos for things you need to remember yourself. Reminders and scheduled wake-ups require a scheduler and a notification channel.

Conversations and long-term memory stay on your computer. If you use a cloud model or another external service, it receives the requests you send to it.

### Extensions and file sharing

Install skills and plugins, connect tools through MCP or use connectors to chat on other platforms.

If someone on your network shares a library, you can find it, pair with it and receive files directly in Eden Agent. To publish your own library, install the SharedWorkspace add-on.

## Architecture

| Source | Responsibility |
| --- | --- |
| [EdenAgentFrontend](https://github.com/jiang357357357/EdenAgentFrontend) | React and Vite UI, Electron windows and desktop bridge |
| [EdenAgentServer](https://github.com/jiang357357357/EdenAgentServer) | TypeScript and Node.js host, JSON-RPC, tools and persistence |
| [Shared packages](packages) · [Scripts](Script/Project) | Shared code, development launcher and build tools |

## Quick start

Use **Node.js 22.23.1, npm and Git**. Clone the project with its submodules so the client and server can use the shared packages and scripts.

```sh
git clone --recurse-submodules https://github.com/jiang357357357/EdenAgent.git
cd EdenAgent
npm ci
npm --prefix frontend ci
```

On a fresh checkout, create the local `.monconfig` from `.monconfig.example`:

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

Choose a realm and configure its model before starting.

| Realm | Default port | Setup |
| --- | --- | --- |
| Local (尘世) | `40093` | Configure a provider and select a model locally or set `EDEN_AGENT_MODEL=provider/model`. |
| Eden (伊甸园) | `40092` | Connect to Mon Core, authenticate and bind a model to the character or director. |

```sh
npm run dev
```

The web client defaults to `http://127.0.0.1:40091`. Start a conversation in your configured realm and check that a model is available.

## Documentation

- [Development and runtime notes](文档/开发与运行.md) (Chinese): architecture, models, data, scripts, extensions and execution policy.
- [Documentation index](文档/README.en.md): designs, operations and historical references.
- [Implementation tracker](文档/技术/Eden%20Agent%20TS%20迁移实施跟踪.md): verification results and remaining work.
- [Contributing](CONTRIBUTING.md) · [Changelog](CHANGELOG.md) · [Security](SECURITY.md).

## Use and licensing

Terminals, plugins, skills, MCP and connectors currently execute with the OS account's permissions. OS sandboxing is paused; tool approval, timeouts and cancellation remain active. The realms have separate processes and data, but host execution does not provide OS-level file or network isolation between them.

Source is available for noncommercial use under [PolyForm Noncommercial 1.0.0](LICENSE). Commercial use requires [separate written authorization](COMMERCIAL-LICENSE.md). This is a source-available project, not an OSI-approved open-source license. See [LICENSING.md](LICENSING.md) for licensing history.

The project is unaffiliated with *Blue Archive* or its publishers. Third-party characters, Spine and Live2D assets, voices and models are not covered by the software license. The code repository does not include character binaries. See [third-party notices](THIRD-PARTY-NOTICES.md).
