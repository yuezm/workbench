/**
 * 「合并」执行命令（do-merge）：连接器 CLI 的执行层，供「合并」脚本阶段直接调用。
 *
 * 只调宿主连接器路由 `/api/connector/merge-guard`（护栏在宿主侧完成：确认卡 → CI → head → 可合并性 → 平台合并）：
 * - 合并成功 → 纯文本摘要（脚本退出 0，走阶段 done 出口进入「已完成」）；
 * - 任一项护栏拒绝或平台接口报错 → 文本摘要 + 带选项去向的合并失败卡回执块（ask 挂起等答，不自动重排合并）；
 * - 参数错或缺少宿主注入的连接器环境 → stderr 说明，退出码 2。
 */
import {
  CONNECTOR_ENV_KEYS,
  CONNECTOR_PATHS,
  type MergeGuardResult,
  type PrSelector,
} from '@workbench/protocol/connector'
import { mergeFailedAsk } from '@workbench/protocol/confirm-merge'
import { redactSecrets } from './redact'

export interface DoMergeIo {
  env: NodeJS.ProcessEnv
  fetch?: typeof fetch
  stdout: (line: string) => void
  stderr: (line: string) => void
}

export interface DoMergeArgs {
  selector: PrSelector
}

const errText = (error: unknown): string => (error instanceof Error ? error.message : String(error))

type Envelope =
  { ok: true; value: MergeGuardResult } | { ok: false; error?: { code?: string; message?: string } }

function failureReceipt(reason: string, prUrl: string | null): string {
  const ask = mergeFailedAsk({ reasons: [reason], prUrl })
  return ['```json', JSON.stringify({ ask: [ask] }), '```'].join('\n')
}

/** 护栏拒绝结果 → 失败卡原因列表：护栏原因 + 详情（已含在原因里时不重复）。 */
export function rejectionReasons(
  result: Extract<MergeGuardResult, { decision: 'rejected' }>,
): string[] {
  const reasons = [...result.reasons]
  const detail = (result.detail ?? '').trim()
  if (detail !== '' && !reasons.some((reason) => reason.includes(detail))) {
    reasons.push(`详情：${detail}`)
  }
  return reasons
}

function successSummary(result: Extract<MergeGuardResult, { decision: 'merged' }>): string[] {
  const merge = result.merge
  const commit = merge.mergeCommitSha === null ? '未提供' : merge.mergeCommitSha
  const branch = merge.sourceBranchDeleted ? '已删除' : '未删除'
  const lines = [
    `已合并：${result.platform} PR/MR #${result.pr.number} ${result.prUrl}`,
    `合并提交：${commit}`,
    `源分支：${branch}`,
  ]
  for (const warning of merge.warnings) {
    if (warning.trim() !== '') lines.push(`警告：${warning.trim()}`)
  }
  return lines
}

/** 执行一次「合并」命令：返回进程退出码（0 成功合并或输出失败卡；2 参数/环境缺失）。 */
export async function runDoMerge(args: DoMergeArgs, io: DoMergeIo): Promise<number> {
  const baseUrl = (io.env[CONNECTOR_ENV_KEYS.url] ?? '').trim().replace(/\/+$/u, '')
  const token = (io.env[CONNECTOR_ENV_KEYS.tokenKey] ?? '').trim()
  if (baseUrl === '' || token === '') {
    io.stderr(
      `缺少连接器环境：需要宿主注入 ${CONNECTOR_ENV_KEYS.url} 与 ${CONNECTOR_ENV_KEYS.tokenKey}`,
    )
    return 2
  }
  const secrets = [token, io.env.GH_TOKEN, io.env.GITHUB_TOKEN, io.env.GITLAB_TOKEN]
    .map((value) => (value ?? '').trim())
    .filter((value) => value !== '')
  const out = (line: string): void => io.stdout(redactSecrets(line, secrets))

  const fetchImpl = io.fetch ?? globalThis.fetch
  const fail = (reason: string): number => {
    const text = `合并未完成：${reason}`
    out(text)
    out(failureReceipt(reason, null))
    return 0
  }

  let response: Response
  try {
    response = await fetchImpl(`${baseUrl}${CONNECTOR_PATHS.mergeGuard}`, {
      method: 'POST',
      headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
      body: JSON.stringify(args.selector),
    })
  } catch (error) {
    return fail(`无法连接连接器服务：${errText(error)}`)
  }
  const raw = await response.text()
  let envelope: Envelope
  try {
    envelope = JSON.parse(raw) as Envelope
  } catch {
    return fail(`连接器返回了非 JSON 响应（HTTP ${response.status}）`)
  }
  if (!response.ok || envelope.ok !== true) {
    const code =
      envelope.ok === false
        ? (envelope.error?.code ?? `HTTP ${response.status}`)
        : `HTTP ${response.status}`
    const message = envelope.ok === false ? (envelope.error?.message ?? raw) : raw
    return fail(`连接器调用失败（${code}）：${message}`)
  }

  const result = envelope.value
  if (result.decision === 'merged') {
    for (const line of successSummary(result)) out(line)
    return 0
  }
  const reasons = rejectionReasons(result)
  out(`合并被拒绝（${result.code}）：${reasons.join('；')}`)
  out(
    [
      '```json',
      JSON.stringify({ ask: [mergeFailedAsk({ reasons, prUrl: result.prUrl })] }),
      '```',
    ].join('\n'),
  )
  return 0
}
