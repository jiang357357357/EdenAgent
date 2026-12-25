# GitHub 发布检查表

用于首次公开源码或扩大仓库可见范围。日常推送只更新源码，客户包发行另走 EDEN 交付流程。

## 公开前审查

- [ ] 撤销或轮换所有曾进入 Git 历史的密钥，即使当前文件已删除。
- [ ] 核验拟公开的完整历史，包括分支和标签。使用干净的公开历史，或在获准清理历史后重新扫描。保留原始历史的私有备份，未经授权不得改写公开历史。
- [ ] 排除本机 `.monconfig`、`.env`、`Data/`、运行日志、临时参考仓库与角色二进制资源。核对截图和示例，移除令牌、个人路径和真实会话。
- [ ] 保持 `AgentAssets` 私有。逐项核验公开资源的来源、作者与再分发授权。
- [ ] 复核 [PolyForm Noncommercial](../LICENSE)、[商业授权](../COMMERCIAL-LICENSE.md)及[第三方声明](../THIRD-PARTY-NOTICES.md)。

## 集成验证

在完整递归检出的主仓库使用 Node.js 22.23.1，按 [CI 工作流](../.github/workflows/ci.yml) 核对同一提交的结果。

- [ ] 宿主执行探测、服务端类型检查、架构检查与测试、运行时清单校验全部通过。
- [ ] 服务端测试、构建与构建产物冒烟测试通过。
- [ ] Web 类型检查、Web 测试、Electron 桌面测试和前端打包测试通过。

## 仓库可访问性

- [ ] 先公开并验证 [EdenAgentFrontend](https://github.com/jiang357357357/EdenAgentFrontend) 与 [EdenAgentServer](https://github.com/jiang357357357/EdenAgentServer)，确认[子模块清单](../.gitmodules)中的相对地址和锁定提交可获取，包括历史归档引用。
- [ ] 再公开主仓库，从干净目录按[快速开始](../README.md#快速开始)递归克隆，检查中英文首页、图片与文档导航。
