/** 字段名须与仓库现有列逐字对应；kernel 只从这里 `import type`。 */

/** `snapshot.imported` 的实体表白名单；完整投影见内核。 */
export const ENTITY_TABLES = [
  'tasks',
  'workflows',
  'workflow_stages',
  'agents',
  'runtimes',
] as const

export type EntityTable = (typeof ENTITY_TABLES)[number]

// ---------- 运行时 ----------

/**
 * 执行器键（M3）：运行时配置指向 `src/plugins/registry.ts` 里的执行器插件。
 * 只校验形状（slug），**不校验取值**——取值合法性由宿主入口按注册表判断，
 * 内核因此不认识任何产品名（SPEC-kernel-契约与输入.md「派活单位：智能体」）。
 */
export const EXECUTOR_KEY_PATTERN = /^[a-z][a-z0-9-]{0,63}$/

/** 提示词只能替换成独立 argv 元素或走 stdin，不得拼进命令行字符串。 */
export const ARGV_PLACEHOLDERS = ['model', 'effort', 'cwd', 'context', 'prompt'] as const

export type ArgvPlaceholder = (typeof ARGV_PLACEHOLDERS)[number]

/** 非交互权限：stdio 传输没有审批往返，越界操作直接失败 */
export const PERMISSION_MODES = ['read-only', 'workspace-write', 'danger-full-access'] as const

export type PermissionMode = (typeof PERMISSION_MODES)[number]

/** 运行时健康状态（持久化的是最近一次探测结论） */
export const PROBE_STATES = ['ready', 'unavailable'] as const

export type RuntimeProbeState = (typeof PROBE_STATES)[number]

/** 一次探测的结论（--probe 帧 + CLI 版本 + 可执行文件解析） */
export interface RuntimeProbe {
  state: RuntimeProbeState
  /** 解析到的可执行文件绝对路径；解析失败为 null */
  path: string | null
  /** CLI 版本（dsh --version）；读不到为 null */
  cliVersion: string | null
  /** 协议版本（--probe 帧的 protocol_version）；失败为 null */
  protocolVersion: number | null
  /** 协议插件版本（--probe 帧的 plugin_version，可空） */
  pluginVersion: string | null
  /** 失败原因；ready 时为 null */
  error: string | null
  /** 输出尾部（诊断用，已截断） */
  output: string
  /** 探测耗时（毫秒） */
  elapsedMs: number
  /** 探测完成时间（ISO） */
  checkedAt: string
}

/** 运行时只是一条连接；模型、权限、目录等执行配置在智能体上。 */
export interface Runtime {
  id: string
  name: string
  /** 执行器插件键：决定「怎么调起一轮」，不决定派给谁 */
  executorKey: string
  /** 启动命令：命令名或绝对路径（默认值由执行器插件 manifest 提供） */
  command: string
  /** 启动 profile（dsh 用它选 --stdio/--probe；其它执行器可为空串） */
  profile: string
  /** `command` 的参数模板（JSON 数组文本，`command` 执行器用；空串 = 无参数） */
  argsTemplate: string
  /** 停用后不再派发执行 */
  enabled: boolean
  createdAt: string
  /** 最近一次探测结论；从未探测为 null */
  lastProbe: RuntimeProbe | null
}

export interface RuntimeInput {
  name: string
  executorKey?: string
  command?: string
  profile?: string
  /** `command` 执行器的参数模板（JSON 数组文本） */
  argsTemplate?: string
  enabled?: boolean
}

/** 仅供表单预填，不自动创建运行时。 */
export interface DetectedRuntime {
  /** CLI 命令名，如 dsh / claude */
  command: string
  /** 展示名，如 "DeepSeek Harness" */
  label: string
  /** 可执行文件绝对路径 */
  path: string
  /** 对应的执行器插件键；本机已装但无插件时为 '' */
  executorKey: string
  /** 是否已有执行器插件可接入（registry 里存在该 key） */
  supported: boolean
}

/** 动态负载由 runs 现算；并发上限是智能体的设置，不在运行时上。 */
export interface RuntimeStatus {
  runtimeId: string
  workload: {
    running: number
    queued: number
  }
}

/** 来自插件注册表，顺序即 UI 下拉顺序；表单默认值可由用户修改。 */
export interface RuntimeExecutorChoice {
  key: string
  label: string
  command: string
  profile: string
}

/** 执行器 `models()` 的模型目录项；字段与旧 `RuntimeModelOption` 一致 */
export interface RuntimeModelOption {
  /** provider/model 形式的 id，可直接写入 `Agent.model` */
  id: string
  label: string
  provider: string
  /** 是否为 CLI 默认模型 */
  default: boolean
  /** 支持的推理强度（thinking level） */
  thinkingLevels: string[]
  defaultThinkingLevel: string | null
}

// ---------- 项目 ----------

/** 项目文件夹是任务工作目录；路径存在与可写由宿主和执行器负责，内核只校验形状。 */
export interface Project {
  id: string
  name: string
  /** 本地文件夹绝对路径（工作目录） */
  path: string
  description: string
  /** git 主分支名（如 main / release/v3.4.6）；空串表示未设置 */
  mainBranch: string
  createdAt: string
  updatedAt: string
}

