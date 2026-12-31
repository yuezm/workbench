/** GitHub 适配器：本票实现「提交变更」（推送分支 + 创建/复用并更新 PR）；其余操作留待后续票。 */
import { spawnSync } from 'node:child_process'
import { isValidBranchName } from '@workbench/protocol/branch'
import type { SubmitChangeRequest, SubmitChangeResult } from '@workbench/protocol/connector'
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

function ghAuthToken(env: NodeJS.ProcessEnv): string {
  const gh = spawnSync('gh', ['auth', 'token'], {
    env,
    encoding: 'utf8',
    windowsHide: true,
    shell: process.platform === 'win32',
  })
  const value = (gh.stdout ?? '').trim()
  return gh.status === 0 ? value : ''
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

/** 错误体只留短摘录并脱敏：平台回显的请求头里可能带 token。 */
function excerpt(text: string, token: string): string {
  return redactSecrets(text.slice(0, 300), [token])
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

  const submitChange = async (
    input: SubmitChangeRequest,
    ctx: ConnectorCallContext,
  ): Promise<SubmitChangeResult> => {
    const title = (input.title ?? '').trim()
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
    const auth = resolveGitHubToken(env)
    if (auth === null) throw new ConnectorError('missing_credentials', MISSING_CREDENTIALS_MESSAGE)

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
        `查询已有 PR 失败：${excerpt(error instanceof Error ? error.message : String(error), auth.token)}`,
      )
    }
    if (!lookup.ok) {
      throw new ConnectorError(
        'platform_error',
        `查询已有 PR 失败（HTTP ${lookup.status}）：${excerpt(await lookup.text(), auth.token)}`,
      )
    }
    const listed: unknown = await lookup.json()
    const existing = Array.isArray(listed)
      ? (listed[0] as Record<string, unknown> | undefined)
      : undefined
    const body = (input.body ?? '').trim()

    const send = async (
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
          `${action === 'created' ? '创建' : '更新'} PR 失败：${excerpt(error instanceof Error ? error.message : String(error), auth.token)}`,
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

    if (existing !== undefined && typeof existing.number === 'number') {
      return send('updated', existing.number)
    }
    return send('created', null)
  }

  const unsupported = async (): Promise<never> => {
    throw new ConnectorError('unsupported_operation', 'GitHub 适配器尚未实现该操作')
  }

  return {
    platform: 'github',
    submitChange,
    ciStatus: unsupported,
    mergeStatus: unsupported,
    merge: unsupported,
  }
}
