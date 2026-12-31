/** GitLab 适配器：提交变更、按 MR head_pipeline 判 CI、可合并性与合并（merge commit、不 squash、合并后删源分支）。 */
import type { SubmitChangeRequest, SubmitChangeResult } from '@workbench/protocol/connector'
import { ConnectorError } from './error'
import { currentBranchOf, runGit, type GitRunner } from './git'
import { excerpt } from './redact'
import { pushBranch, resolveSubmitTarget } from './submit-input'
import type {
  CiCheckRef,
  CiState,
  CiStatusResult,
  CodeHostConnector,
  ConnectorCallContext,
  MergeResult,
  MergeStatusResult,
} from './types'

export interface GitLabDeps {
  env: NodeJS.ProcessEnv
  fetch?: typeof fetch
  git?: GitRunner
}

export interface GitLabAuth {
  token: string
  source: 'GITLAB_TOKEN'
}

const MISSING_CREDENTIALS_MESSAGE =
  '缺少 GitLab 凭据：请设置环境变量 GITLAB_TOKEN（api 权限）；推送分支沿用 git 自身凭据'

const envUrl = (env: NodeJS.ProcessEnv, key: string): string => (env[key] ?? '').trim()

function hostOfUrl(url: string): string | null {
  try {
    return new URL(url).host.toLowerCase()
  } catch {
    return null
  }
}

/** 远端主机是否归 GitLab 适配器：gitlab.com，或自建实例（CI_SERVER_URL / GITLAB_API_URL 的主机与远端一致）。 */
export function gitlabMatches(env: NodeJS.ProcessEnv, host: string): boolean {
  if (host === 'gitlab.com') return true
  return (
    hostOfUrl(envUrl(env, 'CI_SERVER_URL')) === host ||
    hostOfUrl(envUrl(env, 'GITLAB_API_URL')) === host
  )
}

/** 凭据只认 GITLAB_TOKEN；缺失返回 null，绝不回显已有值。 */
export function resolveGitLabToken(env: NodeJS.ProcessEnv): GitLabAuth | null {
  const value = envUrl(env, 'GITLAB_TOKEN')
  return value === '' ? null : { token: value, source: 'GITLAB_TOKEN' }
}

const PASSED_STATUSES = new Set(['success', 'skipped'])
const WAITING_STATUSES = new Set(['running', 'pending', 'preparing', 'waiting_for_resource'])

/**
 * GitLab 流水线状态归一：成功/跳过=通过；运行中/排队/准备中/等待资源=等待；
 * timed_out=超时（失败类判定）；failed/canceled 与人工、阻塞及其他状态=失败。
 */
export function normalizePipelineStatus(status: string): CiState {
  if (PASSED_STATUSES.has(status)) return 'passed'
  if (status === 'timed_out') return 'timed_out'
  if (WAITING_STATUSES.has(status)) return 'waiting'
  return 'failed'
}

const MERGEABLE_STATUSES = new Set(['mergeable', 'can_be_merged'])

/** 不可合并原因（中文可读）；表外状态回落为带状态名的通用原因。 */
const MERGE_STATUS_REASONS: Record<string, string> = {
  conflict: '存在合并冲突（conflict）',
  need_rebase: '源分支需要变基（need_rebase）',
  not_approved: '缺少必要的审批（not_approved）',
  not_open: 'MR 不是打开状态（not_open）',
  draft_status: 'MR 仍是草稿（draft_status）',
  ci_must_pass: '流水线必须成功（ci_must_pass）',
  ci_still_running: '流水线仍在运行（ci_still_running）',
  discussions_not_resolved: '有未解决的讨论（discussions_not_resolved）',
  blocked_status: '被其他合并请求阻塞（blocked_status）',
  requested_changes: '评审要求修改（requested_changes）',
  not_mergeable: '当前不可合并（not_mergeable）',
  merge_time: '不在允许合并的时间窗（merge_time）',
  status_checks_must_pass: '状态检查必须通过（status_checks_must_pass）',
  security_policy_violations: '违反安全策略（security_policy_violations）',
  jira_association_missing: '缺少关联的 Jira 议题（jira_association_missing）',
}