export interface ProjectInput {
  name: string
  path: string
  description?: string
  /** 可选主分支名；创建缺省为空串，更新缺省保持原值，空串/纯空白清空 */
  mainBranch?: string
}

// ---------- 智能体 ----------

/** 智能体环境变量上限（每个变量一个键值对；键必须是合法环境变量名）。 */
export const AGENT_ENV_LIMITS = { maxVars: 32, maxKeyChars: 64, maxValueChars: 1000 } as const

/** 环境变量名：字母或下划线开头，后接字母数字下划线（与 POSIX 口径一致）。 */
export const ENV_KEY_PATTERN = /^[A-Za-z_][A-Za-z0-9_]*$/

/** 连接配置归运行时，模型、权限等执行配置归智能体。 */
export interface Agent {
  id: string
  name: string
  description: string
  runtimeId: string
  systemPrompt: string
  /** 模型 id（provider/model 形式）；null = 用 CLI 默认模型 */
  model: string | null
  /** 思考强度；null = 用模型默认 */
  reasoningEffort: string | null
  /** 并发上限：同一智能体同时最多跑几条 run（1–8） */
  maxConcurrent: number
  /** 访问权限（沙箱基线）；派活时映射成 `run.access` */
  permissionMode: PermissionMode
  /** 追加给子进程的环境变量（键值都原样传给执行器） */
  env: Record<string, string>
  createdAt: string
}

export interface AgentInput {
  name: string
  description?: string
  runtimeId: string
  systemPrompt?: string
  model?: string | null
  reasoningEffort?: string | null
  maxConcurrent?: number
  permissionMode?: PermissionMode
  env?: Record<string, string>
}

// ---------- 工作流 / 阶段 ----------

/** `script` 是独立执行目标，不是新插件类别或新 run `purpose`，仍走同一 run 生命周期。 */
export const ENTRY_MODES = ['none', 'agent', 'script', 'user'] as const

export type EntryMode = (typeof ENTRY_MODES)[number]

/** 阶段脚本的步数与单项上限（与 `argsTemplate` 同口径：逐项 argv，不经 shell）。 */
export const SCRIPT_LIMITS = {
  maxSteps: 8,
  maxLabelChars: 40,
  maxArgs: 20,
  maxArgChars: 500,
} as const

/** 脚本参数里不允许出现的占位符：脚本没有提示词、模型与思考强度。 */
export const SCRIPT_FORBIDDEN_PLACEHOLDERS = ['prompt', 'model', 'effort'] as const

/** `args` 逐项 argv、不经 shell；`acceptance` 为 1 基验收序号，省略表示与验收无关。 */
export interface ScriptStep {
  /** 证据标签（空串 = 用「命令 + 参数」拼），最长 `SCRIPT_LIMITS.maxLabelChars` */
  label: string
  /** 逐项 argv，不经 shell；不允许 `{prompt}` / `{model}` / `{effort}` */
  args: readonly string[]
  /** 指向第 n 条验收（1 基）；省略 = 与验收无关的环境检查 */
  acceptance?: number
}

/** 可执行文件由 `runtimeId` 唯一决定；步骤共用连接、各产一条证据，不产生提示词或续会话。 */
export interface StageScript {
  /** 连接：必须指向一条已存在的运行时（表单预填第一条命令执行器运行时） */
  runtimeId: string
  /** 步骤（至少 1 条，按顺序执行）；每条步骤跑完产生一条 `checks` */
  steps: readonly ScriptStep[]
  /** 工作目录；null = 项目文件夹 > 宿主默认目录 */
  cwd: string | null
  /** 追加给子进程的环境变量（只覆盖，不清空宿主基线） */
  env: Record<string, string>
  /** **整轮**超时（所有步骤共用）；null = 阶段 `runTimeoutMs` > 全局缺省 */
  timeoutMs: number | null
  /** 全部步骤跑完再判（缺省 true）；false = 首个非 0 退出即停（省时间，证据不全） */
  runAll?: boolean
}

/** `pending` 未开始、`active` 进行中、`done` 已完成终点、`closed` 只能手动进入的已取消。 */
export const STAGE_KINDS = ['pending', 'active', 'done', 'closed'] as const

export type StageKind = (typeof STAGE_KINDS)[number]

/** 四个内置阶段不可删除或改名，已完成 / 已取消为终态，不允许再交接。 */
export const BUILTIN_STAGE_KEYS = ['todo', 'blocked', 'done', 'cancelled'] as const

export type BuiltinStageKey = (typeof BUILTIN_STAGE_KEYS)[number]

/** 内置阶段的固定名称（改名请求由内核拒绝，投影里恒为这张表的值）。 */
export const BUILTIN_STAGE_NAMES: Readonly<Record<BuiltinStageKey, string>> = {
  todo: '待办',
  blocked: '已阻塞',
  done: '已完成',
  cancelled: '已取消',
}

