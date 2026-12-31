/** GitHub 适配器：提交变更（推送 + 建/复用 PR）、查询 CI 状态、查询合并状态、合并。 */
import { spawnSync } from 'node:child_process'
import { isValidBranchName } from '@workbench/protocol/branch'
import type {
  CiCheckResult,
  CiCheckScope,
  CiOverallStatus,
  CiStatusRequest,
  CiStatusResult,
  MergeRequest,
  MergeResult,
  MergeStatusRequest,
  MergeStatusResult,
  PrSelector,
  PullRequestRef,
  SubmitChangeRequest,
  SubmitChangeResult,
} from '@workbench/protocol/connector'
import { ConnectorError } from './error'
import { runGit, type GitRunner } from './git'
import { redactSecrets } from './redact'
import type { CodeHostConnector, ConnectorCallContext } from './types'

export interface GitHubAuth {
  token: string
  source: 'GH_TOKEN' | 'GITHUB_TOKEN' | 'gh auth token'
}

export interface GitHubDeps {
  env: NodeJS.ProcessEnv
  fetch?: typeof fetch
  git?: GitRunner
}

const DEFAULT_API_BASE = 'https://api.github.com'

/** 合并后永不删除的源分支：主干与发布分支误删代价最高。 */
const PROTECTED_SOURCE = /^(main|master|develop|release\/.+)$/u

/** 检查运行的结论里视为通过的几种；其余非空结论（失败、取消、超时、出错等）都按失败。 */
const PASSING_CONCLUSIONS = new Set(['success', 'neutral', 'skipped'])

function ghAuthToken(env: NodeJS.ProcessEnv): string {
  const gh = spawnSync('gh', ['auth', 'token'], {
    env,
    encoding: 'utf8',
    windowsHide: true,
    shell: process.platform === 'win32',
  })
  return gh.status === 0 ? String(gh.stdout).trim() : ''
}

/** 凭据解析顺序：GH_TOKEN → GITHUB_TOKEN → gh auth token；缺失返回 null，绝不回显已有值。 */
export function resolveGitHubToken(env: NodeJS.ProcessEnv): GitHubAuth | null {
  for (const key of ['GH_TOKEN', 'GITHUB_TOKEN'] as const) {
    const value = (env[key] ?? '').trim()
    if (value !== '') return { token: value, source: key }
  }
  const value = ghAuthToken(env)
  return value === '' ? null : { token: value, source: 'gh auth token' }
}

const MISSING_CREDENTIALS_MESSAGE =
  '缺少 GitHub 凭据：请设置环境变量 GH_TOKEN 或 GITHUB_TOKEN，或先执行 gh auth login（gh auth token 可读到登录令牌）'

function githubHeaders(token: string): Record<string, string> {
  return {
    authorization: `Bearer ${token}`,
    accept: 'application/vnd.github+json',
    'x-github-api-version': '2022-11-28',
    'user-agent': 'workbench-code-host',
  }
}

/** 错误体只留短摘录并脱敏：平台回显的请求体里可能带 token。 */
function excerpt(text: string, token: string): string {
  return redactSecrets(text.slice(0, 300), [token])
}

interface GitHubPr {
  number: number
  html_url: string
  head: { ref: string; sha: string }
  base: { ref: string }
  mergeable?: boolean | null
  mergeable_state?: string | null
}

interface GitHubCheckRun {
  name: string
  status: string
  conclusion: string | null
  html_url?: string | null
}

interface GitHubCommitStatus {
  context: string
  state: string
  target_url?: string | null
}

interface ApiResult {
  ok: boolean
  status: number
  raw: string
  data: unknown
  rateLimited: boolean
}

/** 合并状态里能直接归一出中文原因的状态；clean / unknown 等走 mergeable 字段兜底。 */
const MERGEABLE_STATE_REASONS: Record<string, string> = {
  draft: 'PR 仍是草稿，不能合并',
  dirty: '与目标分支存在冲突',
  blocked: '被保护规则拦住（可能缺少审批或必过检查未通过）',
  behind: '源分支落后于目标分支，需要先更新分支',
  unstable: '检查未通过',
}

