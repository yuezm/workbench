/** 连接器服务：令牌校验 → 远端解析 → 平台适配器分派；HTTP 路由只调 handle。 */
import {
  CONNECTOR_PATHS,
  type SubmitChangeRequest,
  type SubmitChangeResult,
} from '@workbench/protocol/connector'
import { ConnectorError, connectorHttpStatus } from './error'
import { createGitHubConnector } from './github'
import { runGit, type GitRunner } from './git'
import { parseRemote } from './parse-remote'
import { createTokenRegistry, type TokenRegistry } from './token'
import type { CodeHostConnector, ConnectorCallContext, ConnectorContext } from './types'

export interface CodeHostServiceOptions {
  env: NodeJS.ProcessEnv
  fetch?: typeof fetch
  git?: GitRunner
}

export interface ConnectorHttpRequest {
  pathname: string
  /** 已从 Authorization 头取出的 Bearer 值；缺失为 null。 */
  token: string | null
  body: unknown
}

export interface ConnectorHttpResponse {
  status: number
  body: { ok: true; value: unknown } | { ok: false; error: { code: string; message: string } }
}

export interface CodeHostService {
  readonly tokens: TokenRegistry
  submitChange(token: string | null, input: SubmitChangeRequest): Promise<SubmitChangeResult>
  handle(request: ConnectorHttpRequest): Promise<ConnectorHttpResponse>
}

function readSubmitInput(body: unknown): SubmitChangeRequest {
  if (body === null || typeof body !== 'object') {
    throw new ConnectorError('invalid_request', '请求体必须是 JSON 对象')
  }
  const raw = body as Record<string, unknown>
  if (typeof raw.title !== 'string')
    throw new ConnectorError('invalid_request', '缺少 PR 标题（title）')
  if (raw.body !== undefined && typeof raw.body !== 'string') {
    throw new ConnectorError('invalid_request', 'PR 正文（body）必须是字符串')
  }
  if (raw.head !== undefined && typeof raw.head !== 'string') {
    throw new ConnectorError('invalid_request', '源分支（head）必须是字符串')
  }
  if (raw.target !== undefined && typeof raw.target !== 'string') {
    throw new ConnectorError('invalid_request', '目标分支（target）必须是字符串')
  }
  return {
    title: raw.title,
    body: typeof raw.body === 'string' ? raw.body : '',
    ...(typeof raw.head === 'string' ? { head: raw.head } : {}),
    ...(typeof raw.target === 'string' ? { target: raw.target } : {}),
  }
}

export function createCodeHostService(options: CodeHostServiceOptions): CodeHostService {
  const tokens = createTokenRegistry()
  const git = options.git ?? runGit
  const adapters: Partial<Record<'github' | 'gitlab', CodeHostConnector>> = {
    github: createGitHubConnector({ env: options.env, fetch: options.fetch, git }),
  }

  const resolveRemote = (cwd: string): ConnectorCallContext['remote'] => {
    const result = git(cwd, ['remote', 'get-url', 'origin'])
    const remote = result.code === 0 ? parseRemote(result.stdout) : null
    if (remote === null) {
      throw new ConnectorError('not_a_repo', '当前目录不是带 origin 远端的 git 仓库')
    }
    return remote
  }

  const callContext = (ctx: ConnectorContext): ConnectorCallContext => ({
    ...ctx,
    remote: resolveRemote(ctx.cwd),
  })

  const adapterOf = (ctx: ConnectorCallContext): CodeHostConnector => {
    if (ctx.remote.host !== 'github.com') {
      throw new ConnectorError('unsupported_platform', `暂不支持的代码托管平台：${ctx.remote.host}`)
    }
    return adapters.github as CodeHostConnector
  }

  const submitChange = async (
    token: string | null,
    input: SubmitChangeRequest,
  ): Promise<SubmitChangeResult> => {
    const ctx = token === null ? null : tokens.verify(token)
    if (ctx === null) throw new ConnectorError('unauthorized', '连接器令牌无效或已失效')
    const call = callContext(ctx)
    return adapterOf(call).submitChange(input, call)
  }

  const handle = async (request: ConnectorHttpRequest): Promise<ConnectorHttpResponse> => {
    try {
      if (request.pathname !== CONNECTOR_PATHS.submitChange) {
        throw new ConnectorError('not_found', `没有这个连接器接口：${request.pathname}`)
      }
      const value = await submitChange(request.token, readSubmitInput(request.body))
      return { status: 200, body: { ok: true, value } }
    } catch (error) {
      const failure =
        error instanceof ConnectorError
          ? error
          : new ConnectorError(
              'invalid_request',
              error instanceof Error ? error.message : String(error),
            )
      return {
        status: connectorHttpStatus(failure.code),
        body: { ok: false, error: { code: failure.code, message: failure.message } },
      }
    }
  }

  return { tokens, submitChange, handle }
}
