/** 宿主内置代码托管连接器的公开入口。 */
export {
  ConnectorError,
  connectorHttpStatus,
  isTransientConnectorError,
  type ConnectorErrorCode,
} from './error'
export { createGitHubConnector, resolveGitHubToken, type GitHubAuth } from './github'
export {
  createGitLabConnector,
  gitlabMatches,
  normalizePipelineStatus,
  resolveGitLabToken,
  type GitLabAuth,
} from './gitlab'
export { parseRemote } from './parse-remote'
export { redactingIo, redactSecrets, secretsOf } from './redact'
export {
  createCodeHostService,
  type CodeHostService,
  type CodeHostServiceOptions,
  type ConnectorHttpResponse,
} from './service'
export {
  ciPassedForMerge,
  latestMergeConfirmCard,
  runMergeGuard,
  type MergeGuardRunInput,
  type MergeGuardTarget,
} from './merge-guard'
export { rejectionReasons, runDoMerge, type DoMergeArgs, type DoMergeIo } from './do-merge'
export { runDeliver, type DeliverArgs, type DeliverIo } from './deliver'
export { createTokenRegistry, type TokenRegistry } from './token'
export type {
  CodeHostConnector,
  ConnectorCallContext,
  ConnectorContext,
  RemoteInfo,
  SubmitChangeInput,
  SubmitChangeOutput,
  CiStatusInput,
  CiStatusOutput,
  MergeStatusInput,
  MergeStatusOutput,
  MergeInput,
  MergeOutput,
} from './types'
export { cleanGitEnv, runGit, type GitResult, type GitRunner } from './git'