function prRef(pr: GitHubPr): PullRequestRef {
  return {
    number: pr.number,
    url: pr.html_url,
    headSha: pr.head.sha,
    head: pr.head.ref,
    target: pr.base.ref,
  }
}

function fromCheckRun(run: GitHubCheckRun): CiCheckResult {
  const url = run.html_url ?? null
  if (run.status !== 'completed') return { name: run.name, url, state: 'waiting', raw: run.status }
  const conclusion = run.conclusion ?? ''
  const state =
    conclusion === '' ? 'waiting' : PASSING_CONCLUSIONS.has(conclusion) ? 'passed' : 'failed'
  return { name: run.name, url, state, raw: conclusion === '' ? 'completed' : conclusion }
}

function fromCommitStatus(status: GitHubCommitStatus): CiCheckResult {
  const state =
    status.state === 'success' ? 'passed' : status.state === 'pending' ? 'waiting' : 'failed'
  return { name: status.context, url: status.target_url ?? null, state, raw: status.state }
}

function aggregateChecks(checks: CiCheckResult[]): { status: CiOverallStatus; noChecks: boolean } {
  if (checks.length === 0) return { status: 'waiting', noChecks: true }
  if (checks.some((check) => check.state === 'failed')) return { status: 'failed', noChecks: false }
  if (checks.some((check) => check.state === 'waiting'))
    return { status: 'waiting', noChecks: false }
  return { status: 'passed', noChecks: false }
}

/** 必过检查判定：逐个必过项匹配全部检查；缺项按等待（平台尚未上报），同名多项取最坏。 */
function requiredResults(all: CiCheckResult[], names: string[]): CiCheckResult[] {
  return names.map((name) => {
    const matched = all.filter((check) => check.name === name)
    if (matched.length === 0) return { name, url: null, state: 'waiting', raw: 'missing' }
    const failed = matched.find((check) => check.state === 'failed')
    if (failed !== undefined) return failed
    const waiting = matched.find((check) => check.state === 'waiting')
    return waiting ?? matched[0]
  })
}