const PROTECTED_SOURCE = /^(main|master|develop|release\/.+)$/u

function asObject(value: unknown): Record<string, unknown> | null {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null
}

const str = (value: unknown): string => (typeof value === 'string' ? value : '')

interface MergeRequest {
  iid: number
  url: string
  raw: Record<string, unknown>
}

function parseMergeRequest(value: unknown): MergeRequest | null {
  const raw = asObject(value)
  if (raw === null) return null
  const iid = raw.iid
  const url = raw.web_url
  if (typeof iid !== 'number' || typeof url !== 'string') return null
  return { iid, url, raw }
}

function platformFailure(
  status: number,
  raw: string,
  token: string,
  what: string,
  merge: boolean,
): ConnectorError {
  const message = `${what} 失败（HTTP ${status}）：${excerpt(raw, token)}`
  if (status === 401 || status === 403) return new ConnectorError('platform_auth_failed', message)
  if (status === 404) return new ConnectorError('not_found', message)
  if (status === 429) return new ConnectorError('platform_rate_limited', message)
  if (status >= 500) return new ConnectorError('platform_unavailable', message)
  if (merge && (status === 405 || status === 406 || status === 409 || status === 422)) {
    return new ConnectorError('merge_rejected', message)
  }
  return new ConnectorError('platform_error', message)
}

function mergeStatusOf(raw: Record<string, unknown>): string {
  const detailed = str(raw.detailed_merge_status).trim()
  if (detailed !== '') return detailed
  return str(raw.merge_status).trim() || 'unknown'
}

function pipelineName(pipeline: Record<string, unknown>): string {
  const name = str(pipeline.name).trim()
  if (name !== '') return name
  const id = pipeline.id
  return typeof id === 'number' || typeof id === 'string' ? `流水线 #${String(id)}` : '流水线'
}

