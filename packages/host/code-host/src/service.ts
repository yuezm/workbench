/** 连接器服务：令牌校验 → 远端解析 → 平台适配器分派；HTTP 路由只调 handle。 */
import {
  CONNECTOR_PATHS,
  type CiStatusRequest,
  type CiStatusResult,
  type ConnectorPath,
  type MergeGuardResult,
  type MergeRequest,
  type MergeResult,
  type MergeStatusRequest,
  type MergeStatusResult,
  type PrSelector,
  type SubmitChangeRequest,
  type SubmitChangeResult,
} from '@workbench/protocol/connector'
import type { Card } from '@workbench/protocol/entities'
import { ConnectorError, connectorHttpStatus } from './error'
import { createGitHubConnector } from './github'
import { createGitLabConnector, gitlabMatches } from './gitlab'
import { runGit, type GitRunner } from './git'
import { parseRemote } from './parse-remote'
import { latestMergeConfirmCard, runMergeGuard, type MergeGuardTarget } from './merge-guard'
import { createTokenRegistry, type TokenRegistry } from './token'
import type { CodeHostConnector, ConnectorCallContext, ConnectorContext } from './types'

export interface CodeHostServiceOptions {
  env: NodeJS.ProcessEnv
  fetch?: typeof fetch
  git?: GitRunner
  /** 按任务查询全部卡片（宿主 store 的 cards.byTask）；未注入时合并护栏找不到确认卡一律拒绝。 */
  cardsOfTask?: (taskId: string) => readonly Card[]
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
  ciStatus(token: string | null, input?: CiStatusRequest): Promise<CiStatusResult>
  mergeStatus(token: string | null, input?: MergeStatusRequest): Promise<MergeStatusResult>
  merge(token: string | null, input?: MergeRequest): Promise<MergeResult>
  mergeGuard(token: string | null, input?: PrSelector): Promise<MergeGuardResult>
  /**
   * 只验令牌（HTTP 层在读请求体之前调用）：通过返回 null，否则返回与 handle 同形的错误信封。
   * 这样未授权调用不会因请求体非法先得到 400/413，而是直接 401。
   */
  authorize(token: string | null): ConnectorHttpResponse | null
  handle(request: ConnectorHttpRequest): Promise<ConnectorHttpResponse>
}

const KNOWN_PATHS: ReadonlySet<string> = new Set(Object.values(CONNECTOR_PATHS))

function readString(raw: Record<string, unknown>, key: string, label: string): string | undefined {
  const value = raw[key]
  if (value === undefined) return undefined
  if (typeof value !== 'string') throw new ConnectorError('invalid_request', `${label}必须是字符串`)
  return value
}

