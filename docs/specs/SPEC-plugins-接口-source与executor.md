---
type: spec
status: active
---

# Spec: plugins · 接口：source 与 executor

> 返回 [SPEC-plugins.md](./SPEC-plugins.md)

## 接口

### source

```ts
export interface SourcePlugin {
  start(ctx: SourceContext): Promise<() => void>
}

export interface SourceContext {
  sdk: Sdk
  /** 外部事件入口（M7）：宿主转 `event.received{hops:1}` → 内核产事实并匹配规则 */
  emit(event: RawEvent): void
  signal: AbortSignal
}

export interface RawEvent {
  source: string
  type: string // kebab-case，如 issues.opened
  subject: string // 事项标识，用于合并
  summary?: string // ≤200 字
  detail?: string // 全文，落资料文件
  link?: string
  dedupeKey?: string
}
```

定时（cron）不需要 source 插件：规则里的 `cron` 由内核 `clock.tick` 派生事实（见 [SPEC-kernel-流程与调度.md](./SPEC-kernel-流程与调度.md)「规则」）。

**M7 落地（`packages/plugins/sources/**` + `packages/host/host/src/sources.ts`）**：内置 `webhook` 来源是真消费者——`start(ctx)` 用
`ctx.sdk.net.listen` 绑 `127.0.0.1`（宿主强制，插件不指定地址），POST + 路径 + 时间戳窗口 + HMAC-SHA256 验签（`ctx.sdk.net.verifyHmacSha256`，
`node:crypto` 只在宿主 `host/net.ts`）通过后 `ctx.emit`；失败回 4xx 且零事件；未配置 secret/端口时不监听（no-op dispose + 日志）。来源 hub 按清单启停、
单条失败隔离、`statuses()` 供设置页展示；**事件入口仍是唯一的 `event.received` 宿主输入**，manual 源 = `rule.trigger`、app 源 = `app.event` 不变。
外部source 插件经子进程帧 `event` → 适配器 → 同一 `ctx.emit`。

### executor

```ts
export interface ExecutorPlugin {
  /**
   * 连接可用性探测（`runtime.create` 落库前必经；`runtime.probe` / 表单「测试」也用它）。
   * 判据由插件自己定：dsh 跑 `--probe` 帧、claude 校验 `--help` 里的必需参数、
   * `command` 只解析可执行文件与参数模板（通用命令没有统一的版本旗标，**不 spawn**）。
   */
  probe?(ctx: ExecutorContext): Promise<RuntimeProbe>
  models?(ctx: ExecutorContext): Promise<RuntimeModelOption[]>
  /** 只读扫描本机候选；零副作用，`executorKey` / `supported` 由 registry 汇总时填 */
  detect?(ctx: DetectContext): DetectedRuntime[] | Promise<DetectedRuntime[]>
  /** 宿主领取后调用一轮；插件不轮询、不领活 */
  run(ctx: ExecutorContext, turn: Turn, io: ExecutorIO): Promise<Receipt>
}

export interface ExecutorContext {
  /** 运行时配置整行 = **连接**：executorKey / command / profile / argsTemplate / 启用。执行配置在 `Turn` 上。 */
  runtime: Runtime
  sdk: Sdk
}

/** detect 不绑运行时，只需要能力面 */
export interface DetectContext {
  sdk: Sdk
}

export interface Turn {
  runId: Id
  leaseId: string // 本次领取凭证，回执原样带回
  turn: number // 第几轮（续接递增）
  purpose: 'stage' | 'chat'
  prompt: string // 宿主按模板拼好
  cwd: string // 项目文件夹 > 智能体工作目录（脚本阶段为脚本 cwd）> 空串（宿主默认目录）
  /**
   * M42 脚本阶段：步骤序列（每条一组 argv，按顺序执行、各产一条 `checks`）。
   * 缺省（智能体轮）用运行时的 `argsTemplate` 展开成一步；命令不在这里，只来自 runtime.command。
   */
  steps?: readonly TurnStep[]
  /** 全部步骤跑完再判（缺省 true）；false = 首个非 0 退出即停 */
  runAll?: boolean
  access: Access // 由智能体的 permissionMode 映射
  model?: { provider: string; id: string } | null // 智能体的模型配置
  effort?: string | null // 智能体的思考强度
  env?: Record<string, string> // 智能体配置的环境变量（只覆盖，不清空宿主基线）
  resumeSessionId?: string | null
  /** 续接被拒后的重试提示词（带完整历史）；执行器用它重发一次 */
  fallbackPrompt?: string | null
  timeoutMs: number
  contextFile?: string | null // 资料文件路径（不是指令）
  signal: AbortSignal
}

export interface ExecutorIO {
  emit(event: RunEvent): void // text / thinking / tool_call / tool_result / status / usage
  session?(id: string): void // 协议会话 id（回执缺 sessionId 时宿主兜底）
  process?(pid: number): void // spawn 成功即上报，崩溃对账用
}

export interface Receipt {
  status: 'succeeded' | 'failed' | 'cancelled'
  /** 原样回传 Turn.leaseId（内核据此拒绝迟到尝试，见 [SPEC-kernel-流程与调度.md](./SPEC-kernel-流程与调度.md)「调度」） */
  leaseId: string
  /** 原样回传 Turn.turn */
  turn: number
  output?: string
  sessionId?: string
  usage?: Usage
  ask?: Ask[] // 要拍板的事项
  notices?: string[]
  resolves?: Id[] // 关掉之前的卡片
  later?: Iso // 约时间复查
  events?: RawEvent[] // 派生新事件（hops 由内核加一）
  /** M8：派生子任务（只声明 subject/summary/stageId/batch/key；父任务与派活目标由内核决定） */
  spawn?: SpawnTask[]
  /** M6.5：线程笔记（只作资料，每条 ≤2000 字） */
  notes?: string[]
  /** M11：闸门判定（只对闸门阶段有意义；缺省 = 没给结论） */
  verdict?: 'pass' | 'fail'
  /** M11：判定证据（`{ cmd, exitCode, acceptance? }`，pass 时退出码必须全为 0） */
  checks?: GateCheck[]
  errorCode?: ErrorCode
  /** 失败原因文案（给人看；与 errorCode 的归类分开） */
  error?: string
  exitCode?: number
  durationMs?: number
  resumeRejected?: boolean
}
```