/** 内置阶段 → 类别。 */
export function builtinStageKind(key: BuiltinStageKey): StageKind {
  switch (key) {
    case 'todo':
      return 'pending'
    case 'blocked':
      return 'active'
    case 'done':
      return 'done'
    case 'cancelled':
      return 'closed'
  }
}

/** 阶段的类别：内置阶段按键取，自己添加的阶段一律「进行中」。 */
export function stageKindOf(stage: { builtin?: BuiltinStageKey | null }): StageKind {
  return stage.builtin ? builtinStageKind(stage.builtin) : 'active'
}

/** 由阶段类别派生而非独立字段；归档不影响此阶段语义。 */
export const TASK_PHASES = ['todo', 'active', 'finished', 'cancelled'] as const

export type TaskPhase = (typeof TASK_PHASES)[number]

/** 任务的阶段语义是否已经结束（完成或取消）——「还能不能派活 / 重排 / 挂子任务」都看它。 */
export function isTaskOver(phase: TaskPhase): boolean {
  return phase === 'finished' || phase === 'cancelled'
}

/** 当前阶段的阶段语义（阶段缺失按「未开始」）。 */
export function taskPhaseOf(
  stage: { builtin?: BuiltinStageKey | null } | null | undefined,
): TaskPhase {
  if (stage === null || stage === undefined) return 'todo'
  switch (stageKindOf(stage)) {
    case 'pending':
      return 'todo'
    case 'active':
      return 'active'
    case 'done':
      return 'finished'
    case 'closed':
      return 'cancelled'
  }
}

/** 仅内置已完成 / 已取消分别对应 `done` / `cancelled`，其余阶段为 null。 */
export function terminalOutcomeOf(
  stage: { builtin?: BuiltinStageKey | null } | null | undefined,
): 'done' | 'cancelled' | null {
  const phase = taskPhaseOf(stage)
  if (phase === 'finished') return 'done'
  if (phase === 'cancelled') return 'cancelled'
  return null
}

/** 名称是否被内置阶段占用（自己添加的阶段不能叫这些名字）。 */
export function isBuiltinStageName(name: string): boolean {
  return BUILTIN_STAGE_KEYS.some((key) => BUILTIN_STAGE_NAMES[key] === name.trim())
}

/** 阶段名是选项去向的契约：重名会让 goto 目标有歧义；内核拒收与编辑器拦截共用此文案。 */
export function duplicateStageNameMessage(name: string): string {
  return `阶段名称「${name}」重复，请保持阶段名唯一`
}

/** `wake` 唤醒父智能体、`notify` 只通知等人、`complete` 父任务直接完成。 */
export const ON_CHILDREN_SETTLED = ['wake', 'notify', 'complete'] as const

export type OnChildrenSettled = (typeof ON_CHILDREN_SETTLED)[number]

/** 阶段是否允许 Agent 派生子任务：`off` = 一律丢弃；`agent` = 由 Agent 自决。 */
export const SPAWN_POLICIES = ['off', 'agent'] as const

export type SpawnPolicy = (typeof SPAWN_POLICIES)[number]

/** 与 `run.status` 正交：执行成功不等于业务通过。 */
export const GATE_VERDICTS = ['pass', 'fail'] as const

export type GateVerdict = (typeof GATE_VERDICTS)[number]

/** 验收条目上限：闸门阶段的判据清单，条数与单条长度由内核归一，UI 只做提示。 */
export const ACCEPTANCE_LIMITS = { maxItems: 12, maxChars: 200 } as const

/** 单轮超时（毫秒），缺省取全局值；低于 5 分钟易误杀推理，上限 4 小时作为烧钱护栏。 */
export const STAGE_TIMEOUT_LIMITS = { minMs: 5 * 60_000, maxMs: 240 * 60_000 } as const

/** `acceptance` 为 1 基验收序号；`pass` 要求每条验收都有 `exitCode=0` 的 check 指向。 */
export interface GateCheck {
  /** 实际执行的命令（如 `pnpm gate:pr`） */
  cmd: string
  exitCode: number
  /** 指向第 n 条验收（1 基）；省略 = 与验收条目无关的环境检查 */
  acceptance?: number
}

/** `fail` 达到 `maxFails` 后改为放行并打 `gate:degraded`；执行出错不消耗预算。 */
export interface JudgeConfig {
  /** 允许连续未通过的次数；null = 不设护栏 */
  maxFails: number | null
}

export interface JudgeInput {
  maxFails?: number | null
}

/** 离开阶段的触发条件（主去向表按它分组，恰好一条） */
export const STAGE_EXIT_GUARDS = ['done', 'errored', 'passed', 'failed'] as const

export type StageExitGuard = (typeof STAGE_EXIT_GUARDS)[number]

/** 主去向的动作：执行阶段不设轮次（无 `retry`） */
export const STAGE_EXIT_ACTIONS = ['goto', 'await', 'close'] as const

export type StageExitAction = (typeof STAGE_EXIT_ACTIONS)[number]

/** 主去向只能有一个；派单不终结本单，见 `StageHandoff`。 */
export type StagePrimary = { do: 'goto'; stageId: string } | { do: 'await' } | { do: 'close' }

/** 出口表：每个触发条件最多一条主去向；保存时由内核补齐缺省。 */
export type StageExits = Partial<Record<StageExitGuard, StagePrimary>>

