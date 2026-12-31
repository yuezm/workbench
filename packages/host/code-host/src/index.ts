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
export { redactSecrets } from './redact'
export { createCodeHostService, type CodeHostService, type ConnectorHttpResponse } from './service'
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
