/** 代码托管连接器与阶段子进程之间的协议：环境键、令牌前缀与四类复合操作的请求/应答形状。 */
export const CONNECTOR_ENV_KEYS = {
  url: 'WORKBENCH_CONNECTOR_URL',
  tokenKey: 'WORKBENCH_CONNECTOR_TOKEN',
  taskId: 'WORKBENCH_CONNECTOR_TASK_ID',
  stageId: 'WORKBENCH_CONNECTOR_STAGE_ID',
  stateDir: 'WORKBENCH_CONNECTOR_STATE_DIR',
  /** 连接器 CLI 单文件产物的绝对路径；智能体指令据此调用，不依赖工作目录。 */
  cli: 'WORKBENCH_CONNECTOR_CLI',
} as const

/** 阶段子进程环境里宿主注入的连接器键：子进程自带同名键一律剔除。 */
export const CONNECTOR_RESERVED_ENV_KEYS: readonly string[] = [
  CONNECTOR_ENV_KEYS.url,
  CONNECTOR_ENV_KEYS.tokenKey,
  CONNECTOR_ENV_KEYS.taskId,
  CONNECTOR_ENV_KEYS.stageId,
  CONNECTOR_ENV_KEYS.stateDir,
  CONNECTOR_ENV_KEYS.cli,
]

/** 短期令牌前缀；服务端据此与主 API 口令区分，令牌本身只经 Authorization 头传递。 */
export const CONNECTOR_TOKEN_PREFIX = 'wbc_'

/** 代码托管平台标识（不透明字符串：协议层不限定具体平台产品，由适配器给出自己的平台名）。 */
export type CodeHostPlatform = string

export const CONNECTOR_PATHS = {
  submitChange: '/api/connector/submit-change',
  ciStatus: '/api/connector/ci-status',
  mergeStatus: '/api/connector/merge-status',
  merge: '/api/connector/merge',
  mergeGuard: '/api/connector/merge-guard',
} as const

export type ConnectorPath = (typeof CONNECTOR_PATHS)[keyof typeof CONNECTOR_PATHS]

export interface SubmitChangeRequest {
  title: string
  body: string
  /** 源分支；省略时取当前仓库 HEAD 的分支名。 */
  head?: string
  /** 目标分支；省略时取工作区主分支。 */
  target?: string
}

export interface SubmitChangeResult {
  action: 'created' | 'updated'
  platform: CodeHostPlatform
  number: number
  url: string
  head: string
  target: string
}

/** 定位一个 PR/MR：显式编号优先；否则按源分支（缺省取当前分支）与目标分支（缺省取工作区主分支）查找。 */
export interface PrSelector {
  number?: number
  head?: string
  target?: string
}

export type CiStatusRequest = PrSelector

export type MergeStatusRequest = PrSelector

export interface MergeRequest extends PrSelector {
  /** 期望的 head 提交号；给出时随合并请求传给平台做 head 护栏（平台不匹配即拒绝合并）。 */
  headSha?: string
}

export interface PullRequestRef {
  number: number
  url: string
  headSha: string
  head: string
  target: string
}

export type CiOverallStatus = 'waiting' | 'passed' | 'failed' | 'timeout'

/** 判定范围：required=只看仓库配置的必过检查；all=PR head 上的全部检查；none=没有任何检查。 */
export type CiCheckScope = 'required' | 'all' | 'none'

export interface CiCheckResult {
  name: string
  url: string | null
  state: 'passed' | 'failed' | 'waiting'
  /** 平台原始状态/结论名（如 failure、cancelled、pending），失败卡里可原样写出。 */
  raw: string
}

export interface CiStatusResult {
  platform: CodeHostPlatform
  pr: PullRequestRef
  status: CiOverallStatus
  scope: CiCheckScope
  /** 没有任何检查（无 CI）：status 仍为 waiting、checks 为空，宽限期由「等CI」命令处理。 */
  noChecks: boolean
  headSha: string
  checks: CiCheckResult[]
}

export interface MergeStatusResult {
  platform: CodeHostPlatform
  pr: PullRequestRef
  mergeable: boolean
  /** 不可合并原因（中文可读）；可合并时为空数组。 */
  reasons: string[]
  /** 平台原始可合并状态（如各平台的 mergeable 状态名），读不到为 null。 */
  mergeableState: string | null
}

export interface MergeResult {
  platform: CodeHostPlatform
  merged: true
  pr: PullRequestRef
  mergeCommitSha: string | null
  sourceBranchDeleted: boolean
  /** 不改变「已合并」结论的警告（如删源分支失败、受保护分支跳过删除）。 */
  warnings: string[]
}

/** 合并护栏拒绝原因码（合并执行命令据此写失败卡；平台接口报错也归为拒绝结果而非 HTTP 错误）。 */
export type MergeGuardRejectCode =
  | 'no_confirm_card'
  | 'confirm_card_open'
  | 'confirm_card_not_approved'
  | 'confirm_head_unknown'
  | 'ci_error'
  | 'ci_not_passed'
  | 'head_changed'
  | 'not_mergeable'
  | 'platform_error'
  | 'merge_failed'

/**
 * 合并护栏执行结果（「合并」脚本阶段命令 do-merge 调用）：
 * 全部护栏通过且平台合并成功为 decision='merged'；任一项不满足或平台报错为 decision='rejected'，
 * 带中文 reasons 与（已知时的）PR 链接，绝不静默合并。
 */
export type MergeGuardResult =
  | {
      decision: 'merged'
      platform: CodeHostPlatform
      pr: PullRequestRef
      /** PR/MR 链接（即 pr.url，失败卡与成功摘要共用口径）。 */
      prUrl: string
      code: null
      reasons: []
      detail: null
      merge: MergeResult
    }
  | {
      decision: 'rejected'
      platform: CodeHostPlatform | null
      /** 平台查询成功时的 PR 引用；未查询或查询失败为 null。 */
      pr: PullRequestRef | null
      /** PR/MR 链接：优先平台返回，其次从确认卡正文解析；都没有为 null。 */
      prUrl: string | null
      code: MergeGuardRejectCode
      /** 中文原因列表（失败卡正文逐条列出）。 */
      reasons: string[]
      /** 补充详情（错误码、错误消息或 head 对比）；无则 null。 */
      detail: string | null
      merge: null
    }
