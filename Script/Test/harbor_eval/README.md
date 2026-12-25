# EDEN 智能体对照评测

在 Agent 目录运行。Harbor 0.31.0 负责终端任务调度、环境和判分。BFCL 使用同一入口和 Harbor 的智能体工厂，独立读取公开题库并做内部严格匹配。两类成绩分开报告。

## 安装与验证

需要 Node.js、Agent 工作区依赖、uv 和 Python 3.12。以下示例适用于 Windows PowerShell。

```powershell
uv venv --python 3.12 .run/harbor/venv
uv pip install --python .run/harbor/venv/Scripts/python.exe harbor==0.31.0
npm.cmd ci --prefix Script/Test/tau2/dsh --ignore-scripts --no-audit --no-fund
$wheel = 'bfcl_eval-2026.3.23-py3-none-any.whl'
$url = 'https://files.pythonhosted.org/packages/ba/41/ed458527c770c50225b60bae3b0c3444b26804ee455fa2d8f187018d2cb2/' + $wheel
Invoke-WebRequest -UseBasicParsing $url -OutFile ".run/harbor/$wheel"
node Script/Test/harbor_eval/run.mjs test
node Script/Test/harbor_eval/run.mjs bfcl --limit 50
```

题库取自 [BFCL 官方 PyPI 发布包](https://pypi.org/project/bfcl-eval/2026.3.23/)，程序核验 SHA-256 后从压缩包直接读取数据和参考答案。上述两项验证不调用模型。不将试题、模拟调用参数、凭据或运行产物提交到 Git。

## 真实运行

以下命令会产生 API 费用。默认使用 DeepSeek Flash，通过进程环境提供 DEEPSEEK_API_KEY。使用 EDEN 本机官方 DeepSeek Flash 配置时，可给 smoke 和 bfcl --live 追加 `--eden-profile 1`，数字为本机模型 ID。读取方式为只读，固定请求 DeepSeek 官方端点。不要把密钥写进命令行或结果文件。Codex 组需要安装 Codex CLI，可用 CODEX_BIN 指定可执行文件。

```powershell
node Script/Test/harbor_eval/run.mjs smoke
node Script/Test/harbor_eval/run.mjs bfcl --live --agents eden dsh codex --limit 50 --workers 3 --output parallel50.jsonl
node Script/Test/harbor_eval/run.mjs report .run/harbor/parallel50.jsonl
```

- smoke 运行两场完整的 Harbor Trial。自定义内存环境只识别读取和提交两种操作，验证器核对每场随机产生的值。无需 Docker。它验证回合闭环，不能代替公开终端题。
- bfcl 默认只校验两题。正式题按 V4 parallel 文件次序选取，支持 --offset。默认单并发，--workers 允许 1 到 4 个并发任务。每题轮换先后次序，同一题的不同组依次执行。比较耗时请用单并发。结果只写入 .run/harbor/ 下的新文件。
- report 校验题号、组别、模型、判分协议和并发数。自定义样本时传入相同的 --agents、--limit、--offset。缺题、重复记录或基础设施错误都会阻止汇总。中位数单位为毫秒，Token 是各组总数，输入已含缓存。总耗时包含进程退出等待，turn_ms 从就绪算到目标响应。并发批次的延迟仅用于排查。
- EDEN 使用 runtime-pi 和当前会话提示，DSH 使用 τ² 适配器锁定的 0.2.1-rc.2 AgentLoop。两者仅收集第一次模型回复。Codex 使用独立配置、只读模式、关闭 shell 的 CLI 和仅记录参数的 MCP 服务，统计整个回合，允许多次模型请求。Codex 的耗时与 Token 包含收到模拟回执后生成最终回复的开销。三组均请求 deepseek-flash 和 high，协议、系统提示与回合范围不同，不能据此比较纯模型速度或直接推算框架排名。
- 每道题只对照函数名和参数，不执行真实业务动作。函数名中的点映射为下划线，dict/float 映射为 JSON Schema object/number。严格评分要求调用数量一致、一对一匹配参考候选值、无额外参数。仅在候选值允许省略时接受缺参。不会执行官方 AST 评测器的全部归一化。结果不具备 BFCL 官方榜单可比性。

## 工具参数规则对照

`strict-v2` 按字段解析嵌套对象中的候选值，数组保持顺序，布尔值与数字分开检查。旧版 `strict-v1` 结果仍可独立汇总。不要给旧记录改标签，也不要将不同判分版本混入同一批次或补跑日志。未保存调用参数的历史结果无法重新判分。

使用 `eden` 和 `eden-arguments` 比较工具参数规则。后者仅在评测桥中加入实验提示，其余上下文和工具定义相同。首次实验的历史文件按 eden-before 和 eden 分别标识原版和实验版，汇总历史文件时沿用原组名。以下示例抽取第 50–69 题，每题两组交替先后，每组仅取首次回复。追加 `--live` 会产生 40 场真实调用费用。默认不请求模型。

```powershell
node Script/Test/harbor_eval/run.mjs bfcl --exam-model rwhub/gpt-6.2-sol --agents eden eden-arguments --offset 50 --limit 20 --workers 3 --timeout 150 --output arg-v2-sol.jsonl
```

实测后用相同题目范围汇总，输出的 summary.json 中 `argument_changes.gained` 和 `lost` 记录相对旧规则转对和转错的题号。每个模型使用独立文件。现有 compare 和 retry 仅适用于原三端的前 50 题完整批次。

```powershell
node Script/Test/harbor_eval/run.mjs report .run/harbor/arg-v2-sol.jsonl --agents eden eden-arguments --offset 50 --limit 20
```

## 更换模型并比较同题成绩

通过进程环境提供 RWHUB_KEY。BFCL 和补跑命令使用 `--exam-model rwhub/gpt-6.2-sol` 或 `--exam-model rwhub/gpt-6.3-astra`，请求目标为 https://ai.rwhub.net/v1。该选项与本机 DeepSeek 配置互斥。EDEN 使用 Chat Completions，DSH 使用 Messages，Codex CLI 使用 Responses。模型名称和推理等级代表请求配置，网关实际路由由服务商决定。

```powershell
node Script/Test/harbor_eval/run.mjs bfcl --exam-model rwhub/gpt-6.2-sol --live --agents eden dsh codex --workers 3 --limit 50 --timeout 150 --output sol50.jsonl
node Script/Test/harbor_eval/run.mjs report .run/harbor/sol50.jsonl
node Script/Test/harbor_eval/run.mjs compare .run/harbor/parallel50.jsonl .run/harbor/sol50.jsonl
```

已有 Sol 和 DeepSeek 成绩时，以下命令只新增 Astra 实测。可选参数 `--also` 加入第二条基线，HTML 支持切换同题对照，CSV 包含全部三轮明细。

```powershell
node Script/Test/harbor_eval/run.mjs bfcl --exam-model rwhub/gpt-6.3-astra --live --agents eden dsh codex --workers 3 --limit 50 --timeout 150 --output astra50.jsonl
node Script/Test/harbor_eval/run.mjs report .run/harbor/astra50.jsonl
node Script/Test/harbor_eval/run.mjs compare .run/harbor/sol50.complete.jsonl .run/harbor/astra50.jsonl --also .run/harbor/parallel50.jsonl
```

compare 要求每个输入各有三组、每组同样的前 50 题，检查预期调用数、评分规则、推理档位和并发数。它会在第二个位置参数指定的输入旁生成 comparison.html、comparison.json 和 comparison.csv。CSV 的各阶段耗时单位为毫秒。新记录的 start_ms 和 finish_ms 基于同一批次的单调时钟。旧记录没有这些字段时，不推算实际墙钟耗时。不同网关的缓存和 Token 统计口径可能有差异。

完整批次中若有未评分的运行错误，可以先用 `node Script/Test/harbor_eval/run.mjs retry --exam-model rwhub/gpt-6.2-sol .run/harbor/sol50.jsonl` 检查待补场次，再追加 `--live` 仅补跑这些题。保留初始记录，串行补跑另记耗时，report 和 compare 随后使用 sol50.complete.jsonl。答错或未调用工具的有效记录不重跑。

## 使用 Linux 容器运行外部终端题

EDEN 的 Terminal-Bench 适配器对 `rwhub/gpt-6.2-sol` 默认使用 16384 的单次输出上限。其他模型、DSH 和 BFCL 保留原有默认值。用 `--eden-max-tokens` 明确选择 4096、8192 或 16384；`--exam-model` 应与 Harbor 的 `-m` 一致。此选项只控制评测，日常会话的模型配置不变。

```powershell
node Script/Test/harbor_eval/run.mjs terminal --exam-model rwhub/gpt-6.2-sol --eden-max-tokens 16384 -p ./path/to/task -a Script.Test.harbor_eval.agents:EdenAgent -m rwhub/gpt-6.2-sol -n 1 -o .run/harbor/jobs
```

在 AgentContext.metadata 中按 trace 的 requestId 关联请求和响应。step 为桥接交互序号，attempt 从 0 开始；同一次交互可以包含多个网络请求。检查实际 limit、status、stopReason、durationMs 和重试事件。HTTP 状态未返回时允许为空。failure.reason 为 output_limit 表示服务返回 length，不能将不完整的工具调用交给终端。exit_code 需结合 terminated_by_host、finish 与 failure 解读。原始错误正文可能包含凭据或业务内容，日志仅记录错误类别与允许的诊断字段。

运行时仅在安全条件满足时重试临时故障，默认最多重试两次。不得通过重放整个任务来重试已执行的命令。比较输出上限时，每次使用独立的题目副本和结果目录。保留所有中断记录及验收结果，不能取多次最高分覆盖首测。

terminal 转交给 Harbor 原生 run。EDEN 和 DSH 两个宿主适配器只向 Harbor 分配的任务环境提交命令，命令按顺序执行，每条限时 60 秒，每题最多 32 次模型请求。请使用隔离的任务环境。宿主需要可访问的 Docker Linux 引擎或 Harbor 支持的其他环境。先用经过审查的单个本地任务校验依赖和预算。

```powershell
node Script/Test/harbor_eval/run.mjs terminal --help
node Script/Test/harbor_eval/run.mjs terminal -p ./path/to/task -a Script.Test.harbor_eval.agents:EdenAgent -m deepseek/deepseek-flash -n 1 -o .run/harbor/jobs
node Script/Test/harbor_eval/run.mjs terminal -p ./path/to/task -a Script.Test.harbor_eval.agents:DshAgent -m deepseek/deepseek-flash -n 1 -o .run/harbor/jobs
```

[Terminal-Bench 4.1](https://www.tbench.ai/run) 的完整题库标识为 terminal-bench/terminal-bench@4.1.0，部分题需要 GPU。上面的本地示例不自动下载或提交公开榜单。Codex 的原生 Harbor 终端接入需要额外配置兼容 Responses 的提供商，与本目录的 BFCL 模拟工具通道分开。

已有中文业务题的运行方式见 [τ²-Bench](../tau2/README.md)。原入口仍默认关闭思考，历史结果不能合并进本轮高思考评测。