/** `done` 仅限无判定阶段；`errored` 是执行错误，`passed` / `failed` 是业务判定，`manual` 是人工操作。 */
export const STAGE_HANDOFF_GUARDS = ['done', 'errored', 'passed', 'failed', 'manual'] as const

export type StageHandoffGuard = (typeof STAGE_HANDOFF_GUARDS)[number]

/** `inherit` 落回来源任务话题；`new` 开新隐式线程给独立事项。 */
export const STAGE_HANDOFF_THREAD_POLICIES = ['inherit', 'new'] as const

export type StageHandoffThreadPolicy = (typeof STAGE_HANDOFF_THREAD_POLICIES)[number]

/** 派单不终结本单；同一触发可同时推进本单并派新单。 */
export interface StageHandoff {
  on: StageHandoffGuard
  /** 目标工作流（不能是自身） */
  workflowId: string
  /** 目标阶段（必须属于 `workflowId`）；null = 目标工作流首个阶段 */
  stageId: string | null
  /** 只对 `manual` 有意义：拖到更前阶段（返工）不派单。缺省 = true */
  forwardOnly?: boolean
  /** 缺省 `inherit` 落回来源任务话题；`new` 开新隐式线程。 */
  thread?: StageHandoffThreadPolicy
}

export interface WorkflowStage {
  id: string
  workflowId: string
  name: string
  position: number
  entryMode: EntryMode
  agentId: string | null
  /** 仅 `entryMode='script'` 时必填，其余模式必须为 null。 */
  script?: StageScript | null
  builtin?: BuiltinStageKey | null
  /** 每个触发条件一条主去向；缺省项由内核补齐。 */
  exits: StageExits
  handoffs: StageHandoff[]
  /** 本阶段派生的子任务默认落点阶段；null = 父任务当前阶段 */
  subtaskStageId?: string | null
  /** 子任务全部结束时父任务处理；null = 按 entryMode 推断（agent→wake，否则 notify） */
  onChildrenSettled?: OnChildrenSettled | null
  /** 本阶段是否允许 Agent 派生子任务；null = 按 `agent` 处理 */
  spawnPolicy?: SpawnPolicy | null
  /** 按原样拼进阶段任务提示词；缺省按空串归一。 */
  instructions?: string
  /** 只属于闸门阶段，每项一句；`[]` 表示未声明验收，此时 `pass` 只要有全 0 的 `checks`。 */
  acceptance?: readonly string[]
  /** 毫秒；`null` 或缺省取全局超时。 */
  runTimeoutMs?: number | null
  /** 默认关闭，避免人工排队通知淹没真正的停机告警；内置阶段恒为 `false`。 */
  notifyOnPark?: boolean
  /** 低于此档位时流转跳过本阶段；内置阶段不参与过滤，缺省 `quick`。 */
  minTier?: WorkflowTier
  /** 非 null 时按回执 `verdict` 决定走 `exits.passed` 还是 `exits.failed`。 */
  judge: JudgeConfig | null
}

/** 出口表的一行（保存形态）：`stageIndex` 是 `stages` 数组下标。 */
export interface StageExitInput {
  on: StageExitGuard
  do: StageExitAction
  /** do='goto' 时的目标下标 */
  stageIndex?: number | null
}

export interface StageInput {
  /** 更新时回传既有阶段 id（保留历史、不重建）；新建时忽略 */
  id?: string
  name: string
  entryMode: EntryMode
  builtin?: BuiltinStageKey | null
  agentId?: string | null
  /** 阶段脚本（可空）：`entryMode='script'` 时必填，其余模式保存时归一为 null */
  script?: StageScript | null
  /** `stageIndex` 是 `stages` 数组下标；缺省触发由内核补齐。 */
  exits?: readonly StageExitInput[]
  handoffs?: readonly StageHandoff[]
  /** 子任务默认落点阶段 id（可空 = 父任务当前阶段；须属于本工作流） */
  subtaskStageId?: string | null
  /** 子任务全部结束时的父任务处理（可空 = 按 entryMode 推断） */
  onChildrenSettled?: OnChildrenSettled | null
  /** 是否允许 Agent 派生子任务（可空 = agent） */
  spawnPolicy?: SpawnPolicy | null
  /** 阶段要干什么（可空 = 空串）：本阶段具体事项，会拼进阶段任务提示词交给智能体 */
  instructions?: string
  /** 只有闸门阶段可配，非闸门配了整份拒收；超限由内核截断去重。 */
  acceptance?: readonly string[]
  /** 单轮运行超时（可空 = 全局缺省 60 min）：本阶段一次 run 的最长时长（毫秒） */
  runTimeoutMs?: number | null
  /** 进入本阶段时是否喊人（缺省 = 不喊）：只对非内置阶段有意义 */
  notifyOnPark?: boolean
  /** 最低档位（缺省 `quick` = 所有档都能进）：档位低于它的任务流转时跳过本阶段 */
  minTier?: WorkflowTier
  /** 判定者（可空 = 不判定）：非空时本阶段按回执 `verdict` 走 passed / failed 两侧 */
  judge?: JudgeInput | null
}

