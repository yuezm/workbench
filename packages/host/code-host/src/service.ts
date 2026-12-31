/** 连接器服务：令牌校验 → 远端解析 → 平台适配器分派；HTTP 路由只调 handle。 */
import {
  CONNECTOR_PATHS,
  type SubmitChangeRequest,
  type SubmitChangeResult,
} from '@workbench/protocol/connector'
import { ConnectorError, connectorHttpStatus } from './error'
import { createGitHubConnector } from './github'
import { createGitLabConnector, gitlabMatches } from './gitlab'
import { runGit, type GitRunner } from './git'
import { parseRemote } from './parse-remote'
import { createTokenRegistry, type TokenRegistry } from './token'
import type {
  CiStatusResult,
  CodeHostConnector,
  ConnectorCallContext,
  ConnectorContext,
  MergeResult,
  MergeStatusResult,
} from './types'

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

export type ConnectorHttpResponse =
  | { status: number; body: { ok: true; value: unknown } }
  | { status: number; body: { ok: false; error: { code: string; message: string } } }

export interface CodeHostService {
  readonly tokens: TokenRegistry
  submitChange(token: string | null, input: SubmitChangeRequest): Promise<SubmitChangeResult>
  ciStatus(token: string | null): Promise<CiStatusResult>
  mergeStatus(token: string | null): Promise<MergeStatusResult>
  merge(token: string | null): Promise<MergeResult>
  handle(request: ConnectorHttpRequest): Promise<ConnectorHttpResponse>
}

function readString(raw: Record<string, unknown>, key: string, label: string): string | undefined {
  const value = raw[key]
  if (value === undefined) return undefined
  if (typeof value !== 'string') throw new ConnectorError('invalid_request', `${label}必须是字符串`)
  return value
}

function readSubmitInput(body: unknown): SubmitChangeRequest {
  if (body === null || typeof body !== 'object') {
    throw new ConnectorError('invalid_request', '请求体必须是 JSON 对象')
  }
  const raw = body as Record<string, unknown>
  const title = readString(raw, 'title', 'PR 标题（title）')
  if (title === undefined || title.trim() === '') {
    throw new ConnectorError('invalid_request', '缺少 PR 标题（title）')
  }
  const text = readString(raw, 'body', 'PR 正文（body）') ?? ''
  const head = readString(raw, 'head', '源分支（head）')
  const target = readString(raw, 'target', '目标分支（target）')
  return {
    title,
    body: text,
    ...(head === undefined ? {} : { head }),
    ...(target === undefined ? {} : { target }),
  }
}

export function createCodeHostService(options: CodeHostServiceOptions): CodeHostService {
  const tokens = createTokenRegistry()
  const git = options.git ?? runGit
  const adapters: Record<'github' | 'gitlab', CodeHostConnector> = {
    github: createGitHubConnector({ env: options.env, fetch: options.fetch, git }),
    gitlab: createGitLabConnector({ env: options.env, fetch: options.fetch, git }),
  }

  const resolveRemote = (cwd: string): ConnectorCallContext['remote'] => {
    const result = git(cwd, ['remote', 'get-url', 'origin'])
    const remote = result.code === 0 ? parseRemote(result.stdout) : null
    if (remote === null) {
      throw new ConnectorError('not_a_repo', '当前目录不是带 origin 远端的 git 仓库')
    }
    return remote
  }

  const adapterOf = (ctx: ConnectorCallContext): CodeHostConnector => {
    if (ctx.remote.host === 'github.com') return adapters.github
    if (gitlabMatches(options.env, ctx.remote.host)) return adapters.gitlab
    throw new ConnectorError('unsupported_platform', `暂不支持的代码托管平台：${ctx.remote.host}`)
  }

  const verify = (token: string | null): ConnectorContext => {
    const ctx: ConnectorContext | null = token === null ? null : tokens.verify(token)
    if (ctx === null) throw new ConnectorError('unauthorized', '连接器令牌无效或已失效')
    return ctx
  }

  const callOf = (ctx: ConnectorContext): ConnectorCallContext => ({
    ...ctx,
    remote: resolveRemote(ctx.cwd),
  })

  const submitChange = async (
    token: string | null,
    input: SubmitChangeRequest,
  ): Promise<SubmitChangeResult> => {
    const call = callOf(verify(token))
    return adapterOf(call).submitChange(input, call)
  }

  const ciStatus = async (token: string | null): Promise<CiStatusResult> => {
    const call = callOf(verify(token))
    return adapterOf(call).ciStatus(call)
  }

  const mergeStatus = async (token: string | null): Promise<MergeStatusResult> => {
    const call = callOf(verify(token))
    return adapterOf(call).mergeStatus(call)
  }

  const merge = async (token: string | null): Promise<MergeResult> => {
    const call = callOf(verify(token))
    return adapterOf(call).merge(call)
  }

  const dispatch = async (request: ConnectorHttpRequest): Promise<unknown> => {
    const { pathname } = request
    if (
      pathname !== CONNECTOR_PATHS.submitChange &&
      pathname !== CONNECTOR_PATHS.ciStatus &&
      pathname !== CONNECTOR_PATHS.mergeStatus &&
      pathname !== CONNECTOR_PATHS.merge
    ) {
      throw new ConnectorError('not_found', `没有这个连接器接口：${pathname}`)
    }
    // 先验令牌再看请求体：未授权调用不应从校验信息里探测请求形状。
    const ctx = verify(request.token)
    // 提交变更先校验请求体再解析远端：坏请求体不因目录不是仓库被误报成 not_a_repo。
    if (pathname === CONNECTOR_PATHS.submitChange) {
      const input = readSubmitInput(request.body)
      const call = callOf(ctx)
      return adapterOf(call).submitChange(input, call)
    }
    const call = callOf(ctx)
    const adapter = adapterOf(call)
    if (pathname === CONNECTOR_PATHS.ciStatus) return adapter.ciStatus(call)
    if (pathname === CONNECTOR_PATHS.mergeStatus) return adapter.mergeStatus(call)
    return adapter.merge(call)
  }

  const handle = async (request: ConnectorHttpRequest): Promise<ConnectorHttpResponse> => {
    try {
      const value = await dispatch(request)
      return { status: 200, body: { ok: true, value } }
    } catch (error) {
      const failure =
        error instanceof ConnectorError
          ? error
          : new ConnectorError('internal', error instanceof Error ? error.message : String(error))
      return {
        status: connectorHttpStatus(failure.code),
        body: { ok: false, error: { code: failure.code, message: failure.message } },
      }
    }
  }

  return { tokens, submitChange, ciStatus, mergeStatus, merge, handle }
}
