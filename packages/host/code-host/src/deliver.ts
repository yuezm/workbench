/**
 * 「合代码」单阶段编排命令（deliver）：幂等对账，按外部事实推进提 PR → 等 CI → 确认/合并。
 *
 * 每轮重跑不依赖「第几步」游标：查 CI（未绿用 later 挂起复查）→ CI 绿后默认调 merge-guard 走确认卡护栏，
 * 或（--auto-merge）直接查 merge-status 调 merge。脚本无回执块且退出 0 会触发阶段 done 出口，因此「原地停住」
 * 或「等人确认」都必须走 ask 卡挂起，不能静默退出。
 */
import { mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import {
  CONNECTOR_ENV_KEYS,
  CONNECTOR_PATHS,
  type MergeGuardResult,
  type MergeResult,
  type MergeStatusResult,
  type PrSelector,
  type SubmitChangeResult,
} from '@workbench/protocol/connector'
import type { Ask } from '@workbench/protocol/inputs'
import { mergeBlockedAsk, mergeFailedAsk } from './confirm-merge'
import { rejectionReasons, postConnector, mergeSuccessSummaryLines } from './do-merge'
import {
  deliverConfirmAsk,
  deliverSubmitFailedAsk,
  mergeGuardNextAction,
  toMergedGuardResult,
} from './deliver-decide'
import { redactingIo } from './redact'
import { CI_WAIT_DEFAULTS, evaluateCiRound, renderCiOutcomeLines } from './ci-wait'
import { isTransientConnectorError } from './error'
import { currentBranchOf, runGit, type GitRunner } from './git'

export interface DeliverIo {
  env: NodeJS.ProcessEnv
  fetch?: typeof fetch
  now?: () => Date
  cwd?: string
  git?: GitRunner
  stdout: (line: string) => void
  stderr: (line: string) => void
}

export interface DeliverArgs {
  selector: PrSelector
  title?: string
  body?: string
  autoMerge: boolean
  maxWaitMinutes: number
}

interface DeliverState {
  prNumber: number | null
  title: string
  headSha: string | null
  startedAt: string | null
}

const STATE_FILE_RE = /[^A-Za-z0-9._-]/gu

function statePath(env: NodeJS.ProcessEnv): string {
  const dir = (env[CONNECTOR_ENV_KEYS.stateDir] ?? '').trim()
  const base = dir === '' ? join(tmpdir(), 'workbench-deliver') : dir
  const task = ((env[CONNECTOR_ENV_KEYS.taskId] ?? '').trim() || 'default').replace(
    STATE_FILE_RE,
    '_',
  )
  const stage = ((env[CONNECTOR_ENV_KEYS.stageId] ?? '').trim() || 'default').replace(
    STATE_FILE_RE,
    '_',
  )
  return join(base, `deliver-${task}-${stage}.json`)
}

function readState(file: string): DeliverState | null {
  let raw: string
  try {
    raw = readFileSync(file, 'utf8')
  } catch {
    return null
  }
  try {
    const parsed: unknown = JSON.parse(raw)
    if (typeof parsed !== 'object' || parsed === null) return null
    const r = parsed as Record<string, unknown>
    const prNumber =
      typeof r.prNumber === 'number' && Number.isInteger(r.prNumber) && r.prNumber > 0
        ? r.prNumber
        : null
    const title = typeof r.title === 'string' ? r.title : ''
    const headSha = typeof r.headSha === 'string' ? r.headSha : null
    const startedAt =
      typeof r.startedAt === 'string' && !Number.isNaN(Date.parse(r.startedAt)) ? r.startedAt : null
    return { prNumber, title, headSha, startedAt }
  } catch {
    return null
  }
}

function writeState(file: string, state: DeliverState): void {
  try {
    mkdirSync(dirname(file), { recursive: true })
    writeFileSync(file, JSON.stringify(state))
  } catch {
    // 状态写不进去不拦本轮结论：退化为按当前事实重查（wait-ci 计时退化为每轮起算）。
  }
}

function clearState(file: string): void {
  try {
    rmSync(file, { force: true })
  } catch {
    // 清理失败不影响已产出的合并结论。
  }
}

function clearTimer(file: string, state: DeliverState): DeliverState {
  const next = { ...state, headSha: null, startedAt: null }
  writeState(file, next)
  return next
}

function defaultPrTitle(cwd: string, git: GitRunner): string {
  const subject = git(cwd, ['log', '-1', '--pretty=%s'])
  if (subject.code === 0 && subject.stdout.trim() !== '') return subject.stdout.trim()
  try {
    return currentBranchOf(git, cwd)
  } catch {
    return '代码交付'
  }
}

function askBlock(ask: Ask): string {
  return ['```json', JSON.stringify({ ask: [ask] }), '```'].join('\n')
}

export async function runDeliver(args: DeliverArgs, io: DeliverIo): Promise<number> {
  const { stdout: out, stderr: err } = redactingIo(io.env, io)
  const baseUrl = (io.env[CONNECTOR_ENV_KEYS.url] ?? '').trim().replace(/\/+$/u, '')
  const token = (io.env[CONNECTOR_ENV_KEYS.tokenKey] ?? '').trim()
  if (baseUrl === '' || token === '') {
    err(`缺少连接器环境：需要宿主注入 ${CONNECTOR_ENV_KEYS.url} 与 ${CONNECTOR_ENV_KEYS.tokenKey}`)
    return 2
  }
  const fetchImpl = io.fetch ?? globalThis.fetch
  const nowMs = (io.now ?? (() => new Date()))().getTime()
  const file = statePath(io.env)
  let state = readState(file) ?? { prNumber: null, title: '', headSha: null, startedAt: null }
  const post = <T>(path: string, body: unknown) =>
    postConnector<T>(fetchImpl, baseUrl, token, path, body)

  const emitAsk = (ask: Ask): number => {
    state = clearTimer(file, state)
    out(ask.text as string)
    out(askBlock(ask))
    return 0
  }

  const emitMergeFailed = (reasons: string[], prUrl: string | null = null): number =>
    emitAsk(mergeFailedAsk({ reasons, prUrl }))

  // 1. 确认 PR 已建立（给了 --pr 或状态文件已记 prNumber 时跳过重复 submit）。
  if (args.selector.number === undefined && state.prNumber === null) {
    const title =
      (args.title ?? '').trim() ||
      state.title ||
      defaultPrTitle(io.cwd ?? process.cwd(), io.git ?? runGit)
    const submitted = await post<SubmitChangeResult>(CONNECTOR_PATHS.submitChange, {
      title,
      body: args.body ?? '',
      ...(args.selector.head === undefined ? {} : { head: args.selector.head }),
      ...(args.selector.target === undefined ? {} : { target: args.selector.target }),
    })
    if (!submitted.ok) {
      const reason = isTransientConnectorError(submitted.code)
        ? `提交遇到临时错误（${submitted.code}），可稍后重试：${submitted.message}`
        : `提交失败（${submitted.code}）：${submitted.message}`
      return emitAsk(deliverSubmitFailedAsk(reason))
    }
    state = { prNumber: submitted.value.number, title, headSha: null, startedAt: null }
    writeState(file, state)
    out(
      `已${submitted.value.action === 'created' ? '创建' : '复用'} PR/MR #${submitted.value.number}：${submitted.value.url}`,
    )
  } else if (args.selector.number !== undefined && state.prNumber !== args.selector.number) {
    state = { ...state, prNumber: args.selector.number }
    writeState(file, state)
  }
  const selector: PrSelector =
    args.selector.number === undefined && state.prNumber !== null
      ? { ...args.selector, number: state.prNumber }
      : args.selector

  // 2. 查 CI 并按 wait-ci 同一口径决定 later / CI 失败卡 / CI 通过。
  const ciRound = async (
    currentState: DeliverState,
  ): Promise<{ exitCode: number; passedHead: null } | { exitCode: null; passedHead: string }> => {
    const round = await evaluateCiRound({
      fetchImpl,
      baseUrl,
      token,
      selector,
      maxWaitMinutes: args.maxWaitMinutes,
      nowMs,
      state:
        currentState.headSha !== null && currentState.startedAt !== null
          ? { headSha: currentState.headSha, startedAt: currentState.startedAt }
          : null,
    })
    if (round.outcome.kind === 'passed') {
      return { exitCode: null, passedHead: round.outcome.headSha }
    }
    for (const line of renderCiOutcomeLines(round.outcome, nowMs)) out(line)
    if (round.next === null) {
      state = clearTimer(file, currentState)
    } else {
      state = { ...currentState, headSha: round.next.headSha, startedAt: round.next.startedAt }
      writeState(file, state)
    }
    return { exitCode: 0, passedHead: null }
  }

  const ciCheck = await ciRound(state)
  if (ciCheck.exitCode !== null) return ciCheck.exitCode
  const ciHead = ciCheck.passedHead

  // 3. CI 已通过：确认卡路径走宿主 merge-guard（先问后合）；--auto-merge 路径直接 merge-status + merge。
  if (args.autoMerge) {
    const status = await post<MergeStatusResult>(CONNECTOR_PATHS.mergeStatus, selector)
    if (!status.ok) {
      if (isTransientConnectorError(status.code)) {
        const timerState =
          state.headSha === null || state.startedAt === null
            ? { ...state, headSha: ciHead, startedAt: new Date(nowMs).toISOString() }
            : state
        const elapsed = nowMs - Date.parse(timerState.startedAt as string)
        if (elapsed >= args.maxWaitMinutes * 60_000) {
          return emitAsk(
            mergeFailedAsk({ reasons: [`查询合并状态持续失败：${status.message}`], prUrl: null }),
          )
        }
        state = timerState
        writeState(file, state)
        return emitLaterOnly(out, nowMs, `查询合并状态遇到临时错误（${status.code}），稍后复查`)
      }
      return emitMergeFailed([`查询合并状态失败（${status.code}）：${status.message}`])
    }
    if (!status.value.mergeable) return emitAsk(mergeBlockedAsk(status.value))
    if (status.value.pr.headSha !== ciHead) {
      state = { ...state, headSha: ciHead, startedAt: new Date(nowMs).toISOString() }
      writeState(file, state)
      return emitLaterOnly(
        out,
        nowMs,
        `PR/MR head 在合并前变化（${ciHead} → ${status.value.pr.headSha}），重新等待 CI`,
      )
    }
    const merged = await post<MergeResult>(CONNECTOR_PATHS.merge, { ...selector, headSha: ciHead })
    if (!merged.ok) {
      return emitMergeFailed(
        [`平台合并接口报错：${merged.message}（${merged.code}）`],
        status.value.pr.url,
      )
    }
    clearState(file)
    const summary = toMergedGuardResult(merged.value)
    for (const line of mergeSuccessSummaryLines(summary)) out(line)
    return 0
  }

  const guard = await post<MergeGuardResult>(CONNECTOR_PATHS.mergeGuard, selector)
  if (!guard.ok) {
    return emitMergeFailed([`调用合并护栏失败（${guard.code}）：${guard.message}`])
  }
  if (guard.value.decision === 'merged') {
    clearState(file)
    for (const line of mergeSuccessSummaryLines(guard.value)) out(line)
    return 0
  }
  const action = mergeGuardNextAction(guard.value)
  if (action === 'ci-changed') {
    const second = await ciRound(state)
    if (second.exitCode !== null) return second.exitCode
    state = { ...state, headSha: second.passedHead, startedAt: new Date(nowMs).toISOString() }
    writeState(file, state)
    return emitLaterOnly(out, nowMs, '确认后复查 CI 已恢复通过，稍后执行合并')
  }
  if (action === 'confirm-or-blocked') {
    const status = await post<MergeStatusResult>(CONNECTOR_PATHS.mergeStatus, selector)
    if (!status.ok) {
      return emitMergeFailed([`查询合并状态失败（${status.code}）：${status.message}`])
    }
    if (!status.value.mergeable) return emitAsk(mergeBlockedAsk(status.value))
    const title = state.title || defaultPrTitle(io.cwd || process.cwd(), io.git ?? runGit)
    return emitAsk(deliverConfirmAsk(status.value, title))
  }
  return emitMergeFailed(rejectionReasons(guard.value), guard.value.prUrl)
}

function emitLaterOnly(out: (line: string) => void, nowMs: number, summary: string): number {
  const at = new Date(nowMs + CI_WAIT_DEFAULTS.intervalMinutes * 60_000).toISOString()
  out(summary)
  out(['```json', JSON.stringify({ later: at }), '```'].join('\n'))
  return 0
}