/** 按走错代价决定跳不跳阶段：`quick` 直接跑完，`standard` 加独立闸门，`full` 再加人工验收。 */
export const WORKFLOW_TIERS = ['quick', 'standard', 'full'] as const

export type WorkflowTier = (typeof WORKFLOW_TIERS)[number]

/** 写进 `task.tier_changed` 事实，事后可回答为什么这单变重了。 */
export const TIER_SIGNALS = [
  /** 入口默认档（规则 / 工作流配置） */
  'entry',
  /** 触受保护路径（schema / 迁移 / 公共契约） */
  'protected-path',
  /** 不可逆动作 */
  'irreversible',
  /** 波及面（文件数 / 跨模块） */
  'scope',
  /** 描述里没有可判定的验收条件 */
  'no-acceptance',
  /** 闸门连续未通过 */
  'gate-fails',
  /** 同一失败原因连续两轮 */
  'same-failure',
  /** 同阶段执行连续失败 */
  'run-fails',
  /** 本轮拆分数量超阈值 */
  'spawn-expand',
  /** 人手动设定 */
  'manual',
] as const

export type TierSignal = (typeof TIER_SIGNALS)[number]

export interface Workflow {
  id: string
  name: string
  description: string
  /** 缺省 `quick`；旧数据按它归一。 */
  defaultTier?: WorkflowTier
  createdAt: string
}

export interface WorkflowWithStages extends Workflow {
  stages: WorkflowStage[]
}

export interface WorkflowInput {
  name: string
  description?: string
  /** 手工任务的默认档位（缺省 `quick`） */
  defaultTier?: WorkflowTier
  stages: StageInput[]
}

// ---------- 任务 ----------

/** 规则任务记 `ruleId`，交接任务记来源任务与阶段，spawn 任务记父任务、批次与幂等键。 */
export const TASK_ORIGINS = ['manual', 'rule', 'handoff', 'spawn'] as const

export type TaskOrigin = (typeof TASK_ORIGINS)[number]

export interface Task {
  id: string
  title: string
  description: string
  workflowId: string
  /** 人建任务时必须指定；派生任务继承来源，旧数据按 null 归入「未归属」。 */
  projectId: string | null
  currentStageId: string | null
  /** 归档只表示不再追踪，不是完成；可逆且零业务后果。 */
  archivedAt: string | null
  /** 按闸门分别计数；别的闸门通过不清本项，否则下游闸门失败永远累计不到 `maxFails`。 */
  gateFailsByStage?: Record<string, number>
  /** 自动抬档只升不降；旧数据按 `quick` 归一。 */
  tier?: WorkflowTier
  /** 来源；v2 存量与手工任务为 `manual` */
  origin: TaskOrigin
  /** 命中/触发的规则；手工任务为 null */
  ruleId: string | null
  /** 规则入口键（同规则去重）；手工任务与无键规则触发为 null */
  externalRef: string | null
  /** 规则声明并落到任务上的标签（看板只读展示，不参与派活） */
  labels: string[]
  /** 所属线程：事件任务挂外部入口线程，手工任务挂隐式线程；旧行按 null 归一 */
  threadId: string | null
  /** 父任务（派生 / spawn 建的任务必填；无派生为 null）；看板据此展示任务树 */
  parentTaskId: string | null
  /** 派生出本任务的 run（`origin='spawn'` 时非 null；内核从 run.taskId 推导） */
  spawnedByRunId?: string | null
  /** 子任务批次（≥1；未分批为 null）。 */
  batchNo?: number | null
  /** spawn 幂等键（同一父任务下唯一；非 spawn 为 null） */
  spawnKey?: string | null
  /** 交接来源任务（`origin='handoff'` 时非 null）：本任务由哪个任务的阶段完成产出 */
  handoffFromTaskId: string | null
  /** 交接来源阶段（`origin='handoff'` 时非 null）：触发交接的阶段 id */
  handoffFromStageId: string | null
  /** 同一 run 只派一批；人工操作无 run，为 null。 */
  handoffFromRunId: string | null
  createdAt: string
  updatedAt: string
}

export interface TaskInput {
  title: string
  description?: string
  workflowId: string
  /** 给了就必须存在，工作目录取项目文件夹；省略或 null 为默认目录。 */
  projectId?: string | null
  /** 起始阶段；缺省为首阶段 */
  stageId?: string
  /** 人工挂子任务时的父任务 id（校验父存在、同工作流、active） */
  parentTaskId?: string
}

// ---------- 运行 ----------

/** `waiting` 已释放租约与并发位但仍算执行中。 */
export const RUN_STATUSES = [
  'queued',
  'running',
  'waiting',
  'succeeded',
  'failed',
  'cancelled',
] as const

export type RunStatus = (typeof RUN_STATUSES)[number]

/** 终态子集：执行器回执与宿主兜底只能落到这三个。 */
export const RUN_TERMINAL_STATUSES = ['succeeded', 'failed', 'cancelled'] as const

export type RunTerminalStatus = (typeof RUN_TERMINAL_STATUSES)[number]