function readSubmitInput(body: unknown): SubmitChangeRequest {
  if (body === null || typeof body !== 'object' || Array.isArray(body)) {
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

/** PR 选择参数（查 CI / 查合并状态 / 合并共用）：全部可省略，省略时由适配器按当前分支与主分支定位。 */
function readSelector(body: unknown): PrSelector & { headSha?: string } {
  if (body === null || typeof body !== 'object' || Array.isArray(body)) {
    throw new ConnectorError('invalid_request', '请求体必须是 JSON 对象')
  }
  const raw = body as Record<string, unknown>
  const number = raw.number
  if (
    number !== undefined &&
    (typeof number !== 'number' || !Number.isInteger(number) || number <= 0)
  ) {
    throw new ConnectorError('invalid_request', 'PR 编号（number）必须是正整数')
  }
  const head = readString(raw, 'head', '源分支（head）')
  const target = readString(raw, 'target', '目标分支（target）')
  const headSha = readString(raw, 'headSha', '期望的 head 提交号（headSha）')
  return {
    ...(number === undefined ? {} : { number }),
    ...(head === undefined ? {} : { head }),
    ...(target === undefined ? {} : { target }),
    ...(headSha === undefined ? {} : { headSha }),
  }
}

function splitSelector(raw: PrSelector & { headSha?: string }): {
  selector: PrSelector
  headSha?: string
} {
  const { headSha, ...selector } = raw
  return headSha === undefined ? { selector } : { selector, headSha }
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

  const ciStatus = async (
    token: string | null,
    input: CiStatusRequest = {},
  ): Promise<CiStatusResult> => {
    const call = callOf(verify(token))
    return adapterOf(call).ciStatus(call, input)
  }

  const mergeStatus = async (
    token: string | null,
    input: MergeStatusRequest = {},
  ): Promise<MergeStatusResult> => {
    const call = callOf(verify(token))
    return adapterOf(call).mergeStatus(call, input)
  }

  const merge = async (token: string | null, input: MergeRequest = {}): Promise<MergeResult> => {
    const call = callOf(verify(token))
    return adapterOf(call).merge(call, input)
  }

  /** 合并护栏：确认卡 → CI → head → 可合并性 → 平台合并；定位仓库/平台失败也归为拒绝结果。 */
  const mergeGuardOf = async (
    ctx: ConnectorContext,
    input: PrSelector,
  ): Promise<MergeGuardResult> => {
    const cards = ctx.taskId === null ? [] : (options.cardsOfTask?.(ctx.taskId) ?? [])
    const card = latestMergeConfirmCard(cards)
    let target: MergeGuardTarget
    try {
      const call = callOf(ctx)
      target = { kind: 'ready', adapter: adapterOf(call), call }
    } catch (error) {
      const failure =
        error instanceof ConnectorError
          ? error
          : new ConnectorError('internal', error instanceof Error ? error.message : String(error))
      target = {
        kind: 'unavailable',
        reason: `无法定位仓库或代码托管平台：${failure.message}`,
        detail: failure.code,
      }
    }
    return runMergeGuard({ selector: input, card, target })
  }

  const mergeGuard = async (
    token: string | null,
    input: PrSelector = {},
  ): Promise<MergeGuardResult> => mergeGuardOf(verify(token), input)

  type ParsedBody =
    | { path: 'submit'; input: SubmitChangeRequest }
    | { path: 'ciStatus'; selector: PrSelector }
    | { path: 'mergeStatus'; selector: PrSelector }
    | { path: 'merge'; input: MergeRequest }
    | { path: 'mergeGuard'; selector: PrSelector }

  /** 按路由解析并校验请求体；解析在远端解析之前，非法请求体先报 invalid_request。 */
  const parseBody = (pathname: ConnectorPath, body: unknown): ParsedBody => {
    if (pathname === CONNECTOR_PATHS.submitChange) {
      return { path: 'submit', input: readSubmitInput(body) }
    }
    const { selector, headSha } = splitSelector(readSelector(body))
    if (pathname === CONNECTOR_PATHS.ciStatus) return { path: 'ciStatus', selector }
    if (pathname === CONNECTOR_PATHS.mergeStatus) return { path: 'mergeStatus', selector }
    if (pathname === CONNECTOR_PATHS.mergeGuard) return { path: 'mergeGuard', selector }
    return { path: 'merge', input: headSha === undefined ? selector : { ...selector, headSha } }
  }

  /** 平台分派只覆盖普通操作；护栏在 handle 中单独处理，这里用 Exclude 保证 switch 穷尽。 */
  const dispatch = (
    parsed: Exclude<ParsedBody, { path: 'mergeGuard' }>,
    call: ConnectorCallContext,
  ): Promise<unknown> => {
    // 分派到统一适配器接口：未实现该操作的平台适配器会以 unsupported_operation 拒绝。
    const adapter = adapterOf(call)
    switch (parsed.path) {
      case 'submit':
        return adapter.submitChange(parsed.input, call)
      case 'ciStatus':
        return adapter.ciStatus(call, parsed.selector)
      case 'mergeStatus':
        return adapter.mergeStatus(call, parsed.selector)
      case 'merge':
        return adapter.merge(call, parsed.input)
    }
  }

  const errorResponse = (error: unknown): ConnectorHttpResponse => {
    const failure =
      error instanceof ConnectorError
        ? error
        : new ConnectorError('internal', error instanceof Error ? error.message : String(error))
    return {
      status: connectorHttpStatus(failure.code),
      body: { ok: false, error: { code: failure.code, message: failure.message } },
    }
  }

  const authorize = (token: string | null): ConnectorHttpResponse | null => {
    try {
      verify(token)
      return null
    } catch (error) {
      return errorResponse(error)
    }
  }

  const handle = async (request: ConnectorHttpRequest): Promise<ConnectorHttpResponse> => {
    try {
      if (!KNOWN_PATHS.has(request.pathname)) {
        throw new ConnectorError('not_found', `没有这个连接器接口：${request.pathname}`)
      }
      // 先验令牌再看请求体：未授权调用不应从校验信息里探测请求形状。
      const ctx = verify(request.token)
      const parsed = parseBody(request.pathname as ConnectorPath, request.body)
      const value =
        parsed.path === 'mergeGuard'
          ? await mergeGuardOf(ctx, parsed.selector)
          : await dispatch(parsed, callOf(ctx))
      return { status: 200, body: { ok: true, value } }
    } catch (error) {
      return errorResponse(error)
    }
  }

  return { tokens, submitChange, ciStatus, mergeStatus, merge, mergeGuard, authorize, handle }
}