export function createGitLabConnector(deps: GitLabDeps): CodeHostConnector {
  const env = deps.env
  const fetchImpl = deps.fetch ?? fetch
  const git = deps.git ?? runGit

  const requireToken = (): GitLabAuth => {
    const auth = resolveGitLabToken(env)
    if (auth === null) throw new ConnectorError('missing_credentials', MISSING_CREDENTIALS_MESSAGE)
    return auth
  }

  /** API v4 基址：GITLAB_API_URL（完整 v4 基址）> CI_SERVER_URL + /api/v4 > 远端主机。 */
  const apiBaseOf = (host: string): string => {
    const explicit = envUrl(env, 'GITLAB_API_URL')
    if (explicit !== '') return explicit.replace(/\/+$/u, '')
    const server = envUrl(env, 'CI_SERVER_URL')
    if (server !== '') return `${server.replace(/\/+$/u, '')}/api/v4`
    return `https://${host}/api/v4`
  }

  const projectBase = (ctx: ConnectorCallContext): string =>
    `${apiBaseOf(ctx.remote.host)}/projects/${encodeURIComponent(ctx.remote.projectPath)}`

  const request = async (
    token: string,
    what: string,
    url: string,
    init: { method: string; body?: string; merge?: boolean },
  ): Promise<unknown> => {
    const headers: Record<string, string> = {
      'private-token': token,
      accept: 'application/json',
      'user-agent': 'workbench-code-host',
    }
    if (init.body !== undefined) headers['content-type'] = 'application/json'
    let response: Response
    try {
      response = await fetchImpl(url, {
        method: init.method,
        headers,
        ...(init.body === undefined ? {} : { body: init.body }),
      })
    } catch (error) {
      throw new ConnectorError(
        'platform_unavailable',
        `${what} 失败：${excerpt(String(error), token)}`,
      )
    }
    const raw = await response.text()
    if (!response.ok) throw platformFailure(response.status, raw, token, what, init.merge === true)
    if (raw.trim() === '') return null
    try {
      return JSON.parse(raw) as unknown
    } catch {
      throw new ConnectorError(
        'platform_error',
        `${what} 失败：平台返回了非 JSON 响应（HTTP ${response.status}）`,
      )
    }
  }

  const lookupMergeRequest = async (
    token: string,
    ctx: ConnectorCallContext,
    head: string,
    target: string,
  ): Promise<MergeRequest | null> => {
    const query =
      '?state=opened' +
      `&source_branch=${encodeURIComponent(head)}` +
      (target === '' ? '' : `&target_branch=${encodeURIComponent(target)}`) +
      '&per_page=1'
    const data = await request(token, '查询已有 MR', `${projectBase(ctx)}/merge_requests${query}`, {
      method: 'GET',
    })
    if (!Array.isArray(data)) {
      throw new ConnectorError('platform_error', '查询已有 MR 失败：平台响应不是 MR 列表')
    }
    if (data.length === 0) return null
    const mr = parseMergeRequest(data[0])
    if (mr === null) {
      throw new ConnectorError('platform_error', '查询已有 MR 失败：平台响应缺少 MR 编号或链接')
    }
    return mr
  }

  const requireMergeRequest = async (
    token: string,
    ctx: ConnectorCallContext,
    what: string,
  ): Promise<MergeRequest> => {
    const head = currentBranchOf(git, ctx.cwd)
    const target = ctx.mainBranch.trim()
    const mr = await lookupMergeRequest(token, ctx, head, target)
    if (mr === null) {
      const route = target === '' ? '任意目标分支' : `目标分支 ${target}`
      throw new ConnectorError(
        'not_found',
        `${what}：找不到已打开的 MR（源分支 ${head} → ${route}）`,
      )
    }
    return mr
  }

  const submitChange = async (
    input: SubmitChangeRequest,
    ctx: ConnectorCallContext,
  ): Promise<SubmitChangeResult> => {
    const { title, body, head, target } = resolveSubmitTarget(input, ctx, git)
    // 凭据必须在推送前解析：缺凭据时不推送、不建单，避免半完成状态。
    const auth = requireToken()
    pushBranch(git, ctx.cwd, head, auth.token)

    const existing = await lookupMergeRequest(auth.token, ctx, head, target)
    const action = existing === null ? 'created' : 'updated'
    const label = action === 'created' ? '创建 MR' : '更新 MR'
    const url =
      existing === null
        ? `${projectBase(ctx)}/merge_requests`
        : `${projectBase(ctx)}/merge_requests/${existing.iid}`
    const payload =
      existing === null
        ? { source_branch: head, target_branch: target, title, description: body }
        : { title, description: body }
    const data = await request(auth.token, label, url, {
      method: existing === null ? 'POST' : 'PUT',
      body: JSON.stringify(payload),
    })
    const mr = parseMergeRequest(data)
    if (mr === null) {
      throw new ConnectorError('platform_error', `${label} 失败：平台响应缺少 MR 编号或链接`)
    }
    return { action, platform: 'gitlab', number: mr.iid, url: mr.url, head, target }
  }

  const ciStatus = async (ctx: ConnectorCallContext): Promise<CiStatusResult> => {
    const auth = requireToken()
    const mr = await requireMergeRequest(auth.token, ctx, '查询 CI 状态')
    const url = mr.url
    const pipeline = asObject(mr.raw.head_pipeline)
    if (pipeline === null) {
      return {
        platform: 'gitlab',
        state: 'no_ci',
        headSha: str(mr.raw.sha),
        status: 'none',
        failedChecks: [],
        reason: 'MR 尚无流水线（head_pipeline 为空）',
        url,
      }
    }
    const status = str(pipeline.status).trim()
    if (status === '') {
      throw new ConnectorError('platform_error', '查询 CI 状态失败：平台响应缺少流水线状态')
    }
    const headSha = str(pipeline.sha).trim() || str(mr.raw.sha).trim()
    if (headSha === '') {
      throw new ConnectorError('platform_error', '查询 CI 状态失败：平台响应缺少 head 提交号')
    }
    const state = normalizePipelineStatus(status)
    let reason: string
    if (state === 'passed') reason = `流水线${status}：通过`
    else if (state === 'waiting') reason = `流水线${status}：尚未出结论`
    else if (state === 'timed_out') reason = '流水线 timed_out：超时，按失败处理'
    else if (status === 'failed' || status === 'canceled') reason = `流水线${status}：失败`
    else reason = `流水线状态 ${status}：按失败处理`
    const failedChecks: CiCheckRef[] = []
    if (state === 'failed' || state === 'timed_out') {
      failedChecks.push({
        name: pipelineName(pipeline),
        url: str(pipeline.web_url).trim() || url,
      })
    }
    return { platform: 'gitlab', state, headSha, status, failedChecks, reason, url }
  }

  const mergeStatus = async (ctx: ConnectorCallContext): Promise<MergeStatusResult> => {
    const auth = requireToken()
    const mr = await requireMergeRequest(auth.token, ctx, '查询合并状态')
    const status = mergeStatusOf(mr.raw)
    const reasons: string[] = []
    if (mr.raw.has_conflicts === true) reasons.push('存在合并冲突（has_conflicts）')
    if (!MERGEABLE_STATUSES.has(status)) {
      reasons.push(MERGE_STATUS_REASONS[status] ?? `当前不可合并（${status}）`)
    }
    return { platform: 'gitlab', mergeable: reasons.length === 0, status, reasons }
  }

  const deleteBranch = async (
    token: string,
    base: string,
    branch: string,
  ): Promise<{ ok: boolean; warning: string }> => {
    const what = `删除源分支 ${branch}`
    try {
      await request(token, what, `${base}/repository/branches/${encodeURIComponent(branch)}`, {
        method: 'DELETE',
      })
      return { ok: true, warning: '' }
    } catch (error) {
      return { ok: false, warning: `${(error as ConnectorError).message}（不影响已合并结论）` }
    }
  }

  const merge = async (ctx: ConnectorCallContext): Promise<MergeResult> => {
    const auth = requireToken()
    const mr = await requireMergeRequest(auth.token, ctx, '合并 MR')
    const base = projectBase(ctx)
    const data = await request(auth.token, '合并 MR', `${base}/merge_requests/${mr.iid}/merge`, {
      method: 'PUT',
      // 显式关闭 squash 与平台侧删分支：删分支由连接器按受保护分支规则自己做。
      body: JSON.stringify({ squash: false, should_remove_source_branch: false }),
      merge: true,
    })
    const merged = asObject(data)
    if (merged === null) {
      throw new ConnectorError('platform_error', '合并 MR 失败：平台响应格式异常')
    }
    const state = str(merged.state).trim()
    if (state !== 'merged') {
      throw new ConnectorError(
        'platform_error',
        `合并 MR 失败：MR 未进入已合并状态（state=${state === '' ? '缺失' : state}）`,
      )
    }
    const source =
      str(merged.source_branch).trim() || str(mr.raw.source_branch).trim() || ctx.mainBranch.trim()
    const target =
      str(merged.target_branch).trim() || str(mr.raw.target_branch).trim() || ctx.mainBranch.trim()
    const number = typeof merged.iid === 'number' ? merged.iid : mr.iid
    const url = str(merged.web_url).trim() || mr.url
    const sha = str(merged.merge_commit_sha).trim()
    const warnings: string[] = []
    let sourceBranchDeleted = false
    if (!PROTECTED_SOURCE.test(source)) {
      const outcome = await deleteBranch(auth.token, base, source)
      sourceBranchDeleted = outcome.ok
      if (outcome.warning !== '') warnings.push(outcome.warning)
    }
    return {
      platform: 'gitlab',
      merged: true,
      number,
      url,
      head: source,
      target,
      ...(sha === '' ? {} : { sha }),
      sourceBranchDeleted,
      warnings,
    }
  }

  return { platform: 'gitlab', submitChange, ciStatus, mergeStatus, merge }
}