/**
 * 运行失败归类：UI 按此给出可操作提示。
 * `executor_lost` 是 M2 新增的第 10 个取值（租约过期达 `maxAttempts` 后宿主兜底），
 * 只增不改，语义见 SPEC-kernel-流程与调度.md「调度」。
 */
export const RUN_ERROR_CODES = [
  'spawn_failed',
  'exit_nonzero',
  'run_failed',
  'timeout',
  'cancelled',
  'protocol_error',
  'no_result',
  'runtime_missing',
  'runtime_disabled',
  'executor_lost',
] as const

export type RunErrorCode = (typeof RUN_ERROR_CODES)[number]

/** 运行目的：`stage` = 阶段执行（挂任务），`chat` = 聊天轮次（挂对话）。 */
export const RUN_PURPOSES = ['stage', 'chat', 'assess'] as const

export type RunPurpose = (typeof RUN_PURPOSES)[number]

/** 运行事件类型（协议帧归一后的增量类型） */
export const RUN_EVENT_TYPES = ['status', 'text', 'thinking', 'tool_call', 'tool_result'] as const

export type RunEventType = (typeof RUN_EVENT_TYPES)[number]

/** 运行事件（协议帧归一）；IPC 事件流与 `run.frames` 事实的帧共用这一形状。 */
export interface RunEvent {
  seq: number
  type: RunEventType
  /** text / thinking 的增量文本 */
  text?: string
  /** tool_call / tool_result 的工具名 */
  tool?: string
  /** tool_call / tool_result 的调用 id */
  callId?: string
  /** tool_call 的参数（JSON 字符串） */
  input?: string
  /** tool_result 的输出 */
  output?: string
  /** tool_result 是否失败 */
  isError?: boolean
  /** status 事件的阶段文案（如 running） */
  status?: string
}

/** 主键 `(runId, seq)`，`Change.key` 为 `<runId>:<seq>`。 */
export interface RunEventRow extends RunEvent {
  runId: string
}

/** 一次运行的 token 用量（按协议帧累加；终态事实携带最终值覆盖） */
export interface RunUsage {
  inputTokens: number
  outputTokens: number
  cacheReadTokens: number
  cacheWriteTokens: number
}

/** 调度列只留投影行，不外露给 IPC。 */
export interface Run {
  id: string
  taskId: string
  stageId: string | null
  agentId: string | null
  /** 执行该 run 的运行时（运行时被删后置空） */
  runtimeId: string | null
  status: RunStatus
  prompt: string
  /** 最终文本输出（事件流的 text 汇总） */
  output: string
  error: string | null
  errorCode: RunErrorCode | null
  /** CLI 进程退出码；未能启动或超时后强杀为 null */
  exitCode: number | null
  /** 持久化判定证据供事后核对步骤与验收；非闸门轮次为 `[]`。 */
  checks?: GateCheck[]
  /** 协议会话 id（可用于续接） */
  sessionId: string | null
  usage: RunUsage | null
  /** 执行耗时（毫秒） */
  durationMs: number | null
  /** 实际权限可能被闸门抬到 `full`，不等于智能体配置的 `permissionMode`。 */
  access: Access
  startedAt: string | null
  endedAt: string | null
  createdAt: string
  /** 本轮执行目录；空串 = 宿主默认目录。 */
  cwd: string
  /** 本轮交付声明；未声明为 null。 */
  deliverables: RunDeliverables | null
}

/** `taskId=null` 是聊天 run；`attempt` 为当前领取次数，`attempts` 为累计失败次数。 */
export interface RunRow extends Omit<Run, 'taskId'> {
  purpose: RunPurpose
  taskId: string | null
  /** 非 null 表示脚本执行且 `agentId=null`；历史轮次自带快照，不受后续配置修改影响。 */
  script?: StageScript | null
  /** 聊天 run 挂的对话；阶段 run 为 null */
  conversationId: string | null
  /** 命中/触发来源（阶段 run 记规则版本；手工任务为 null/0） */
  ruleId: string | null
  rulesVersion: number
  /** 执行器键：取自运行时配置的 `executorKey`，决定「怎么调起」 */
  executorKey: string
  threadId: string | null
  /** 执行目录（来自项目 / 阶段配置，不由事件携带） */
  cwd: string
  skill: string | null
  /** 提示词里的资料文件引用（不是指令） */
  promptRef: string | null
  /** 触发本轮的原始事件 id（合并入口） */
  eventIds: string[]
  /** 跳数（事件被 Agent 再派生的层数） */
  hops: number
  /** 第几轮（续接递增，1 基） */
  turn: number
  /** 上一轮的协议会话 id；首轮为 null */
  resumeSessionId: string | null
  threadContextRef: string | null
  /** 入队事实的 seq（领取 FIFO 的稳定序号；由 `project` 在 run.queued 时写入） */
  queueSeq: number
  /** 本次领取凭证 `<runId>:<attempt>`；未领取/终态为 null */
  leaseId: string | null
  attempt: number
  attempts: number
  leaseUntil: string | null
  /** 最早可领取时刻（退避 / 等待回答后续接）；null = 立即可领 */
  notBefore: string | null
  /** 运行超时时刻（领取时写 `now + runTimeoutMs`，D5） */
  deadlineAt: string | null
  /** 已请求取消（`run.cancel_requested`），宿主管完终止流程后落终态 */
  cancelRequested: boolean
  /** 下游直接读结构化交付物，避免重新执行 git 考古。 */
  deliverables: RunDeliverables | null
}

