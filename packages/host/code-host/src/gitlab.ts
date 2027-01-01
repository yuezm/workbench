/** GitLab 适配器：提交变更、按 MR head_pipeline 判 CI、可合并性与合并（merge commit、不 squash、合并后删源分支）。 */
import { isValidBranchName } from '@workbench/protocol/branch'
import type {
  CiCheckResult,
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
import { currentBranchOf, runGit, type GitRunner } from './git'
import { excerpt } from './redact'
import { PROTECTED_SOURCE, pushBranch, resolveSubmitTarget } from './submit-input'
import type { CodeHostConnector, ConnectorCallContext } from './types'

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
 * 失败/取消/超时与人工、阻塞及其他状态=失败（状态名留在检查的 raw 里）。
 */
export type PipelineState = 'waiting' | 'passed' | 'failed'

export function normalizePipelineStatus(status: string): PipelineState {
  if (PASSED_STATUSES.has(status)) return 'passed'
  if (WAITING_STATUSES.has(status)) return 'waiting'
  return 'failed'
}

const MERGEABLE_STATUSES = new Set(['mergeable', 'can_be_merged'])
const CONFLICT_STATUSES = new Set(['conflict', 'not_mergeable', 'cannot_be_merged'])

/** 不可合并原因（中文可读）；表外状态回落为带状态名的通用原因。 */
const MERGE_STATUS_REASONS: Record<string, string> = {
  conflict: '与目标分支存在合并冲突',
  need_rebase: '源分支需要变基',
  not_approved: '缺少必要的审批',
  not_open: 'MR 不是打开状态',
  draft_status: 'MR 仍是草稿，不能合并',
  ci_must_pass: '流水线必须成功',
  ci_still_running: '流水线仍在运行',
  discussions_not_resolved: '有未解决的讨论',
  blocked_status: '被其他合并请求阻塞',
  requested_changes: '评审要求修改',
  not_mergeable: '与目标分支存在冲突或当前不可合并',
  cannot_be_merged: '与目标分支存在冲突或当前不可合并',
  cannot_be_merged_recheck: '平台正在重新检查可合并性，请稍后重试',
  merge_time: '不在允许合并的时间窗',
  status_checks_must_pass: '状态检查必须通过',
  security_policy_violations: '违反安全策略',
  jira_association_missing: '缺少关联的 Jira 议题',
  checking: '平台正在检查可合并性，请稍后重试',
  unchecked: '平台尚未算出可合并性，请稍后重试',
  preparing: '平台正在准备合并，请稍后重试',
  approvals_syncing: '审批状态同步中，请稍后重试',
}

function asObject(value: unknown): Record<string, unknown> | null {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null
}

const str = (value: unknown): string => (typeof value === 'string' ? value : '')

type MrSelector = { number: number } | { head: string; target: string }

interface GitLabMr {
  iid: number
  url: string
  headSha: string
  head: string
  target: string
  raw: Record<string, unknown>
}

function parseMr(value: unknown): GitLabMr | null {
  const raw = asObject(value)
  if (raw === null) return null
  const iid = raw.iid
  const url = raw.web_url
  if (typeof iid !== 'number' || typeof url !== 'string') return null
  return {
    iid,
    url,
    headSha: str(raw.sha),
    head: str(raw.source_branch),
    target: str(raw.target_branch),
    raw,
  }
}

/** 非 2xx 归一：限流/5xx/网络为临时错误；401/403 为鉴权失败；404 为不存在或无权访问。 */
function platformFailure(
  status: number,
  raw: string,
  token: string,
  what: string,
  merge: boolean,
): ConnectorError {
  const detail = `${what} 失败（HTTP ${status}）：${excerpt(raw, token)}`
  if (status === 401 || status === 403) return new ConnectorError('auth_failed', detail)
  if (status === 404) {
    return new ConnectorError(
      'not_found',
      `${what}：项目或 MR 不存在，或当前凭据无权访问（HTTP 404）`,
    )
  }
  if (status === 429) return new ConnectorError('rate_limited', `${what}：GitLab 限流（HTTP 429）`)
  if (status >= 500) return new ConnectorError('platform_unavailable', detail)
  if (merge && (status === 405 || status === 406 || status === 409 || status === 422)) {
    return new ConnectorError('merge_failed', detail)
  }
  return new ConnectorError('platform_error', detail)
}

function mergeStatusOf(raw: Record<string, unknown>): string | null {
  const detailed = str(raw.detailed_merge_status).trim()
  if (detailed !== '') return detailed
  const legacy = str(raw.merge_status).trim()
  return legacy === '' ? null : legacy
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

  const requireAuth = (): GitLabAuth => {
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

  const headersOf = (token: string, json: boolean): Record<string, string> => ({
    'private-token': token,
    accept: 'application/json',
    'user-agent': 'workbench-code-host',
    ...(json ? { 'content-type': 'application/json' } : {}),
  })

  const request = async (
    token: string,
    what: string,
    url: string,
    init: { method: string; body?: string; merge?: boolean },
  ): Promise<unknown> => {
    let response: Response
    try {
      response = await fetchImpl(url, {
        method: init.method,
        headers: headersOf(token, init.body !== undefined),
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

  /** 有凭据时查同源同目标的已打开 MR；查不到返回 null，响应非法报 platform_error。 */
  const lookupMr = async (
    token: string,
    ctx: ConnectorCallContext,
    head: string,
    target: string,
  ): Promise<GitLabMr | null> => {
    const query =
      '?state=opened' +
      `&source_branch=${encodeURIComponent(head)}` +
      `&target_branch=${encodeURIComponent(target)}` +
      '&per_page=1'
    const data = await request(token, '查询已有 MR', `${projectBase(ctx)}/merge_requests${query}`, {
      method: 'GET',
    })
    if (!Array.isArray(data)) {
      throw new ConnectorError('platform_error', '查询已有 MR 失败：平台响应不是 MR 列表')
    }
    if (data.length === 0) return null
    const mr = parseMr(data[0])
    if (mr === null) {
      throw new ConnectorError('platform_error', '查询已有 MR 失败：平台响应缺少 MR 编号或链接')
    }
    return mr
  }

  /** 校验并解析 MR 选择参数（纯本地校验，不依赖凭据）：显式编号或源/目标分支。 */
  const resolveSelector = (ctx: ConnectorCallContext, input: PrSelector): MrSelector => {
    if (input.number !== undefined) {
      if (!Number.isInteger(input.number) || input.number <= 0) {
        throw new ConnectorError('invalid_request', 'MR 编号（number）必须是正整数')
      }
      return { number: input.number }
    }
    const head = (input.head ?? '').trim() || currentBranchOf(git, ctx.cwd)
    const target = (input.target ?? '').trim() || ctx.mainBranch.trim()
    if (target === '') {
      throw new ConnectorError(
        'missing_target',
        '缺少目标分支：请设置工作区主分支或显式指定 target',
      )
    }
    if (!isValidBranchName(head))
      throw new ConnectorError('invalid_request', `源分支名非法：${head}`)
    if (!isValidBranchName(target))
      throw new ConnectorError('invalid_request', `目标分支名非法：${target}`)
    return { head, target }
  }

  /** 定位 MR：显式编号优先；否则按源分支与目标分支查打开的 MR。 */
  const locateMr = async (
    token: string,
    ctx: ConnectorCallContext,
    selector: MrSelector,
  ): Promise<GitLabMr> => {
    if ('number' in selector) {
      const data = await request(
        token,
        '查询 MR',
        `${projectBase(ctx)}/merge_requests/${selector.number}`,
        { method: 'GET' },
      )
      const mr = parseMr(data)
      if (mr === null) {
        throw new ConnectorError('platform_error', '查询 MR 失败：平台响应缺少 MR 编号或链接')
      }
      return mr
    }
    const mr = await lookupMr(token, ctx, selector.head, selector.target)
    if (mr === null) {
      throw new ConnectorError(
        'not_found',
        `找不到 ${selector.head} → ${selector.target} 的 open MR`,
      )
    }
    return mr
  }

  /** 组装 PR/MR 引用：优先 MR 响应字段，缺字段回落选择参数与上下文。 */
  const refOf = (
    mr: GitLabMr,
    input: PrSelector,
    ctx: ConnectorCallContext,
    override: Partial<PullRequestRef> = {},
  ): PullRequestRef => ({
    number: override.number ?? mr.iid,
    url: override.url || mr.url,
    headSha: override.headSha || mr.headSha,
    head: override.head || mr.head || (input.head ?? '').trim() || currentBranchOf(git, ctx.cwd),
    target: override.target || mr.target || (input.target ?? '').trim() || ctx.mainBranch.trim(),
  })

  const submitChange = async (
    input: SubmitChangeRequest,
    ctx: ConnectorCallContext,
  ): Promise<SubmitChangeResult> => {
    const { title, body, head, target } = resolveSubmitTarget(input, ctx, git)
    // 凭据必须在推送前解析：缺凭据时不推送、不建单，避免半完成状态。
    const auth = requireAuth()
    pushBranch(git, ctx.cwd, head, auth.token)

    const existing = await lookupMr(auth.token, ctx, head, target)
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
    const mr = parseMr(data)
    if (mr === null) {
      throw new ConnectorError('platform_error', `${label} 失败：平台响应缺少 MR 编号或链接`)
    }
    return { action, platform: 'gitlab', number: mr.iid, url: mr.url, head, target }
  }

  const ciStatus = async (
    ctx: ConnectorCallContext,
    input: CiStatusRequest = {},
  ): Promise<CiStatusResult> => {
    const selector = resolveSelector(ctx, input)
    const auth = requireAuth()
    const mr = await locateMr(auth.token, ctx, selector)
    const pipeline = asObject(mr.raw.head_pipeline)
    if (pipeline === null) {
      const headSha = mr.headSha.trim()
      if (headSha === '') {
        throw new ConnectorError('platform_error', '查询 CI 状态失败：平台响应缺少 head 提交号')
      }
      return {
        platform: 'gitlab',
        pr: refOf(mr, input, ctx),
        status: 'waiting',
        scope: 'none',
        noChecks: true,
        headSha,
        checks: [],
      }
    }
    const status = str(pipeline.status).trim()
    if (status === '') {
      throw new ConnectorError('platform_error', '查询 CI 状态失败：平台响应缺少流水线状态')
    }
    const headSha = mr.headSha || str(pipeline.sha).trim()
    if (headSha === '') {
      throw new ConnectorError('platform_error', '查询 CI 状态失败：平台响应缺少 head 提交号')
    }
    const pr = refOf(mr, input, ctx, { headSha })
    const state = normalizePipelineStatus(status)
    const check: CiCheckResult = {
      name: pipelineName(pipeline),
      url: str(pipeline.web_url).trim() || mr.url,
      state,
      raw: status,
    }
    return {
      platform: 'gitlab',
      pr,
      status: state,
      scope: 'all',
      noChecks: false,
      headSha,
      checks: [check],
    }
  }

  const mergeStatus = async (
    ctx: ConnectorCallContext,
    input: MergeStatusRequest = {},
  ): Promise<MergeStatusResult> => {
    const selector = resolveSelector(ctx, input)
    const auth = requireAuth()
    const mr = await locateMr(auth.token, ctx, selector)
    const status = mergeStatusOf(mr.raw)
    const reasons: string[] = []
    if (mr.raw.has_conflicts === true) reasons.push('存在合并冲突（has_conflicts）')
    if (status === null) {
      if (reasons.length === 0) reasons.push('平台尚未给出可合并状态，请稍后重试')
    } else if (!MERGEABLE_STATUSES.has(status)) {
      const conflictCovered = mr.raw.has_conflicts === true && CONFLICT_STATUSES.has(status)
      if (!conflictCovered) {
        reasons.push(MERGE_STATUS_REASONS[status] ?? `平台报告当前不可合并（${status}）`)
      }
    }
    return {
      platform: 'gitlab',
      pr: refOf(mr, input, ctx),
      mergeable: reasons.length === 0,
      reasons,
      mergeableState: status,
    }
  }

  const deleteBranch = async (
    auth: GitLabAuth,
    base: string,
    branch: string,
  ): Promise<string | null> => {
    let response: Response
    try {
      response = await fetchImpl(`${base}/repository/branches/${encodeURIComponent(branch)}`, {
        method: 'DELETE',
        headers: headersOf(auth.token, false),
      })
    } catch (error) {
      return `网络错误：${excerpt(String(error), auth.token)}`
    }
    const raw = await response.text()
    if (response.ok) return null
    return `HTTP ${response.status}：${excerpt(raw, auth.token)}`
  }

  const merge = async (
    ctx: ConnectorCallContext,
    input: MergeRequest = {},
  ): Promise<MergeResult> => {
    const selector = resolveSelector(ctx, input)
    const auth = requireAuth()
    const mr = await locateMr(auth.token, ctx, selector)
    const base = projectBase(ctx)
    const expected = (input.headSha ?? '').trim()
    const payload: { squash: false; should_remove_source_branch: false; sha?: string } = {
      // 显式关闭 squash 与平台侧删分支：删分支由连接器按受保护分支规则自己做。
      squash: false,
      should_remove_source_branch: false,
    }
    if (expected !== '') payload.sha = expected
    const data = await request(auth.token, '合并 MR', `${base}/merge_requests/${mr.iid}/merge`, {
      method: 'PUT',
      body: JSON.stringify(payload),
      merge: true,
    })
    const merged = asObject(data)
    if (merged === null) {
      throw new ConnectorError('platform_error', '合并 MR 失败：平台响应格式异常')
    }
    const state = str(merged.state).trim()
    if (state !== 'merged') {
      throw new ConnectorError(
        'merge_failed',
        `合并 MR 失败：MR 未进入已合并状态（state=${state === '' ? '缺失' : state}）`,
      )
    }
    const pr = refOf(mr, input, ctx, {
      ...(typeof merged.iid === 'number' ? { number: merged.iid } : {}),
      ...(str(merged.web_url).trim() === '' ? {} : { url: str(merged.web_url).trim() }),
      ...(str(merged.source_branch).trim() === ''
        ? {}
        : { head: str(merged.source_branch).trim() }),
      ...(str(merged.target_branch).trim() === ''
        ? {}
        : { target: str(merged.target_branch).trim() }),
    })
    const mergeCommitSha = str(merged.merge_commit_sha).trim()
    const warnings: string[] = []
    let sourceBranchDeleted = false
    if (PROTECTED_SOURCE.test(pr.head)) {
      warnings.push(`源分支 ${pr.head} 属于受保护分支，合并后保留不删`)
    } else {
      const failure = await deleteBranch(auth, base, pr.head)
      if (failure === null) sourceBranchDeleted = true
      else warnings.push(`删除源分支 ${pr.head} 失败：${failure}`)
    }
    return {
      platform: 'gitlab',
      merged: true,
      pr,
      mergeCommitSha: mergeCommitSha === '' ? null : mergeCommitSha,
      sourceBranchDeleted,
      warnings,
    }
  }

  return { platform: 'gitlab', submitChange, ciStatus, mergeStatus, merge }
}
