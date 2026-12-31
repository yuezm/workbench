/** 代码托管连接器与阶段子进程之间的协议：环境键、令牌前缀与四类复合操作的请求/应答形状。 */
export const CONNECTOR_ENV_KEYS = {
  url: 'WORKBENCH_CONNECTOR_URL',
  tokenKey: 'WORKBENCH_CONNECTOR_TOKEN',
  taskId: 'WORKBENCH_CONNECTOR_TASK_ID',
  stageId: 'WORKBENCH_CONNECTOR_STAGE_ID',
  stateDir: 'WORKBENCH_CONNECTOR_STATE_DIR',
} as const

/** 阶段子进程环境里宿主注入的连接器键：子进程自带同名键一律剔除。 */
export const CONNECTOR_RESERVED_ENV_KEYS: readonly string[] = [
  CONNECTOR_ENV_KEYS.url,
  CONNECTOR_ENV_KEYS.tokenKey,
  CONNECTOR_ENV_KEYS.taskId,
  CONNECTOR_ENV_KEYS.stageId,
  CONNECTOR_ENV_KEYS.stateDir,
]

/** 短期令牌前缀；服务端据此与主 API 口令区分，令牌本身只经 Authorization 头传递。 */
export const CONNECTOR_TOKEN_PREFIX = 'wbc_'

export const CONNECTOR_PATHS = {
  submitChange: '/api/connector/submit-change',
  ciStatus: '/api/connector/ci-status',
  mergeStatus: '/api/connector/merge-status',
  merge: '/api/connector/merge',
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
  platform: 'github' | 'gitlab'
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
  platform: 'github' | 'gitlab'
  pr: PullRequestRef
  status: CiOverallStatus
  scope: CiCheckScope
  /** 没有任何检查（无 CI）：status 仍为 waiting、checks 为空，宽限期由「等CI」命令处理。 */
  noChecks: boolean
  headSha: string
  checks: CiCheckResult[]
}

export interface MergeStatusResult {
  platform: 'github' | 'gitlab'
  pr: PullRequestRef
  mergeable: boolean
  /** 不可合并原因（中文可读）；可合并时为空数组。 */
  reasons: string[]
  /** 平台原始可合并状态（GitHub mergeable_state），读不到为 null。 */
  mergeableState: string | null
}

export interface MergeResult {
  platform: 'github' | 'gitlab'
  merged: true
  pr: PullRequestRef
  mergeCommitSha: string | null
  sourceBranchDeleted: boolean
  /** 不改变「已合并」结论的警告（如删源分支失败、受保护分支跳过删除）。 */
  warnings: string[]
}