export function createGitHubConnector(deps: GitHubDeps): CodeHostConnector {
  const env = deps.env
  const fetchImpl = deps.fetch ?? fetch
  const git = deps.git ?? runGit
  const apiBase = (env.GITHUB_API_URL ?? DEFAULT_API_BASE).replace(/\/+$/, '')

  const currentBranch = (cwd: string): string => {
    const result = git(cwd, ['symbolic-ref', '--short', 'HEAD'])
    if (result.code !== 0) {
      throw new ConnectorError(
        'not_a_repo',
        `无法确定当前分支：${result.stderr.trim() || '不是 git 仓库'}`,
      )
    }
    return result.stdout.trim()
  }

  const requireAuth = (): GitHubAuth => {
    const auth = resolveGitHubToken(env)
    if (auth === null) throw new ConnectorError('missing_credentials', MISSING_CREDENTIALS_MESSAGE)
    return auth
  }

  /** 统一请求入口：网络失败归为临时错误 platform_unavailable；非 2xx 留给调用方按状态码归一。 */
  const send = async (
    auth: GitHubAuth,
    method: 'GET' | 'POST' | 'PATCH' | 'PUT' | 'DELETE',
    path: string,
    payload?: unknown,
  ): Promise<ApiResult> => {
    let response: Response
    try {
      response = await fetchImpl(`${apiBase}${path}`, {
        method,
        headers:
          payload === undefined
            ? githubHeaders(auth.token)
            : { ...githubHeaders(auth.token), 'content-type': 'application/json' },
        ...(payload === undefined ? {} : { body: JSON.stringify(payload) }),
      })
    } catch (error) {
      throw new ConnectorError(
        'platform_unavailable',
        `访问 GitHub 失败：${excerpt(String(error), auth.token)}`,
      )
    }
    const raw = await response.text()
    const rateLimited =
      response.status === 429 ||
      response.headers.get('x-ratelimit-remaining') === '0' ||
      (response.status === 403 && /rate limit/iu.test(raw))
    if (!response.ok) {
      return { ok: false, status: response.status, raw, data: null, rateLimited }
    }
    let data: unknown = null
    if (raw.trim() !== '') {
      try {
        data = JSON.parse(raw)
      } catch {
        throw new ConnectorError('platform_error', '平台返回了非 JSON 响应')
      }
    }
    return { ok: true, status: response.status, raw, data, rateLimited }
  }

  /** 非 2xx 归一：限流/5xx/网络为临时错误；401/403 为鉴权失败；404 为不存在或无权访问。 */
  const failureOf = (result: ApiResult, token: string, what: string): ConnectorError => {
    const detail = `${what}（HTTP ${result.status}）：${excerpt(result.raw, token)}`
    if (result.rateLimited) return new ConnectorError('rate_limited', `${what}：GitHub 限流`)
    if (result.status === 401 || result.status === 403) {
      return new ConnectorError('auth_failed', detail)
    }
    if (result.status === 404) {
      return new ConnectorError(
        'not_found',
        `${what}：仓库或 PR 不存在，或当前凭据无权访问（HTTP 404）`,
      )
    }
    if (result.status >= 500) return new ConnectorError('platform_unavailable', detail)
    return new ConnectorError('platform_error', detail)
  }

  const fetchPr = async (auth: GitHubAuth, repoPath: string, number: number): Promise<GitHubPr> => {
    const result = await send(auth, 'GET', `/repos/${repoPath}/pulls/${number}`)
    if (!result.ok) throw failureOf(result, auth.token, '查询 PR 失败')
    const data = result.data as Partial<GitHubPr>
    if (
      typeof data.number !== 'number' ||
      typeof data.html_url !== 'string' ||
      typeof data.head?.ref !== 'string' ||
      typeof data.head?.sha !== 'string' ||
      typeof data.base?.ref !== 'string'
    ) {
      throw new ConnectorError('platform_error', '平台响应缺少 PR 编号、链接或分支信息')
    }
    return data as GitHubPr
  }

  /** 定位 PR：显式编号优先；否则按源分支（缺省当前分支）与目标分支（缺省工作区主分支）查 open PR。 */
  const locatePr = async (
    auth: GitHubAuth,
    ctx: ConnectorCallContext,
    input: PrSelector,
  ): Promise<number> => {
    if (input.number !== undefined) {
      if (!Number.isInteger(input.number) || input.number <= 0) {
        throw new ConnectorError('invalid_request', 'PR 编号（number）必须是正整数')
      }
      return input.number
    }
    const head = (input.head ?? '').trim() || currentBranch(ctx.cwd)
    const target = (input.target ?? '').trim() || ctx.mainBranch.trim()
    if (target === '') {
      throw new ConnectorError(
        'missing_target',
        '缺少目标分支：请设置工作区主分支或显式指定 target',
      )
    }
    if (!isValidBranchName(head))
      throw new ConnectorError('invalid_request', `源分支名非法：${head}`)
    if (!isValidBranchName(target)) {
      throw new ConnectorError('invalid_request', `目标分支名非法：${target}`)
    }
    const owner = ctx.remote.projectPath.split('/')[0]
    const query =
      '?state=open' +
      `&head=${encodeURIComponent(`${owner}:${head}`)}` +
      `&base=${encodeURIComponent(target)}` +
      '&per_page=1'
    const result = await send(auth, 'GET', `/repos/${ctx.remote.projectPath}/pulls${query}`)
    if (!result.ok) throw failureOf(result, auth.token, '查询 PR 失败')
    const listed = result.data
    if (!Array.isArray(listed) || typeof listed[0]?.number !== 'number') {
      throw new ConnectorError('not_found', `找不到 ${head} → ${target} 的 open PR`)
    }
    return (listed[0] as { number: number }).number
  }

  /** 读分支保护的必过检查名；未配置保护、无权读取或平台读不到都返回 null（回退全部检查）。 */
  const requiredChecksOf = async (
    auth: GitHubAuth,
    repoPath: string,
    branch: string,
  ): Promise<string[] | null> => {
    let result: ApiResult
    try {
      // 强制 protection 接口可区分网络失败：其余接口网络失败走 platform_unavailable（临时错误）
      result = await send(
        auth,
        'GET',
        `/repos/${repoPath}/branches/${encodeURIComponent(branch)}/protection/required_status_checks`,
      )
    } catch {
      // 网络失败按「读不到保护规则」回退全部检查；后续查检查时会再次暴露同样的临时错误。
      return null
    }
    if (!result.ok) {
      if (result.rateLimited) {
        throw new ConnectorError('rate_limited', '查询分支保护失败：GitHub 限流')
      }
      if (result.status === 401) {
        throw new ConnectorError('auth_failed', '查询分支保护失败：GitHub 凭据无效（HTTP 401）')
      }
      return null
    }
    const data = result.data as {
      contexts?: string[]
      checks?: Array<{ context: string }>
    }
    const names =
      Array.isArray(data.contexts) && data.contexts.length > 0
        ? data.contexts
        : Array.isArray(data.checks)
          ? data.checks.map((item) => item.context)
          : []
    return names.length === 0 ? null : names
  }

  const listChecks = async (
    auth: GitHubAuth,
    repoPath: string,
    sha: string,
  ): Promise<CiCheckResult[]> => {
    const runs = await send(
      auth,
      'GET',
      `/repos/${repoPath}/commits/${sha}/check-runs?per_page=100`,
    )
    if (!runs.ok) throw failureOf(runs, auth.token, '查询检查运行失败')
    const runsData = runs.data as { check_runs?: GitHubCheckRun[] }
    const runList = Array.isArray(runsData.check_runs) ? runsData.check_runs : []
    const statuses = await send(auth, 'GET', `/repos/${repoPath}/commits/${sha}/status`)
    if (!statuses.ok) throw failureOf(statuses, auth.token, '查询提交状态失败')
    const statusData = statuses.data as { statuses?: GitHubCommitStatus[] }
    const statusList = Array.isArray(statusData.statuses) ? statusData.statuses : []
    return [...runList.map(fromCheckRun), ...statusList.map(fromCommitStatus)]
  }

  const ciStatus = async (
    ctx: ConnectorCallContext,
    input: CiStatusRequest = {},
  ): Promise<CiStatusResult> => {
    const auth = requireAuth()
    const repoPath = ctx.remote.projectPath
    const pr = await fetchPr(auth, repoPath, await locatePr(auth, ctx, input))
    const required = await requiredChecksOf(auth, repoPath, pr.base.ref)
    const all = await listChecks(auth, repoPath, pr.head.sha)
    const checks = required === null ? all : requiredResults(all, required)
    const outcome = aggregateChecks(checks)
    const scope: CiCheckScope = outcome.noChecks ? 'none' : required === null ? 'all' : 'required'
    return {
      platform: 'github',
      pr: prRef(pr),
      status: outcome.status,
      scope,
      noChecks: outcome.noChecks,
      headSha: pr.head.sha,
      checks,
    }
  }

  const mergeStatus = async (
    ctx: ConnectorCallContext,
    input: MergeStatusRequest = {},
  ): Promise<MergeStatusResult> => {
    const auth = requireAuth()
    const repoPath = ctx.remote.projectPath
    const number = await locatePr(auth, ctx, input)
    let pr = await fetchPr(auth, repoPath, number)
    // GitHub 的 mergeable 是懒计算的：首次可能为 null，重取一次；仍为 null 则如实报告尚未算出。
    if (pr.mergeable === null || pr.mergeable === undefined) {
      pr = await fetchPr(auth, repoPath, number)
    }
    const state = pr.mergeable_state ?? null
    const base = { platform: 'github' as const, pr: prRef(pr), mergeableState: state }
    if (pr.mergeable === null || pr.mergeable === undefined) {
      return { ...base, mergeable: false, reasons: ['平台尚未算出可合并性，请稍后重试'] }
    }
    const stateReason = state === null ? undefined : MERGEABLE_STATE_REASONS[state]
    if (stateReason !== undefined) return { ...base, mergeable: false, reasons: [stateReason] }
    if (pr.mergeable === false) {
      return {
        ...base,
        mergeable: false,
        reasons: [`平台报告当前不可合并（${state ?? '未给出原因'}）`],
      }
    }
    return { ...base, mergeable: true, reasons: [] }
  }

  const deleteSourceBranch = async (
    auth: GitHubAuth,
    repoPath: string,
    branch: string,
  ): Promise<string | null> => {
    const encoded = branch.split('/').map(encodeURIComponent).join('/')
    let result: ApiResult
    try {
      result = await send(auth, 'DELETE', `/repos/${repoPath}/git/refs/heads/${encoded}`)
    } catch (error) {
      return (error as ConnectorError).message
    }
    if (result.ok) return null
    return `HTTP ${result.status}：${excerpt(result.raw, auth.token)}`
  }

  const merge = async (
    ctx: ConnectorCallContext,
    input: MergeRequest = {},
  ): Promise<MergeResult> => {
    const auth = requireAuth()
    const repoPath = ctx.remote.projectPath
    const number = await locatePr(auth, ctx, input)
    const pr = await fetchPr(auth, repoPath, number)
    const payload: { merge_method: 'merge'; sha?: string } = { merge_method: 'merge' }
    const expected = (input.headSha ?? '').trim()
    if (expected !== '') payload.sha = expected
    const result = await send(auth, 'PUT', `/repos/${repoPath}/pulls/${number}/merge`, payload)
    if (!result.ok) {
      if (result.status === 405 || result.status === 409 || result.status === 422) {
        throw new ConnectorError(
          'merge_failed',
          `合并失败（HTTP ${result.status}）：${excerpt(result.raw, auth.token)}`,
        )
      }
      throw failureOf(result, auth.token, '合并失败')
    }
    const data = result.data as { merged?: unknown; sha?: unknown; message?: unknown }
    if (data.merged !== true) {
      const message =
        typeof data.message === 'string' && data.message !== ''
          ? data.message
          : '平台未返回合并成功'
      throw new ConnectorError('merge_failed', `合并失败：${redactSecrets(message, [auth.token])}`)
    }
    const mergeCommitSha = typeof data.sha === 'string' && data.sha !== '' ? data.sha : null
    const source = pr.head.ref
    const warnings: string[] = []
    let sourceBranchDeleted = false
    if (PROTECTED_SOURCE.test(source)) {
      warnings.push(`源分支 ${source} 属于受保护分支，合并后保留不删`)
    } else {
      const failure = await deleteSourceBranch(auth, repoPath, source)
      if (failure === null) sourceBranchDeleted = true
      else warnings.push(`删除源分支 ${source} 失败：${failure}`)
    }
    return {
      platform: 'github',
      merged: true,
      pr: prRef(pr),
      mergeCommitSha,
      sourceBranchDeleted,
      warnings,
    }
  }

  const submitChange = async (
    input: SubmitChangeRequest,
    ctx: ConnectorCallContext,
  ): Promise<SubmitChangeResult> => {
    const title = input.title.trim()
    if (title === '') throw new ConnectorError('invalid_request', '缺少 PR 标题（title）')
    const head = (input.head ?? '').trim() || currentBranch(ctx.cwd)
    const target = (input.target ?? '').trim() || ctx.mainBranch.trim()
    if (target === '')
      throw new ConnectorError(
        'missing_target',
        '缺少目标分支：请设置工作区主分支或显式指定 target',
      )
    if (!isValidBranchName(head))
      throw new ConnectorError('invalid_request', `源分支名非法：${head}`)
    if (!isValidBranchName(target))
      throw new ConnectorError('invalid_request', `目标分支名非法：${target}`)
    if (head === target) {
      throw new ConnectorError(
        'same_branch',
        `源分支与目标分支相同（${head}）：同分支直推主干不在连接器范围内`,
      )
    }

    // 凭据必须在推送前解析：缺凭据时不推送、不建单，避免半完成状态。
    const auth = requireAuth()

    const push = git(ctx.cwd, ['push', 'origin', `refs/heads/${head}:refs/heads/${head}`])
    if (push.code !== 0) {
      const detail = redactSecrets(`${push.stdout}\n${push.stderr}`.trim().slice(0, 500), [
        auth.token,
      ])
      throw new ConnectorError('push_failed', `推送分支 ${head} 失败：${detail}`)
    }

    const owner = ctx.remote.projectPath.split('/')[0]
    const repoPath = ctx.remote.projectPath
    const query =
      '?state=open' +
      `&head=${encodeURIComponent(`${owner}:${head}`)}` +
      `&base=${encodeURIComponent(target)}` +
      '&per_page=1'
    let lookup: Response
    try {
      lookup = await fetchImpl(`${apiBase}/repos/${repoPath}/pulls${query}`, {
        headers: githubHeaders(auth.token),
      })
    } catch (error) {
      throw new ConnectorError(
        'platform_error',
        `查询已有 PR 失败：${excerpt(String(error), auth.token)}`,
      )
    }
    if (!lookup.ok) {
      throw new ConnectorError(
        'platform_error',
        `查询已有 PR 失败（HTTP ${lookup.status}）：${excerpt(await lookup.text(), auth.token)}`,
      )
    }
    const listed: unknown = await lookup.json()
    const existing =
      Array.isArray(listed) && typeof listed[0]?.number === 'number'
        ? (listed[0] as { number: number })
        : null
    const body = input.body

    const sendChange = async (
      action: 'created' | 'updated',
      number: number | null,
    ): Promise<SubmitChangeResult> => {
      const url =
        number === null
          ? `${apiBase}/repos/${repoPath}/pulls`
          : `${apiBase}/repos/${repoPath}/pulls/${number}`
      const payload = action === 'created' ? { title, head, base: target, body } : { title, body }
      let response: Response
      try {
        response = await fetchImpl(url, {
          method: action === 'created' ? 'POST' : 'PATCH',
          headers: { ...githubHeaders(auth.token), 'content-type': 'application/json' },
          body: JSON.stringify(payload),
        })
      } catch (error) {
        throw new ConnectorError(
          'platform_error',
          `${action === 'created' ? '创建' : '更新'} PR 失败：${excerpt(String(error), auth.token)}`,
        )
      }
      const raw = await response.text()
      if (!response.ok) {
        throw new ConnectorError(
          'platform_error',
          `${action === 'created' ? '创建' : '更新'} PR 失败（HTTP ${response.status}）：${excerpt(raw, auth.token)}`,
        )
      }
      const data = JSON.parse(raw) as { number?: unknown; html_url?: unknown }
      if (typeof data.number !== 'number' || typeof data.html_url !== 'string') {
        throw new ConnectorError('platform_error', '平台响应缺少 PR 编号或链接')
      }
      return { action, platform: 'github', number: data.number, url: data.html_url, head, target }
    }

    return existing === null ? sendChange('created', null) : sendChange('updated', existing.number)
  }

  return {
    platform: 'github',
    submitChange,
    ciStatus,
    mergeStatus,
    merge,
  }
}