/** 交付物条目上限（校验与提示词裁剪共用）。 */
export const DELIVERABLE_LIMITS = {
  /** 提交数上限 */
  maxCommits: 20,
  /** 文件路径数上限 */
  maxFiles: 40,
  /** 单个字符串（分支名 / 路径 / 提交）的码点上限 */
  maxChars: 200,
} as const

/** 阶段交付物（回执 `deliverables`）。落库后的形态：五项都在，没有的写 null / 空数组。 */
export interface RunDeliverables {
  /** 工作分支；不产分支的阶段为 null */
  branch: string | null
  /** 基线（如 `develop` / 某个 commit） */
  base: string | null
  /** git worktree 绝对路径；主目录原地交付为 null，脚本阶段据此切换工作目录。 */
  worktree: string | null
  /** 提交列表（短 hash 即可） */
  commits: string[]
  /** 产出/改动文件（相对项目根） */
  files: string[]
  /** 门禁证据（命令 + 退出码），与闸门 `checks` 同形 */
  gates: GateCheck[]
}

/** 输入可省略未产出的项，由归一补齐；与落库形态分开，避免缺项让下游读取崩溃。 */
export type RunDeliverablesInput = Partial<RunDeliverables>

/** 回执输入 → 落库形态：缺项补 `null` / `[]`，其余按原值（校验已挡过形状）。 */
export function normalizeDeliverables(input: RunDeliverablesInput): RunDeliverables {
  return {
    branch: input.branch ?? null,
    base: input.base ?? null,
    worktree: input.worktree ?? null,
    commits: [...(input.commits ?? [])],
    files: [...(input.files ?? [])],
    gates: [...(input.gates ?? [])],
  }
}

/** 运行权限级别（协议帧 access 语义；由智能体的 `permissionMode` 映射而来）。 */
export const ACCESS_LEVELS = ['read', 'edit', 'full'] as const

export type Access = (typeof ACCESS_LEVELS)[number]

/** 智能体权限模式 → 运行权限级别（派活时写进 `run.access`）。 */
export const ACCESS_BY_PERMISSION: Record<PermissionMode, Access> = {
  'read-only': 'read',
  'workspace-write': 'edit',
  'danger-full-access': 'full',
}

/** 反查（执行器按 `Turn.access` 还原 CLI 权限参数）；不在表里的按可写处理。 */
export function permissionModeOfAccess(access: Access): PermissionMode {
  switch (access) {
    case 'read':
      return 'read-only'
    case 'full':
      return 'danger-full-access'
    default:
      return 'workspace-write'
  }
}

// ---------- 卡片（审批） ----------

/** open `ask` 卡自 `createdAt` 起超过此时长未答即超时续跑；时钟须在到期时刻醒来。 */
export const CARD_TIMEOUT_MS = 20 * 60_000

export const CARD_STATUSES = ['open', 'answered', 'resolved'] as const

export type CardStatus = (typeof CARD_STATUSES)[number]

/** `delivered` 只需至少一个通道确认；`failed` 表示本轮全部通道失败。 */
export const CARD_DELIVERIES = ['pending', 'delivered', 'failed'] as const

export type CardDelivery = (typeof CARD_DELIVERIES)[number]

/**
 * 卡片类型（M12）：**通知口径的唯一判据**，不再靠「`options` 是否为空」隐式推断。
 *
 * - `ask`：要人作答（`options` 非空），阻塞 run 的续接——系统通知只对这种卡弹；
 * - `notice`：只知会（回执 `notices`，`options` 空），不阻塞续接、**不发系统通知**，
 *   只在应用内通知区与任务详情里出现（打扰级别人为「查看级」，见 SPEC-ai-workflow）；
 * - `stall`（M55）：机器自己走不动了（阶段无法推进 / 预算用尽），**不挂在任何等的 run 上**
 *   ——它问的不是业务问题，而是「这台机器在这条任务上停了，你来不来接手」。打扰口径与
 *   `ask` 相同（系统通知 / IM 都投），回答只表示「我知道了」，不续接任何 run。
 *
 * 老事实（M4–M11 落库）没有该字段，由 `kernel/project` 按当时的口径归一：
 * `options` 非空 = `ask`，否则 `notice`。
 */
export const CARD_KINDS = ['ask', 'notice', 'stall'] as const

export type CardKind = (typeof CARD_KINDS)[number]

/** 回答来源：`ui` = in-app 界面，`channel` = 通道插件回传（记 `card.answered.by`）。 */
export const CARD_ANSWER_VIA = ['ui', 'channel'] as const

/** 选项去向：选定带去向的选项后任务怎么流转；与选项下标平行存放。 */
export const OPTION_ACTION_KINDS = ['goto', 'retry', 'await', 'close'] as const

