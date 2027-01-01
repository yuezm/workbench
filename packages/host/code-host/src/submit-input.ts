/** 提交变更的公共入参校验：标题、源分支、目标分支；GitHub 与 GitLab 适配器共用。 */
import { isValidBranchName } from '@workbench/protocol/branch'
import type { SubmitChangeRequest } from '@workbench/protocol/connector'
import { ConnectorError } from './error'
import { currentBranchOf, type GitRunner } from './git'
import { redactSecrets } from './redact'
import type { ConnectorCallContext } from './types'

/** 合并后永不删除的源分支：主干与发布分支误删代价最高。 */
export const PROTECTED_SOURCE = /^(main|master|develop|release\/.+)$/u

export interface SubmitTarget {
  title: string
  body: string
  head: string
  target: string
}

export function resolveSubmitTarget(
  input: SubmitChangeRequest,
  ctx: ConnectorCallContext,
  git: GitRunner,
): SubmitTarget {
  const title = input.title.trim()
  if (title === '') throw new ConnectorError('invalid_request', '缺少 PR 标题（title）')
  const head = (input.head ?? '').trim() || currentBranchOf(git, ctx.cwd)
  const target = (input.target ?? '').trim() || ctx.mainBranch.trim()
  if (target === '')
    throw new ConnectorError('missing_target', '缺少目标分支：请设置工作区主分支或显式指定 target')
  if (!isValidBranchName(head)) throw new ConnectorError('invalid_request', `源分支名非法：${head}`)
  if (!isValidBranchName(target))
    throw new ConnectorError('invalid_request', `目标分支名非法：${target}`)
  if (head === target) {
    throw new ConnectorError(
      'same_branch',
      `源分支与目标分支相同（${head}）：同分支直推主干不在连接器范围内`,
    )
  }
  return { title, body: input.body, head, target }
}

/** 推送当前分支到 origin；失败报 push_failed 并脱敏 token。 */
export function pushBranch(git: GitRunner, cwd: string, head: string, token: string): void {
  const push = git(cwd, ['push', 'origin', `refs/heads/${head}:refs/heads/${head}`])
  if (push.code !== 0) {
    const detail = redactSecrets(`${push.stdout}\n${push.stderr}`.trim().slice(0, 500), [token])
    throw new ConnectorError('push_failed', `推送分支 ${head} 失败：${detail}`)
  }
}