**detect 汇总契约**（`packages/plugins/registry/src/index.ts` 的 `detectAll`）：

- **零副作用**：只经 `sdk.process.scanDirs()` / `findInDirs()` 读本机，不 spawn、不读版本、不写库、不发 changed。

- **插件不自报归属**：`DetectedRuntime` 的 `executorKey`（= 注册表 key）与 `supported`（= 注册表里存在该执行器）由汇总时填；插件只报「本机装了这个命令」。

- **顺序**：按 `executors` 数组顺序**串行**调用各插件的 `detect()`；输出按 `plugins/shared/cli-catalog.ts` 的候选顺序稳定排列。

- **失败隔离**：单个插件抛错或超时（默认 2 s/插件）只跳过该插件并记日志，不影响其它插件与 UI；整体永不抛。

- **同名去重**：同一 `command` 被多个插件声明时，按注册表顺序先到先得，冲突记一条 warn、不抛。

- **未注册也列出**：本机装了但无插件认领的 CLI 仍以 `supported:false` 出现，UI 三态（已添加 / 使用 / 不支持）不变。

**回执与执行约定**：

- 回执必须原样回传 `Turn` 里的 `leaseId` 与 `turn`；内核据此拒绝迟到尝试的写入（见 [SPEC-kernel-流程与调度.md](./SPEC-kernel-流程与调度.md)「调度」）。

- **回执块格式（M4 唯一口径，M8 增 spawn、M6.5 增 notes、M11 增 verdict/checks、M14 增 findings/addresses、M34 删 acceptance）**：
  执行器取自己最终输出里**最后一个 ```json 围栏块**；该块解析成 JSON 对象后，**只要含 `ask / notices / resolves / later / events / spawn / notes
