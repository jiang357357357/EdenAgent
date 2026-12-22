# EDEN 中文 Telecom 对照测试

使用 [τ²-Bench 9daa383](https://github.com/sierra-research/tau2-bench/tree/9daa383b5fe51615248e320759c86a9e100ba5fa) 的 text-v1 中文 Telecom 50 题。保留官方语言包校验、用户模拟、工具环境和评分。智能体和模拟用户均用 DeepSeek Flash，结果用于内部对照。模拟用户不同于官方默认配置，不能与厂商榜单直接比较。

## 2026-12-22 首轮

| 指标 | A 旧公共规则 | B 新公共规则 |
|---|---:|---:|
| 成功 | 38/50 | 40/50 |
| 移动数据 | 15/16 | 16/16 |
| 电信服务 | 12/12 | 12/12 |
| 彩信 | 11/22 | 12/22 |
| 平均智能体 Token（含缓存） | 167,253 | 177,138 |
| 平均工具调用 | 6.34 | 6.90 |
| 平均每场秒数 | 28.60 | 28.44 |

两组各做一次，36 题都通过，8 题都失败。仅 B 通过第 6、37、38、43 题，仅 A 通过第 34、48 题。两组均有 8 道彩信失分题包含移动数据关闭条件，各占这类 10 题中的 8 题。此结果无法单独确定失分原因。未留存对话正文，不能回放具体动作。单轮结果不足以证明稳定提升。

## 范围

使用 EDEN 的 sessionPromptContent 和 runtime-pi，A 组把新增两段替换回原宿主规则，B 组使用当前公共规则。两组附加相同官方任务策略，工具仅来自模拟环境。每场独立运行，无真实会话、角色卡、长期记忆或桌面工具。计数不含用户模拟器的用量。耗时含 Node 启动、用户模拟及评分，受并发和网络影响。首题两场并行，剩余使用 12 个并发槽。

## 2026-12-22 DSH 对照

DSH 通过 37/50（74%），其中移动数据 15/16、电信服务 12/12、彩信 10/22。平均每场 25.01 秒、7.62 次工具调用、178,234 个智能体 Token。总计 8,911,692 个智能体 Token。正式测试为 12 并发，另一次单题试跑未纳入。

与 EDEN B 组逐题比较，两者均通过 34 题，仅 EDEN 通过 15、30、37、38、39、46，仅 DSH 通过 35、36、45。共同失败的 34、40、44、47、48、49、50 均为彩信题。每题只有一次正式结果。

采用官方 npm 包 0.2.1-rc.2 的 AgentLoop、Session、工具注册、系统提示词及 DeepSeek Messages 适配器，使用 Web 标准编码人格前缀和相同的官方任务规则。只注册模拟工具，未启动完整 DSH 客户端或加载用户配置。与 EDEN 均关闭思考、设置温度 0 和输出上限 4096。EDEN 使用 Chat Completions，DSH 使用 Messages。请求格式、工具结果呈现和启动开销有差异。单轮数据不能单独归因到框架或提示词。

## 复测

在 Agent 目录运行，使用 Python 3.12 和已安装依赖的 Node 工作区。首次准备官方仓库时关闭换行转换，防止破坏数据及源码校验。

```powershell
git clone -c core.autocrlf=false https://github.com/sierra-research/tau2-bench.git 文档/参考/tau2-bench
git -C 文档/参考/tau2-bench checkout --detach 9daa383b5fe51615248e320759c86a9e100ba5fa
uv venv 文档/参考/tau2-bench/.venv --python 3.12
$python = "文档/参考/tau2-bench/.venv/Scripts/python.exe"
uv pip install --python $python -e 文档/参考/tau2-bench
```

通过进程环境提供 DEEPSEEK_API_KEY。运行会产生 API 费用。相同输出目录会跳过已有题目，变更模型、提示词或要独立复测时指定新的空目录。

```powershell
$env:PYTHONUTF8 = "1"
$python = "文档/参考/tau2-bench/.venv/Scripts/python.exe"
& $python Script/Test/tau2/run.py --limit 1 --workers 2 --output ../.run/tau2
& $python Script/Test/tau2/run.py --limit 50 --workers 12 --output ../.run/tau2
& $python Script/Test/tau2/report.py ../.run/tau2
```

report.py 核对题号、组别、模型和种子，用官方 is_successful 统计并输出 telecom.csv。只有全部 100 场记录齐全才生成汇总。

在同目录追加 DSH，保留已有 A、B 组结果。下列命令需要已准备好的 Python 环境，运行评测会产生 API 费用。

```powershell
npm.cmd ci --prefix Script/Test/tau2/dsh --ignore-scripts --no-audit --no-fund
& $python Script/Test/tau2/run.py --agent dsh --limit 50 --workers 12 --output ../.run/tau2
& $python Script/Test/tau2/report.py ../.run/tau2 --dsh
```

三组共 150 条记录核对后输出 telecom-dsh.csv。

## 官方原生智能体

2026-12-22 同卷对照，每组每题一次。全部 200 场均由模拟用户正常结束。

| 组别 | 通过 | 移动数据 | 电信服务 | 彩信 | 每场秒数 | 每场工具调用 | 每场智能体 Token |
|---|---:|---:|---:|---:|---:|---:|---:|
| 官方原生 | 36/50 | 15/16 | 12/12 | 9/22 | 26.69 | 7.52 | 179,669 |
| DSH | 37/50 | 15/16 | 12/12 | 10/22 | 25.01 | 7.62 | 178,234 |
| EDEN 旧版 | 38/50 | 15/16 | 12/12 | 11/22 | 28.60 | 6.34 | 167,253 |
| EDEN 新版 | 40/50 | 16/16 | 12/12 | 12/22 | 28.44 | 6.90 | 177,138 |

新版与原生均通过 35 题，均失败 9 题。仅新版通过 6、31、37、38、46，仅原生通过 35。四组均未通过 40、44、47、49、50，均为彩信故障。各组提示词、消息格式和运行时不同，单轮差值不能单独归因于提示词或框架。

`--agent native` 使用 τ²-Bench 自带的 `llm_agent` 工厂、客服提示词和 LiteLLM 调用，直接从模拟记录中的助手消息汇总输入与输出 Token 和工具调用次数。原生组不启动 Node，耗时包含模拟用户及评分。使用相同的 DeepSeek Flash、关闭思考、温度 0、智能体输出上限 4096。第一题完成后再启动全卷会自动跳过已保存的第一题。

```powershell
& $python Script/Test/tau2/run.py --agent native --limit 1 --workers 1
& $python Script/Test/tau2/run.py --agent native --limit 50 --workers 12
& $python Script/Test/tau2/report.py ../.run/tau2 --dsh --native
```

四组完整记录输出到 telecom-dsh-native.csv。按题对照表 telecom-paired.csv 每题一行，1 表示通过，0 表示未通过。两张表均保留原始任务 ID。只提供 `--native` 时对照 EDEN 新旧组与官方原生组。
