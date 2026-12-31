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

/**
 * 四类复合操作。本票 GitHub 只实现提交变更；其余方法在对应平台适配器落地前
 * 一律以 ConnectorError('unsupported_operation') 拒绝，不留空壳成功路径。
 */
export interface CodeHostConnector {
  readonly platform: 'github' | 'gitlab'
  submitChange(input: SubmitChangeInput, ctx: ConnectorCallContext): Promise<SubmitChangeOutput>
  ciStatus(ctx: ConnectorCallContext): Promise<never>
  mergeStatus(ctx: ConnectorCallContext): Promise<never>
  merge(ctx: ConnectorCallContext): Promise<never>
}