/verdict / checks / findings / addresses` 任一键**才算回执块，未知键忽略（`acceptance` 已废弃，出现即忽略）。示例：

  ```json
  {
    "ask": [{ "title": "选一个", "text": "用哪个方案？", "options": ["A", "B"], "key": "plan" }],
    "notices": ["已完成依赖安装"],
    "resolves": ["card-0"],
    "later": "2026-11-06T09:00:00.000Z",
    "events": [
      { "source": "agent", "type": "issues.opened", "subject": "issue-1", "summary": "发现新问题" }
    ],
    "spawn": [
      { "subject": "实现登录页", "summary": "含表单与校验", "stageId": "st-2", "key": "login" }
    ],
    "notes": ["先跑测试再提交"],
    "verdict": "fail",
    "checks": [
      { "cmd": "pnpm check", "exitCode": 0, "acceptance": 1 },
      { "cmd": "pnpm verify:e2e", "exitCode": 1, "acceptance": 2 }
    ],
    "findings": [
      {
        "key": "R1",
        "severity": "blocker",
        "location": "src/a.ts:42",
        "claim": "越界下标没有校验",
        "requiredAction": "复跑 pnpm verify:all 且不红即算修好"
      }
    ],
    "addresses": [{ "findingId": "rpt-1#R1", "disposition": "fixed", "checkRef": "git tag" }]
  }
  ```

- **解析位置**：解析器是纯函数 `packages/plugins/kit/src/receipt-block.ts`；`dsh` 执行器从 `result` 帧的 `output` 解析，`command` 执行器从
  stdout 解析。解析结果只填 `Receipt` 的十一个字段，**不改 `output` 原文、不改终态、不抛错**。每个执行器的 `toReceipt` 都必须调 `applyReceiptBlock`——漏了任何一个字段，
  对应能力就整条断路：漏 `verdict` / `checks` 闸门永远停在判定上（含验收覆盖判据），漏 `findings` / `addresses` 评审硬门不触发。

- **解析失败按键盘收（R1，2026-11-21）**：非法 JSON、非对象、十二键全无 → 整块不成立；**单个键**校验不过（`ask` 标题/选项超限、`later` 非 ISO、`events`/`spawn` 形状非法、
  `verdict` 非 `pass|fail`、`checks` 命令为空或退出码非整数、`checks[].acceptance` 非正整数、`findings` 小标重复、`addresses` 的 `fixed`
  缺`checkRef` 或 `rejected`/`deferred` 缺 `note` 等）→ **只丢该键**，其余键照常生效（原因随 `receiptFromObject` 的 `dropped` 返回，工具通道据此回错误）。
  空数组 / `null` 视为未提供（`checks: []` 不连累同块 `verdict`）。旧口径是「任一键不合格整块作废」，实测代价是一次闸门卡死（`findings[].severity` 用了 `Required`，
  把同块的 `ask` 一起丢掉）。SPEC 原「解析失败只重写最后一条回复、上限 2 次」需要额外 execute 帧与模型调用，**重写机制留 M6**（D15 已知边界），M4 不做。

- 回执的
  `ask / notices / resolves / later / events / spawn / notes / verdict / checks / deliverables / findings / addresses`
  到内核事实的映射见 `SPEC-kernel-事实目录.md`；线程与审批见 `SPEC-kernel-流程与调度.md`、`SPEC-kernel-安全与重建.md`，
  任务派生见 `SPEC-task-fanout-模型与协议.md`，阶段流转与评审回执见 `SPEC-ai-workflow-柔性工作流.md` 与 `SPEC-review-handoff-契约与数据.md`。
  `deliverables`的解析与写回由`receipt-fields.ts` 负责（M28 一度只在提示词与工具 schema 里有这个键，解析器漏了它，`runs.deliverables_json` 长期为 null；
  2026-11-21 补齐）。

- **工具通道（M24）**：回执除了「回复末尾写 ```json 围栏块」，还可以由模型调一次工具交上来。

  - 字段校验只有一份：`packages/plugins/kit/src/receipt-fields.ts` 的 `receiptFromObject`（逐键，返回 `{ block, dropped }`）/
    `applyReceiptFields`，`receipt-block`（文本）与 `receipt-tool`（工具）都调它；

  - 工具名白名单 `RECEIPT_TOOL_NAMES`（`workbench.receipt` / `mcp__workbench__receipt`），其余名字一律不认；

  - server 是独立进程 `packages/plugins/kit/src/receipt-mcp-server.cjs`（stdio MCP，只暴露一个 `receipt` 工具，不读文件不联网）；
    启动配置由宿主解析（`host/receipt-tool.ts`）后经 `sdk.paths.receiptTool` 下发，插件只用 `receipt-mcp-config` 拼成协议帧；

  - **两种协议的元素形状不一样**：ACP（hermes）是 `{ type:'stdio', name, command, args, env:[{name,value}] }`；dsh 的 `mcp_servers` 要
    `{ transport:'stdio', name, command, args, env:{KEY:'value'} }`——**字段名是 `transport` 不是 `type`，`env` 是对象不是数组**。
    这是2026-11-11 在 dsh 0.2.1-rc.5 上实测的（`ready.capabilities.mcp = ["stdio","streamable-http"]`；写错当场拒收：
    `mcp_servers[0].transport must be a non-empty string` / `mcp_servers[0].env must be an object`），
    探针脚本见`scripts/dsh-stdio-probe.mjs`；

  - **默认开**：`WORKBENCH_RECEIPT_TOOL=0` 才关（`packages/host/host/src/receipt-tool.ts`），脚本随构建发到
    `out/server/receipt-mcp-server.cjs`；关掉后执行器拿到的就是空数组，行为与纯文本通道逐字一致；

  - 两条通道同时有值时**工具通道优先**（结构化参数没有「取最后一个围栏块」的歧义）；`tool_call` 帧照常落 `run.frames`，审计面不丢。

- **提示词不拼命令行**：`command` 执行器把 `runtime.argsTemplate`（JSON 数组文本，≤20 项、单项 ≤500 字符）逐项展开成 argv，占位符白名单 `{model}` /
  `{effort}` / `{cwd}` / `{context}` / `{prompt}`；模板含 `{prompt}` 时提示词替换成独立 argv 元素、不再写 stdin，否则只经 stdin 传入。Windows
  下`.cmd`/`.bat` 固定包装成 `cmd.exe /c <脚本> <参数...>`、`shell:false`，不做 shell 字符串拼接。

- 终态归一、`errorCode` 取值、取消时序沿用 `SPEC-ai-workflow-运行时.md`，不变。
