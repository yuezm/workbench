/**
 * 「等CI」检查命令：连接器 CLI 的检查层，供「等CI」脚本阶段直接调用。
 *
 * 每轮短 run 只做一次判断并把结果写成脚本文本输出：
 * - 等待 → 输出 `later` 回执块（约两分钟后复查，内核持久化重排 run，不占并发位）；
 * - 通过或无 CI → 纯文本摘要（脚本退出 0，走阶段 done 出口）；
 * - 失败 / 总等待超时 / 确定性错误 → 输出带选项去向的失败卡回执块（ask 优先于 later）。
 *
 * 首次复查前的宽限与总等待计时需要跨轮记住，状态落在宿主注入的数据目录
 * （`WORKBENCH_CONNECTOR_STATE_DIR`，缺省系统临时目录），按任务与阶段分文件，不碰用户仓库。
 */
import { mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import {
  CONNECTOR_ENV_KEYS,
  CONNECTOR_PATHS,
  type CiCheckResult,
  type CiStatusResult,
  type PrSelector,
} from '@workbench/protocol/connector'
import type { OptionAction } from '@workbench/protocol/entities'
import { CARD_TEXT_LIMIT, clipText, joinCapped } from './card-text'
import { isTransientConnectorError } from './error'
import { redactingIo } from './redact'

/** 等CI 默认参数集中定义；总等待上限可由阶段脚本参数 `--max-wait-minutes` 覆盖。 */
export const CI_WAIT_DEFAULTS = {
  /** 复查间隔：首次复查与后续间隔相同。 */
  intervalMinutes: 2,
  /** 首次复查前无任何检查的宽限期：宽限内不判「无 CI」。 */
  graceSeconds: 30,
  /** 总等待上限。 */
  maxWaitMinutes: 60,
} as const

/** 失败卡四个选项与去向（文案与去向下标平行，顺序即展示顺序，推荐项在第一位）。 */
export const CI_FAILURE_OPTIONS = ['让智能体重修（推荐）', '重跑 CI', '暂不处理', '放弃'] as const
export const CI_FAILURE_OPTION_ACTIONS: readonly (OptionAction | null)[] = [
  { do: 'goto', stage: '写代码' },
  { do: 'retry' },
  { do: 'await' },
  { do: 'goto', stage: '已阻塞' },
]

export interface WaitCiIo {
  env: NodeJS.ProcessEnv
  fetch?: typeof fetch
  now?: () => Date
  stdout: (line: string) => void
  stderr: (line: string) => void
}

export interface WaitCiArgs {
  selector: PrSelector
  maxWaitMinutes: number
}

export type CiOutcome =
  | { kind: 'later'; headSha: string | null; summary: string }
  | { kind: 'passed'; headSha: string; summary: string }
  | { kind: 'card'; title: string; text: string }

type Outcome = CiOutcome

export interface CiCheckRoundResult {
  outcome: Outcome
  next: { headSha: string | null; startedAt: string } | null
}

/** 单轮 CI 查询与结论归一（供 deliver 复用，保持与 wait-ci 完全一致的等待/宽限/超时/失败口径）。 */
export async function evaluateCiRound(input: {
  fetchImpl: typeof fetch
  baseUrl: string
  token: string
  selector: PrSelector
  maxWaitMinutes: number
  nowMs: number
  state: { headSha: string | null; startedAt: string } | null
}): Promise<CiCheckRoundResult> {
  const { fetchImpl, baseUrl, token, selector, maxWaitMinutes, nowMs, state } = input
  const queried = await queryCiStatus(fetchImpl, baseUrl, token, selector)
  if (queried.ok) {
    return decideWaitCi({ nowMs, state, result: queried.result, maxWaitMinutes })
  }
  if (queried.transient) {
    return transientWaitOutcome({
      nowMs,
      state,
      code: queried.code,
      message: queried.message,
      maxWaitMinutes,
    })
  }
  return {
    outcome: { kind: 'card', ...deterministicCard(queried.code, queried.message) },
    next: null,
  }
}

interface WaitState {
  headSha: string | null
  startedAt: string
}
const STATE_FILE_RE = /[^A-Za-z0-9._-]/gu
const CHECK_NAME_LIMIT = 80
const MAX_WAIT_MINUTES_CAP = 7 * 24 * 60
const MAX_WAIT_ARG_RE = /^[1-9]\d*$/u

/** 解析 `--max-wait-minutes`：正整数且不超上限（分钟）。 */
export function parseMaxWaitMinutes(raw: string): number | string {
  if (!MAX_WAIT_ARG_RE.test(raw)) return '参数 --max-wait-minutes 必须是正整数（分钟）'
  const minutes = Number(raw)
  if (minutes > MAX_WAIT_MINUTES_CAP) {
    return `参数 --max-wait-minutes 不能超过 ${MAX_WAIT_MINUTES_CAP} 分钟`
  }
  return minutes
}

function statePath(env: NodeJS.ProcessEnv): string {
  const dir = (env[CONNECTOR_ENV_KEYS.stateDir] ?? '').trim()
  const base = dir === '' ? join(tmpdir(), 'workbench-ci-wait') : dir
  const rawTask = (env[CONNECTOR_ENV_KEYS.taskId] ?? '').trim() || 'default'
  const rawStage = (env[CONNECTOR_ENV_KEYS.stageId] ?? '').trim() || 'default'
  const task = rawTask.replace(STATE_FILE_RE, '_')
  const stage = rawStage.replace(STATE_FILE_RE, '_')
  return join(base, `ci-wait-${task}-${stage}.json`)
}

function readState(file: string): WaitState | null {
  let raw: string
  try {
    raw = readFileSync(file, 'utf8')
  } catch {
    return null
  }
  let parsed: unknown
  try {
    parsed = JSON.parse(raw)
  } catch {
    return null
  }
  if (typeof parsed !== 'object' || parsed === null) return null
  const record = parsed as Record<string, unknown>
  if (typeof record.startedAt !== 'string' || Number.isNaN(Date.parse(record.startedAt))) {
    return null
  }
  const startedAt = record.startedAt
  if (record.headSha === undefined || record.headSha === null) return { headSha: null, startedAt }
  if (typeof record.headSha !== 'string') return null
  return { headSha: record.headSha, startedAt }
}

function writeState(file: string, state: WaitState): void {
  try {
    mkdirSync(join(file, '..'), { recursive: true })
    writeFileSync(file, JSON.stringify(state))
  } catch {
    // 状态写不进去不拦本轮结论（宽限与计时退化为每轮重新起算）。
  }
}

function clearState(file: string): void {
  try {
    rmSync(file, { force: true })
  } catch {
    // 状态清不掉不影响本轮结论：下轮结论会覆盖或再清。
  }
}

const clip = (text: string, limit: number): string =>
  text.length <= limit ? text : `${text.slice(0, limit)}…`

/** 检查列表逐条渲染：检查名与原始状态各自截断，整块正文再由 joinCapped 封顶。 */
function checkLines(checks: readonly CiCheckResult[]): string[] {
  return checks.map((check) => {
    const name = clip(check.name, CHECK_NAME_LIMIT)
    const raw = clip(check.raw, CHECK_NAME_LIMIT)
    const url = check.url === null ? '（无链接）' : check.url
    return `- ${name}：${raw}（${url}）`
  })
}

function prLine(result: CiStatusResult): string {
  return `${result.platform} PR/MR #${result.pr.number} ${result.pr.url}（head ${result.pr.headSha}）`
}

function failureCardText(
  result: CiStatusResult,
  reason: string,
  failed: readonly CiCheckResult[],
): string {
  const lines = [
    `仓库：${prLine(result)}`,
    `判定范围：${result.scope === 'required' ? '必过检查' : '全部检查'}`,
    reason,
  ]
  if (failed.length === 0) {
    return clipText(
      [...lines, '失败检查：无失败明细（平台结论为失败）'].join('\n'),
      CARD_TEXT_LIMIT,
    )
  }
  return joinCapped([...lines, '失败检查：'], checkLines(failed))
}

function waitingChecks(checks: readonly CiCheckResult[]): CiCheckResult[] {
  return checks.filter((check) => check.state === 'waiting')
}

function failedChecks(checks: readonly CiCheckResult[]): CiCheckResult[] {
  return checks.filter((check) => check.state === 'failed')
}

function waitSummary(result: CiStatusResult): string {
  const pending = waitingChecks(result.checks)
  if (pending.length === 0) return `等待检查结果（${prLine(result)}）`
  return `等待检查结果：${pending.map((check) => check.name).join('、')}（${prLine(result)}）`
}

function laterJson(nowMs: number): string {
  const at = new Date(nowMs + CI_WAIT_DEFAULTS.intervalMinutes * 60_000).toISOString()
  return ['```json', JSON.stringify({ later: at }), '```'].join('\n')
}

/** 由 Outcome 构造标准输出文本（later 回执或 ask 卡回执；passed 只输出摘要、无回执块）。 */
export function renderCiOutcomeLines(outcome: CiOutcome, nowMs: number): string[] {
  switch (outcome.kind) {
    case 'later':
      return [outcome.summary, laterJson(nowMs)]
    case 'passed':
      return [outcome.summary]
    case 'card': {
      const ask = {
        title: outcome.title,
        text: outcome.text,
        options: [...CI_FAILURE_OPTIONS],
        optionActions: CI_FAILURE_OPTION_ACTIONS,
      }
      return [outcome.text, ['```json', JSON.stringify({ ask: [ask] }), '```'].join('\n')]
    }
  }
}

/** 纯决策：根据当前时间、已存状态与本次查询结果决定输出什么（便于单测逐条覆盖）。 */
export function decideWaitCi(input: {
  nowMs: number
  state: WaitState | null
  result: CiStatusResult
  maxWaitMinutes: number
}): { outcome: Outcome; next: WaitState | null } {
  const { nowMs, state, result, maxWaitMinutes } = input
  const graceMs = CI_WAIT_DEFAULTS.graceSeconds * 1_000
  const maxWaitMs = maxWaitMinutes * 60_000
  // head 变化重置计时与宽限；首次（无状态或无 head）只记 head 与起点。
  const headChanged = state !== null && state.headSha !== null && state.headSha !== result.headSha
  const base: WaitState =
    state === null || headChanged
      ? { headSha: result.headSha, startedAt: new Date(nowMs).toISOString() }
      : { ...state, headSha: result.headSha }
  const elapsedMs = nowMs - Date.parse(base.startedAt)

  if (result.status === 'failed') {
    const failed = failedChecks(result.checks)
    const names = failed.map((check) => check.name)
    const reason =
      names.length > 0 ? `CI 失败（${failed.length} 项检查未通过）。` : 'CI 结论为失败。'
    return {
      outcome: {
        kind: 'card',
        title: 'CI 失败',
        text: failureCardText(result, reason, failed),
      },
      next: null,
    }
  }

  if (result.status === 'passed') {
    return {
      outcome: {
        kind: 'passed',
        headSha: result.headSha,
        summary: `CI 通过（${result.scope === 'required' ? '必过检查' : '全部检查'}）：${prLine(result)}`,
      },
      next: null,
    }
  }

  // 等待：先处理无 CI 的宽限与总等待上限。
  if (result.noChecks) {
    if (elapsedMs < graceMs) {
      const next: WaitState = { ...base }
      return {
        outcome: {
          kind: 'later',
          headSha: result.headSha,
          summary: `暂无任何检查，宽限 ${CI_WAIT_DEFAULTS.graceSeconds} 秒后再查（${prLine(result)}）`,
        },
        next,
      }
    }
    return {
      outcome: {
        kind: 'passed',
        headSha: result.headSha,
        summary: `通过（无 CI）：宽限 ${CI_WAIT_DEFAULTS.graceSeconds} 秒后仍无任何检查，按通过处理（${prLine(result)}）`,
      },
      next: null,
    }
  }

  if (elapsedMs >= maxWaitMs) {
    const pending = waitingChecks(result.checks)
    const lines = [
      `仓库：${prLine(result)}`,
      `等 CI 已超过总等待上限 ${maxWaitMinutes} 分钟，仍未得出通过或失败结论。`,
      pending.length > 0 ? '仍在等待的检查：' : '检查：',
    ]
    return {
      outcome: {
        kind: 'card',
        title: '等 CI 超时',
        text: joinCapped(lines, checkLines(pending.length > 0 ? pending : result.checks)),
      },
      next: null,
    }
  }

  const next: WaitState = { ...base }
  return {
    outcome: { kind: 'later', headSha: result.headSha, summary: waitSummary(result) },
    next,
  }
}

const errText = (error: unknown): string => (error instanceof Error ? error.message : String(error))

type Envelope =
  { ok: true; value: CiStatusResult } | { ok: false; error: { code?: string; message?: string } }

async function queryCiStatus(
  fetchImpl: typeof fetch,
  baseUrl: string,
  token: string,
  selector: PrSelector,
): Promise<
  | { ok: true; result: CiStatusResult }
  | { ok: false; code: string; message: string; transient: boolean }
> {
  let response: Response
  try {
    response = await fetchImpl(`${baseUrl}${CONNECTOR_PATHS.ciStatus}`, {
      method: 'POST',
      headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
      body: JSON.stringify(selector),
    })
  } catch (error) {
    return {
      ok: false,
      code: 'platform_unavailable',
      message: `无法连接连接器服务：${errText(error)}`,
      transient: true,
    }
  }
  const raw = await response.text()
  let envelope: Envelope
  try {
    envelope = JSON.parse(raw) as Envelope
  } catch {
    return {
      ok: false,
      code: 'platform_unavailable',
      message: `连接器返回了非 JSON 响应（HTTP ${response.status}）`,
      transient: true,
    }
  }
  if (response.ok && envelope.ok === true) return { ok: true, result: envelope.value }
  const code = !envelope.ok
    ? (envelope.error?.code ?? `HTTP ${response.status}`)
    : `HTTP ${response.status}`
  const message = !envelope.ok ? (envelope.error?.message ?? raw) : raw
  const transient = isTransientConnectorError(code)
  return { ok: false, code, message, transient }
}

const DETERMINISTIC_REASONS: Record<string, string> = {
  missing_credentials: '缺少平台凭据，连接器无法访问 CI 状态。',
  auth_failed: '平台鉴权失败（凭据无效或权限不足）。',
  not_found: '仓库、分支或 PR/MR 不存在。',
  not_a_repo: '当前目录不是带 origin 远端的 git 仓库。',
  platform_error: '平台接口返回错误。',
  unsupported_platform: '暂不支持该代码托管平台。',
  unauthorized: '连接器令牌无效或已失效。',
}

function deterministicCard(code: string, message: string): { title: string; text: string } {
  const reason = DETERMINISTIC_REASONS[code] ?? '连接器调用失败。'
  const head = `原因：${reason}\n错误码：${code}`
  // 详情可长可短：放得下原样，放不下按剩余预算截断（原因与错误码优先保留）。
  const detail = clipText(`详情：${message}`, CARD_TEXT_LIMIT - head.length - 1)
  return { title: 'CI 查询失败', text: `${head}\n${detail}` }
}

function transientWaitOutcome(input: {
  nowMs: number
  state: { headSha: string | null; startedAt: string } | null
  code: string
  message: string
  maxWaitMinutes: number
}): CiCheckRoundResult {
  const { nowMs, state, code, message, maxWaitMinutes } = input
  const base: WaitState =
    state === null ? { headSha: null, startedAt: new Date(nowMs).toISOString() } : state
  const elapsedMs = nowMs - Date.parse(base.startedAt)
  const detail = `临时错误 ${code}：${message}`
  if (elapsedMs >= maxWaitMinutes * 60_000) {
    return {
      outcome: {
        kind: 'card',
        title: '等 CI 超时',
        text: clipText(
          [
            `等 CI 已超过总等待上限 ${maxWaitMinutes} 分钟，期间未能拿到 CI 结论。`,
            `最后一次错误：${detail}`,
          ].join('\n'),
          CARD_TEXT_LIMIT,
        ),
      },
      next: null,
    }
  }
  return {
    outcome: {
      kind: 'later',
      headSha: base.headSha,
      summary: `CI 查询遇到临时错误，稍后继续复查：${detail}`,
    },
    next: { ...base },
  }
}

/** 执行一轮「等CI」检查：返回进程退出码（0 成功输出回执/摘要；2 参数或环境缺失）。 */
export async function runWaitCi(args: WaitCiArgs, io: WaitCiIo): Promise<number> {
  const { stdout, stderr } = redactingIo(io.env, io)
  const baseUrl = (io.env[CONNECTOR_ENV_KEYS.url] ?? '').trim().replace(/\/+$/u, '')
  const token = (io.env[CONNECTOR_ENV_KEYS.tokenKey] ?? '').trim()
  if (baseUrl === '' || token === '') {
    stderr(
      `缺少连接器环境：需要宿主注入 ${CONNECTOR_ENV_KEYS.url} 与 ${CONNECTOR_ENV_KEYS.tokenKey}`,
    )
    return 2
  }
  const now = io.now ?? (() => new Date())
  const nowMs = now().getTime()
  const file = statePath(io.env)
  const state = readState(file)
  const decision = await evaluateCiRound({
    fetchImpl: io.fetch ?? globalThis.fetch,
    baseUrl,
    token,
    selector: args.selector,
    maxWaitMinutes: args.maxWaitMinutes,
    nowMs,
    state,
  })
  if (decision.next === null) clearState(file)
  else writeState(file, decision.next)
  for (const line of renderCiOutcomeLines(decision.outcome, nowMs)) stdout(line)
  return 0
}
