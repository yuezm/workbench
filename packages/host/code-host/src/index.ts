/** 宿主内置代码托管连接器的公开入口。 */
export { ConnectorError, connectorHttpStatus, type ConnectorErrorCode } from './error'
export { createGitHubConnector, resolveGitHubToken, type GitHubAuth } from './github'
export {
  createGitLabConnector,
  gitlabMatches,
  normalizePipelineStatus,
  resolveGitLabToken,
  type GitLabAuth,
} from './gitlab'
export { parseRemote } from './parse-remote'
export { redactSecrets } from './redact'
export { createCodeHostService, type CodeHostService, type ConnectorHttpResponse } from './service'
export { createTokenRegistry, type TokenRegistry } from './token'
export type {
  CiCheckRef,
  CiState,
  CiStatusResult,
  CodeHostConnector,
  ConnectorCallContext,
  ConnectorContext,
  MergeResult,
  MergeStatusResult,
  RemoteInfo,
  SubmitChangeInput,
  SubmitChangeOutput,
} from './types'
export { cleanGitEnv, runGit, type GitResult, type GitRunner } from './git'
