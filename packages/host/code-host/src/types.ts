/** 连接器统一接口：提交变更、查询 CI 状态、查询合并状态、合并；上下文由宿主令牌绑定。 */
import type { SubmitChangeRequest, SubmitChangeResult } from '@workbench/protocol/connector'

/** 宿主为阶段运行签发的身份：只含业务标识，不含任何平台凭据。 */
export interface ConnectorContext {
  runId: string
  taskId: string | null
  stageId: string | null
  leaseId: string
  cwd: string
  /** 工作区主分支；空串表示未设置。 */
  mainBranch: string
}

export interface RemoteInfo {
  host: string
  projectPath: string
}

/** 一次适配器调用拿到的上下文：令牌身份 + 已解析的仓库远端。 */
export interface ConnectorCallContext extends ConnectorContext {
  remote: RemoteInfo
}

export type SubmitChangeInput = SubmitChangeRequest

export type SubmitChangeOutput = SubmitChangeResult

/** CI 归一状态：`no_ci` 与 `waiting` 分开，供「等CI」宽限期逻辑区分无 CI 与未出结论。 */
export type CiState = 'waiting' | 'passed' | 'failed' | 'no_ci' | 'timed_out'

export interface CiCheckRef {
  name: string
  url: string
}

export interface CiStatusResult {
  platform: 'github' | 'gitlab'
  state: CiState
  /** 被检查的 head 提交号；无 pipeline 时也可能为空串。 */
  headSha: string
  /** 平台原始状态名（GitLab 为 head_pipeline.status），便于排查与展示。 */
  status: string
  /** 失败检查（含人工/阻塞等按失败处理的状态），带链接。 */
  failedChecks: CiCheckRef[]
  /** 失败或等待原因（人工/阻塞等写出状态名）。 */
  reason?: string
  /** PR/MR 链接。 */
  url?: string
}

export interface MergeStatusResult {
  platform: 'github' | 'gitlab'
  mergeable: boolean
  /** 平台原始状态名（GitLab 为 detailed_merge_status 或 merge_status）。 */
  status: string
  /** 不可合并原因（可读中文）；可合并时为空数组。 */
  reasons: string[]
}

export interface MergeResult {
  platform: 'github' | 'gitlab'
  merged: true
  number: number
  url: string
  head: string
  target: string
  /** 合并后的提交号；平台未返回时省略。 */
  sha?: string
  sourceBranchDeleted: boolean
  /** 不改变结论的警告（如删源分支失败）。 */
  warnings: string[]
}

/**
 * 四类复合操作。各平台适配器实现全部方法；能力不支持时以
 * ConnectorError('unsupported_operation') 拒绝，不留空壳成功路径。
 */
export interface CodeHostConnector {
  readonly platform: 'github' | 'gitlab'
  submitChange(input: SubmitChangeInput, ctx: ConnectorCallContext): Promise<SubmitChangeOutput>
  ciStatus(ctx: ConnectorCallContext): Promise<CiStatusResult>
  mergeStatus(ctx: ConnectorCallContext): Promise<MergeStatusResult>
  merge(ctx: ConnectorCallContext): Promise<MergeResult>
}