export type OptionActionKind = (typeof OPTION_ACTION_KINDS)[number]

export type OptionAction =
  { do: 'goto'; stage: string } | { do: 'retry' } | { do: 'await' } | { do: 'close' }

export type CardAnswerVia = (typeof CARD_ANSWER_VIA)[number]

/** 关闭原因：`agent` = 回执 `resolves`，`manual` = `card.resolve`，`cancelled` = run 取消。 */
export const CARD_RESOLVE_REASONS = ['agent', 'manual', 'cancelled', 'expired'] as const

export type CardResolveReason = (typeof CARD_RESOLVE_REASONS)[number]

/** 只记成功通道的引用；卡状态变化时需回到每处已发消息改口，失败账仍走聚合列。 */
export interface CardChannelRef {
  /** 该通道最后收到的卡片版本 */
  version: number
  /** 该通道最后看到的卡片状态：`open` → `answered` / `resolved` 也要回原消息改口 */
  status: CardStatus
  /** 通道侧引用（消息 id 等）：只作平台参数，不拼命令 / 模板 / HTML */
  ref: string
  /** 记录时刻（审计与排错用） */
  at: string
}

/**
 * `cards` 投影行（第 10 张投影表，M4）：带完整行由事实携带，`project` 只做
 * 「一行事实 → 一行投影」，重建无需回查。
 *
 * 卡片正文是智能体产出的文字：只能作为平台/通知 API 的参数，不得拼进命令行、
 * 脚本或 HTML（SPEC-plugins-接口-channel与app.md「channel」）。投递按 `(通道, id, version)` 去重：同一通道同一
 * 版本只投一次，更新（`version+1`）重新进 `pending`。
 */
export interface Card {
  id: string
  /** null 表示停机卡等不挂 run 的卡；按 run 聚合或续接的消费方必须先判空。 */
  runId: string | null
  /** 阶段 run 挂的任务；聊天 run 为 null */
  taskId: string | null
  /** 聊天 run 挂的对话；阶段 run 为 null */
  conversationId: string | null
  title: string
  text: string
  /** 卡片类型：`ask` = 要人作答并阻塞续接，`notice` = 只知会且不打扰，`stall` = 机器停机要人接手 */
  kind: CardKind
  /** 可选项文案；回答时回传下标。信息卡（`notices`）为空数组 */
  options: string[]
  /** 与 `options` 平行的选项去向；缺省或对应项为 null 表示该选项无去向（老数据按全无去向处理）。 */
  optionActions?: (OptionAction | null)[]
  /** 稳定键：同一 run 内同 key 的 open 卡再次出现时产 `card.updated` */
  key: string | null
  /** 卡片版本（1 基；更新 +1，投递按版本去重） */
  version: number
  status: CardStatus
  delivery: CardDelivery
  /** 最后一个成功投递的通道 ref（如 `in-app` / `desktop`）；从未投递为 null */
  deliveryRef: string | null
  /** 已尝试投递的次数（失败与成功都算）；老事实归一为 0 */
  deliveryAttempts: number
  /** 下一次重投时刻（仅「失败且未放弃」时有值）；送达或放弃后清空 */
  nextDeliveryAt: string | null
  /** 重投预算用尽：宿主不再自动补投，等人处理或等新版本 */
  deliveryGivenUp: boolean
  /** 按通道注册键记录成功投递引用；旧数据归一成空对象。 */
  deliveryRefs?: Record<string, CardChannelRef>
  /** 选中的选项下标（`answered` 后）；信息卡与未回答为 null */
  optionIndex: number | null
  /** 回答来源（`answered` 后）；未回答为 null */
  answeredBy: CardAnswerVia | null
  /** 通道回传的操作人标识，只作审计展示，不参与判定。 */
  answeredByRef?: string | null
  answeredAt: string | null
  createdAt: string
  updatedAt: string
}

// ---------- 对话 / 消息 ----------

/** 消息角色：user = 人发的，assistant = 智能体回的 */
export const CHAT_ROLES = ['user', 'assistant'] as const

export type ChatRole = (typeof CHAT_ROLES)[number]

/** 一段对话绑定一个智能体，不挂任务或阶段；项目为 null 表示默认目录。 */
export interface Conversation {
  id: string
  title: string
  agentId: string
  /** 新建时确定，之后不改；所属项目删除时归到默认目录。 */
  projectId: string | null
  /** `null` 表示独立对话；非空时聊天 run 继承话题，派生任务也落同话题。 */
  threadId?: string | null
  /** 上一轮的协议会话 id；下一轮用它续接，避免整段历史重发 */
  sessionId: string | null
  /** 非 null 表示已归档，聊天清单默认不展示。 */
  archivedAt?: string | null
  createdAt: string
  updatedAt: string
}

/** 一条聊天消息；`runId` 只出现在 `message.appended` 事实里（对话轮次归属），不进投影行 */
export interface Message {
  id: string
  conversationId: string
  role: ChatRole
  content: string
  /** 该条助手消息的失败原因（非零退出 / 超时 / 取消）；成功与用户消息为 null */
  error: string | null
  createdAt: string
}
