/** 规则整批替换时非法输入整批拒绝，旧版继续生效；工作流目标建任务，cron 智能体 / 脚本目标直接执行。 */
import type { Authority } from './authority'
import type { RunStatus, StageScript } from './entities'

/** 规则字段上限（renderer / 内核共用；超限拒收，不截断）。 */
export const RULE_LIMITS = {
  rules: 100,
  /** renderer 生成，内核校验唯一与非空。 */
  id: 128,
  name: 80,
  /** 事件来源（`*` 或小写标识） */
  source: 64,
  types: 20,
  typePattern: 100,
  labels: 10,
  label: 32,
  prompt: 2000,
  /** 同规则并行数上限。 */
  parallel: 8,
  cron: 100,
} as const

/** 任务标题默认取事件 `subject`，也可取 `summary`。 */
export const RULE_TITLE_FROM = ['subject', 'summary'] as const
export type RuleTitleFrom = (typeof RULE_TITLE_FROM)[number]

/** 线程归并键默认取 `subject`。 */
export const RULE_THREAD_KEY_FROM = ['subject', 'externalRef'] as const
export type RuleThreadKeyFrom = (typeof RULE_THREAD_KEY_FROM)[number]

export const RULE_ON_EXISTING = ['reuse-task', 'new-task'] as const
export type RuleOnExisting = (typeof RULE_ON_EXISTING)[number]

/** 默认事件规则按 `subject` 合并。 */
export const RULE_MERGE = ['subject', 'none'] as const
export type RuleMerge = (typeof RULE_MERGE)[number]

/** `source` 精确匹配或 `*`；`types` 支持精确、`*` 与前缀 `x.*`。 */
export interface RuleEventWhen {
  source: string
  types: string[]
}

/** 5 字段 cron 表达式；非法则整批拒绝。 */
export interface RuleCronWhen {
  cron: string
}

export interface RuleWorkflowTarget {
  workflowId: string
  stageId?: string
  /** 缺省时任务 `projectId=null`，界面归入「未归属」。 */
  projectId?: string
  task?: {
    titleFrom?: RuleTitleFrom
    labels?: string[]
  }
  thread?: {
    keyFrom: RuleThreadKeyFrom
    onExisting?: RuleOnExisting
  }
}

/** 定时任务直接执行智能体：到点新建对话并投一轮，不经过工作流。 */
export interface RuleAgentTarget {
  agentId: string
  projectId?: string
}

/** 定时任务直接执行一段脚本：到点按快照产独立脚本 run，不建任务 / 对话、不推进工作流。 */
export interface RuleScriptTarget {
  script: StageScript
  projectId?: string
}

export type RuleTarget = RuleWorkflowTarget | RuleAgentTarget | RuleScriptTarget

const hasTargetValue = (value: unknown): boolean => value !== undefined && value !== null

export const isAgentTarget = (target: RuleTarget): target is RuleAgentTarget =>
  hasTargetValue((target as Partial<RuleAgentTarget>).agentId)

export const isScriptTarget = (target: RuleTarget): target is RuleScriptTarget =>
  hasTargetValue((target as Partial<RuleScriptTarget>).script)

export const isWorkflowTarget = (target: RuleTarget): target is RuleWorkflowTarget =>
  hasTargetValue((target as Partial<RuleWorkflowTarget>).workflowId)

/**
 * 自动化规则（SPEC-kernel-流程与调度.md「规则」）。
 * `when` 二选一：事件条件或 cron；同一事件命中多条规则时全部建任务，不排序。
 * `to` 三选一：工作流目标（建任务）、智能体目标或脚本目标（仅 cron，直接执行）。
 */
export interface AutomationRule {
  id: string
  name: string
  when: RuleEventWhen | RuleCronWhen
  to: RuleTarget
  /** 追加到本轮任务提示词的规则说明（固定文本，不拼外部事件正文） */
  prompt?: string
  /** 同规则并行数（缺省 1）。 */
  parallel?: number
  merge?: RuleMerge
  enabled: boolean
}

export const isCronRule = (rule: AutomationRule): rule is AutomationRule & { when: RuleCronWhen } =>
  'cron' in rule.when

export interface RulePreviewMatch {
  ruleId: string
  ruleName: string
  enabled: boolean
  /** 目标工作流；目标已删时为 null */
  workflowId: string | null
  /** 起始阶段（缺省首阶段）；目标阶段已删时为 null */
  stageId: string | null
  title: string
  threadKey: string
}

/** 预演无副作用；停用规则和目标失效也照实列出，避免用户误以为没有命中。 */
export interface RulePreview {
  matches: RulePreviewMatch[]
  /** 至少一条启用规则且落点有效时才为真（预演不判断当前并发/线程状态） */
  wouldCreate: boolean
}

/** 定时规则的下一次触发（`rules.next` 视图）：`nextAt=null` = 表达式非法或已停用。 */
export interface RuleNextFire {
  ruleId: string
  enabled: boolean
  nextAt: string | null
}

/** 规则最近运行摘要的文件输出上限（`rules.runs` 视图按码点截断后加省略号）。 */
export const RULE_RUN_OUTPUT_MAX = 400

/** 单条规则最近一次运行的摘要（`rules.runs` 视图）；不含提示词与事件流。 */
export interface RuleRunSummary {
  id: string
  status: RunStatus
  taskId: string | null
  conversationId: string | null
  /** 输出原文按 `RULE_RUN_OUTPUT_MAX` 截断；超长时末尾加 `…`。错误文案同样截断。 */
  output: string
  error: string | null
  createdAt: string
  startedAt: string | null
  endedAt: string | null
}

/** 当前规则集中有运行记录的规则（`rules.runs` 视图，按 ruleId 升序）。 */
export interface RuleRuns {
  ruleId: string
  lastRun: RuleRunSummary
  /** 仍存在的关联对话（按创建时间升序去重），供清理对话后删除智能体。 */
  conversationIds: string[]
  /** 最近一次定时触发未执行时的原因；最近触发已执行或还没有触发记录时省略。 */
  lastFireSkippedReason?: string
}
/** `id` 为 `<ruleId>:<eventId>`；补跑只标 `replayedAt`，保留审计行。 */
export interface EventSkipRow {
  id: string
  ruleId: string
  eventId: string
  /** 跳过时的规则集版本 */
  version: number
  skippedAt: string
  replayedAt: string | null
}
/** 整批替换；规则删空后版本仍保留在同一行。 */
export interface RuleSetRow {
  id: 'current'
  version: number
  /** 本次替换的事实时间（cron 规则首次触发的基线） */
  replacedAt: string
  rules: AutomationRule[]
  /** 与规则集同版本线；缺省用兼容模式，`Mandate.policyVersion` 即此 `version`。 */
  authority?: Authority
}

/** 只记 cron 触发；`scheduledFor` 用于去重与只补最近一次，`taskId=null` 表示仅记账。 */
export interface RuleFireRow {
  id: string
  ruleId: string
  version: number
  scheduledFor: string
  firedAt: string
  taskId: string | null
}

export interface RuleSetView {
  version: number
  rules: AutomationRule[]
}
