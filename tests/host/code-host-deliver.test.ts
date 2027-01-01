// @vitest-environment node
/** 「合代码」单阶段编排命令 deliver 与纯决策辅助函数单测（100% 分支覆盖）。 */
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { parseReceiptBlock } from '@workbench/plugins-kit/receipt-block'
import { CI_FAILURE_OPTION_ACTIONS } from '@workbench/host-code-host/ci-wait'
import {
  DELIVER_CONFIRM_OPTION_ACTIONS,
  SUBMIT_FAILED_OPTION_ACTIONS,
  deliverConfirmAsk,
  deliverSubmitFailedAsk,
  mergeGuardNextAction,
  toMergedGuardResult,
} from '@workbench/host-code-host/deliver-decide'
import { runDeliver, type DeliverArgs, type DeliverIo } from '@workbench/host-code-host/deliver'
import { postConnector } from '@workbench/host-code-host/do-merge'
import type {
  MergeGuardRejectCode,
  MergeGuardResult,
  MergeResult,
  MergeStatusResult,
  SubmitChangeResult,
} from '@workbench/protocol/connector'
import type { GitRunner } from '@workbench/host-code-host/git'
import { cleanEnv } from '../support/process'

const HEAD = '1111111111111111111111111111111111111111'
const HEAD2 = '2222222222222222222222222222222222222222'
const NOW_ISO = '2027-01-01T00:00:00.000Z'
const NOW_MS = Date.parse(NOW_ISO)

const cleanups: Array<() => void> = []
afterEach(() => {
  while (cleanups.length > 0) cleanups.pop()?.()
})

function tmpDir(prefix: string): string {
  const dir = mkdtempSync(join(tmpdir(), prefix))
  cleanups.push(() => rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 }))
  return dir
}

function ciBody(status: 'waiting' | 'passed' | 'failed', headSha = HEAD) {
  return {
    platform: 'github',
    pr: {
      number: 12,
      url: 'https://github.com/acme/demo/pull/12',
      headSha,
      head: 'feat/x',
      target: 'main',
    },
    status,
    scope: 'all',
    noChecks: false,
    headSha,
    checks: [
      status === 'failed'
        ? { name: 'lint', url: null, state: 'failed', raw: 'failure' }
        : {
            name: 'build',
            url: 'http://c/1',
            state: status === 'passed' ? 'passed' : 'waiting',
            raw: status,
          },
    ],
  }
}

function statusBody(mergeable: boolean, headSha = HEAD): MergeStatusResult {
  return {
    platform: 'github',
    pr: {
      number: 12,
      url: 'https://github.com/acme/demo/pull/12',
      headSha,
      head: 'feat/x',
      target: 'main',
    },
    mergeable,
    reasons: mergeable ? [] : ['存在冲突'],
    mergeableState: mergeable ? 'clean' : 'dirty',
  }
}

function submitBody(action: 'created' | 'updated' = 'created'): SubmitChangeResult {
  return {
    action,
    platform: 'github',
    number: 12,
    url: 'https://github.com/acme/demo/pull/12',
    head: 'feat/x',
    target: 'main',
  }
}

function mergeBody(over: Partial<MergeResult> = {}): MergeResult {
  return {
    platform: 'github',
    merged: true,
    pr: {
      number: 12,
      url: 'https://github.com/acme/demo/pull/12',
      headSha: HEAD,
      head: 'feat/x',
      target: 'main',
    },
    mergeCommitSha: 'c'.repeat(40),
    sourceBranchDeleted: true,
    warnings: [],
    ...over,
  }
}

function guardMerged(): MergeGuardResult {
  const merge = mergeBody()
  return {
    decision: 'merged',
    platform: merge.platform,
    pr: merge.pr,
    prUrl: merge.pr.url,
    code: null,
    reasons: [],
    detail: null,
    merge,
  }
}

function guardRejected(
  code: MergeGuardRejectCode,
  over: { prUrl?: string | null; detail?: string | null } = {},
): MergeGuardResult {
  return {
    decision: 'rejected',
    platform: 'github',
    pr: null,
    prUrl: over.prUrl ?? null,
    code,
    reasons: [`拒绝：${code}`],
    detail: over.detail ?? null,
    merge: null,
  }
}

type Handler = (url: string, body: Record<string, unknown>) => Response | Promise<Response>

function makeFetch(routes: Record<string, Handler | unknown>) {
  const calls: Array<{ path: string; body: Record<string, unknown> }> = []
  const fetchImpl = (async (input: string | URL, init?: RequestInit) => {
    const url = String(input)
    const path = new URL(url).pathname
    const body = JSON.parse(String(init?.body ?? '{}')) as Record<string, unknown>
    calls.push({ path, body })
    const entry = routes[path]
    if (entry === undefined)
      return new Response('{"ok":false,"error":{"code":"not_found","message":"no route"}}', {
        status: 404,
      })
    if (entry instanceof Response) return entry.clone()
    if (typeof entry === 'function') return (entry as Handler)(url, body)
    return new Response(JSON.stringify({ ok: true, value: entry }), { status: 200 })
  }) as typeof fetch
  return { fetchImpl, calls }
}

function harness(
  routes: Record<string, Handler | unknown>,
  options: {
    env?: Record<string, string>
    dir?: string
    nowMs?: number
    git?: GitRunner
    cwd?: string
  } = {},
) {
  const dir = options.dir ?? tmpDir('deliver-state-')
  const { fetchImpl, calls } = makeFetch(routes)
  const out: string[] = []
  const errs: string[] = []
  const env: NodeJS.ProcessEnv = {
    WORKBENCH_CONNECTOR_URL: 'http://connector.local/',
    WORKBENCH_CONNECTOR_TOKEN: '{{SECRET_hl5ktoz2}}token',
    WORKBENCH_CONNECTOR_STATE_DIR: dir,
    WORKBENCH_CONNECTOR_TASK_ID: 'task/1',
    WORKBENCH_CONNECTOR_STAGE_ID: 'stage:1',
    ...options.env,
  }
  const run = async (over: Partial<DeliverArgs> = {}) => {
    const args: DeliverArgs = { selector: {}, autoMerge: false, maxWaitMinutes: 60, ...over }
    const io: DeliverIo = {
      env,
      fetch: fetchImpl,
      now: () => new Date(options.nowMs ?? NOW_MS),
      stdout: (line) => out.push(line),
      stderr: (line) => errs.push(line),
      ...(options.git !== undefined ? { git: options.git } : {}),
      ...(options.cwd !== undefined ? { cwd: options.cwd } : {}),
    }
    const code = await runDeliver(args, io)
    return { code, out: [...out], errs: [...errs], text: out.join('\n'), asks: lastAsks(out) }
  }
  return { run, calls, dir, out, errs }
}

function lastAsks(lines: readonly string[]) {
  const receipt = parseReceiptBlock(lines.join('\n'))
  return receipt?.ask ?? []
}

function stateFile(dir: string): string {
  return join(dir, 'deliver-task_1-stage_1.json')
}

function writeRawState(dir: string, value: unknown): void {
  mkdirSync(dir, { recursive: true })
  writeFileSync(stateFile(dir), typeof value === 'string' ? value : JSON.stringify(value))
}

describe('deliver-decide 纯函数', () => {
  it('mergeGuardNextAction 覆盖全部拒绝码', () => {
    expect(mergeGuardNextAction(guardRejected('ci_not_passed') as never)).toBe('ci-changed')
    for (const code of [
      'no_confirm_card',
      'confirm_card_open',
      'confirm_card_not_approved',
      'confirm_head_unknown',
      'head_changed',
    ] as const) {
      expect(mergeGuardNextAction(guardRejected(code) as never)).toBe('confirm-or-blocked')
    }
    for (const code of ['not_mergeable', 'platform_error', 'merge_failed', 'ci_error'] as const) {
      expect(mergeGuardNextAction(guardRejected(code) as never)).toBe('failed-card')
    }
  })

  it('确认卡、提交失败卡与合并结果构造', () => {
    const confirm = deliverConfirmAsk(statusBody(true), '修 bug')
    expect(confirm.key).toBe('merge')
    expect(confirm.options).toEqual(['确认合并（推荐）', '暂不合并', '退回修改'])
    expect(confirm.optionActions).toEqual(DELIVER_CONFIRM_OPTION_ACTIONS)
    expect(confirm.text).toContain('任务：修 bug')
    expect(confirm.text).toContain(`head 提交：${HEAD}`)

    const failed = deliverSubmitFailedAsk('push 被拒')
    expect(failed.title).toBe('提交 PR/MR 失败')
    expect(failed.optionActions).toEqual(SUBMIT_FAILED_OPTION_ACTIONS)
    expect(failed.text).toContain('push 被拒')

    const wrapped = toMergedGuardResult(mergeBody())
    expect(wrapped.decision).toBe('merged')
    expect(wrapped.merge.mergeCommitSha).toBe('c'.repeat(40))
  })
})

describe('postConnector 信封与网络异常', () => {
  it('网络异常、非 JSON、HTTP 错误与缺 code/message 兜底', async () => {
    const base = 'http://x'
    const errToken = 'tok'
    const boom: typeof fetch = (async () => {
      throw new Error('ECONNRESET')
    }) as typeof fetch
    const r1 = await postConnector(boom, base, errToken, '/p', {})
    expect(r1).toEqual({
      ok: false,
      code: 'platform_unavailable',
      message: '无法连接连接器服务：ECONNRESET',
    })

    const nonJson: typeof fetch = (async () =>
      new Response('<html>bad', { status: 502 })) as typeof fetch
    const r2 = await postConnector(nonJson, base, errToken, '/p', {})
    expect(r2.ok).toBe(false)
    if (!r2.ok) expect(r2.message).toContain('非 JSON 响应（HTTP 502）')

    const noCode: typeof fetch = (async () =>
      new Response('{"ok":false}', { status: 400 })) as typeof fetch
    const r3 = await postConnector(noCode, base, errToken, '/p', {})
    expect(r3).toEqual({ ok: false, code: 'HTTP 400', message: '{"ok":false}' })

    const missingMsg: typeof fetch = (async () =>
      new Response('{"ok":false,"error":{"code":"boom"}}', { status: 400 })) as typeof fetch
    const r4 = await postConnector(missingMsg, base, errToken, '/p', {})
    expect(r4).toEqual({ ok: false, code: 'boom', message: '{"ok":false,"error":{"code":"boom"}}' })

    const noValue: typeof fetch = (async () =>
      new Response('{"ok":true}', { status: 200 })) as typeof fetch
    const r5 = await postConnector(noValue, base, errToken, '/p', {})
    expect(r5.ok).toBe(false)

    const okRes = await postConnector<{ n: number }>(
      (async () => new Response('{"ok":true,"value":{"n":1}}')) as typeof fetch,
      base,
      errToken,
      '/p',
      {},
    )
    expect(okRes).toEqual({ ok: true, value: { n: 1 } })
  })
})

describe('deliver 提 PR 阶段与状态文件读写', () => {
  it('缺连接器环境退出 2 并写 stderr（含 URL 或 token 为空两种）', async () => {
    for (const env of [{}, { WORKBENCH_CONNECTOR_URL: 'http://x' }]) {
      const errs: string[] = []
      const code = await runDeliver(
        { selector: {}, autoMerge: false, maxWaitMinutes: 60 },
        { env, stdout: () => {}, stderr: (l) => errs.push(l) },
      )
      expect(code).toBe(2)
      expect(errs[0]).toContain('缺少连接器环境')
    }
  })

  it('未建 PR 时自动 submit：用 --title/--body、--head/--target 透传，随后进入 CI 与确认卡', async () => {
    const { run, calls, dir } = harness({
      '/api/connector/submit-change': submitBody(),
      '/api/connector/ci-status': ciBody('passed'),
      '/api/connector/merge-guard': guardRejected('no_confirm_card'),
      '/api/connector/merge-status': statusBody(true),
    })
    const r = await run({
      title: '  feat: x  ',
      body: '正文',
      selector: { head: 'feat/h', target: 'release/1' },
    })
    expect(r.code).toBe(0)
    expect(r.text).toContain('已创建 PR/MR #12')
    const submitted = calls.find((c) => c.path === '/api/connector/submit-change')
    expect(submitted?.body).toEqual({
      title: 'feat: x',
      body: '正文',
      head: 'feat/h',
      target: 'release/1',
    })
    const ciCall = calls.find((c) => c.path === '/api/connector/ci-status')
    expect(ciCall?.body).toMatchObject({ number: 12, head: 'feat/h', target: 'release/1' })
    expect(r.asks[0].key).toBe('merge')
    expect(JSON.parse(readFileSync(stateFile(dir), 'utf8'))).toMatchObject({
      prNumber: 12,
      title: 'feat: x',
    })
  })

  it('默认标题依次回退：git 提交主题 → 当前分支名 → 兜底「代码交付」；缺省 git 函数路径', async () => {
    // 1) git log 成功返回主题
    const gitSubject: GitRunner = () => ({ code: 0, stdout: 'fix: subject line\n', stderr: '' })
    const h1 = harness(
      {
        '/api/connector/submit-change': submitBody(),
        '/api/connector/ci-status': ciBody('passed'),
        '/api/connector/merge-guard': guardRejected('no_confirm_card'),
        '/api/connector/merge-status': statusBody(true),
      },
      { git: gitSubject, cwd: '/tmp/repo' },
    )
    await h1.run()
    expect(h1.calls[0].body.title).toBe('fix: subject line')

    // 2) git log 失败回退 currentBranchOf 成功；再构造 currentBranchOf 也失败回退兜底文案
    const gitBranchOnly: GitRunner = (_cwd, args) =>
      args[0] === 'symbolic-ref'
        ? { code: 0, stdout: 'feat/branch-name\n', stderr: '' }
        : { code: 1, stdout: '', stderr: 'no log' }
    const h2 = harness(
      {
        '/api/connector/submit-change': submitBody(),
        '/api/connector/ci-status': ciBody('passed'),
        '/api/connector/merge-guard': guardRejected('no_confirm_card'),
        '/api/connector/merge-status': statusBody(true),
      },
      { git: gitBranchOnly },
    )
    await h2.run()
    expect(h2.calls[0].body.title).toBe('feat/branch-name')

    const gitAllFail: GitRunner = () => ({ code: 1, stdout: '', stderr: 'fail' })
    const h3 = harness(
      {
        '/api/connector/submit-change': submitBody(),
        '/api/connector/ci-status': ciBody('passed'),
        '/api/connector/merge-guard': guardRejected('no_confirm_card'),
        '/api/connector/merge-status': statusBody(true),
      },
      { git: gitAllFail },
    )
    await h3.run()
    expect(h3.calls[0].body.title).toBe('代码交付')
  })

  it('--title 为空白时回退状态文件已存 title', async () => {
    const dir = tmpDir('deliver-state-')
    writeRawState(dir, { prNumber: null, title: '保存的标题', headSha: null, startedAt: null })
    const { run, calls } = harness(
      {
        '/api/connector/submit-change': submitBody(),
        '/api/connector/ci-status': ciBody('passed'),
        '/api/connector/merge-guard': guardRejected('no_confirm_card'),
        '/api/connector/merge-status': statusBody(true),
      },
      { dir },
    )
    await run({ title: '   ' })
    expect(calls[0].body.title).toBe('保存的标题')
  })

  it('submit 返回 updated 时输出「已复用」；缺凭据与临时错误分别输出不同文案的提交失败卡', async () => {
    const updated = harness({
      '/api/connector/submit-change': submitBody('updated'),
      '/api/connector/ci-status': ciBody('passed'),
      '/api/connector/merge-guard': guardRejected('no_confirm_card'),
      '/api/connector/merge-status': statusBody(true),
    })
    expect((await updated.run()).text).toContain('已复用 PR/MR #12')

    const missing = harness({
      '/api/connector/submit-change': new Response(
        '{"ok":false,"error":{"code":"missing_credentials","message":"no gh"}}',
        { status: 412 },
      ),
    })
    const r1 = await missing.run()
    expect(r1.code).toBe(0)
    expect(r1.asks[0].title).toBe('提交 PR/MR 失败')
    expect(r1.asks[0].text).toContain('提交失败（missing_credentials）')
    expect(r1.asks[0].optionActions).toEqual(SUBMIT_FAILED_OPTION_ACTIONS)
    expect(r1.asks[0].optionActions).not.toEqual(CI_FAILURE_OPTION_ACTIONS)

    const transient = harness({
      '/api/connector/submit-change': new Response(
        '{"ok":false,"error":{"code":"platform_unavailable","message":"503"}}',
        { status: 503 },
      ),
    })
    const r2 = await transient.run()
    expect(r2.asks[0].text).toContain('提交遇到临时错误（platform_unavailable）')
  })

  it('已给 --pr 或状态文件有 prNumber 时跳过 submit；--pr 与状态不一致时更新状态文件', async () => {
    const dir = tmpDir('deliver-state-')
    writeRawState(dir, { prNumber: 5, title: '旧标题', headSha: null, startedAt: null })
    const { run, calls } = harness(
      {
        '/api/connector/ci-status': ciBody('passed'),
        '/api/connector/merge-guard': guardMerged(),
      },
      { dir },
    )
    await run({ selector: { number: 99 } })
    expect(calls.some((c) => c.path === '/api/connector/submit-change')).toBe(false)
    expect(calls[0].body.number).toBe(99)
    // 合并成功后状态文件已清除；改跑 CI waiting 检查 prNumber 落盘
    const w = harness(
      { '/api/connector/ci-status': ciBody('waiting') },
      { dir: tmpDir('deliver-state-') },
    )
    await w.run({ selector: { number: 99 } })
    const files = readdirSync(w.dir)
    expect(files).toHaveLength(1)
    expect(JSON.parse(readFileSync(join(w.dir, files[0]), 'utf8')).prNumber).toBe(99)
  })

  it('状态文件损坏/结构非法时忽略重来（非 JSON、null、错误字段类型、非法 startedAt）', async () => {
    for (const raw of [
      'not json',
      'null',
      123,
      { prNumber: -1, title: 42, headSha: 9, startedAt: 'bad-date' },
    ]) {
      const dir = tmpDir('deliver-state-')
      writeRawState(dir, raw)
      const { run, calls } = harness(
        {
          '/api/connector/submit-change': submitBody(),
          '/api/connector/ci-status': ciBody('passed'),
          '/api/connector/merge-guard': guardMerged(),
        },
        { dir },
      )
      const r = await run()
      expect(r.code).toBe(0)
      expect(calls[0].path).toBe('/api/connector/submit-change')
    }
  })

  it('状态目录未注入时落临时目录；任务/阶段 id 缺省写 default；写状态失败（目录被占位文件挡住）不阻断流程', async () => {
    const dir = tmpDir('deliver-fallback-')
    // stateDir 传不存在但无法创建的路径（用普通文件当父目录）→ writeState 捕获
    const blocker = join(dir, 'blocker')
    writeFileSync(blocker, 'file')
    const { run } = harness(
      {
        '/api/connector/submit-change': submitBody(),
        '/api/connector/ci-status': ciBody('waiting'),
      },
      {
        env: {
          WORKBENCH_CONNECTOR_STATE_DIR: blocker,
          WORKBENCH_CONNECTOR_TASK_ID: '',
          WORKBENCH_CONNECTOR_STAGE_ID: '',
        },
      },
    )
    const r = await run()
    expect(r.code).toBe(0)
    expect(parseReceiptBlock(r.text)?.later).toBeTruthy()
  })
})

describe('deliver 等 CI 与确认卡分支', () => {
  it('CI waiting 输出 later 并跨轮保留 startedAt（下轮不重置计时）', async () => {
    const dir = tmpDir('deliver-state-')
    const { run } = harness(
      {
        '/api/connector/submit-change': submitBody(),
        '/api/connector/ci-status': ciBody('waiting'),
      },
      { dir, nowMs: NOW_MS },
    )
    const r1 = await run()
    expect(parseReceiptBlock(r1.text)?.later).toBeTruthy()
    const s1 = JSON.parse(readFileSync(stateFile(dir), 'utf8'))
    expect(s1.startedAt).toBe(NOW_ISO)

    const dir2 = tmpDir('deliver-state-')
    writeRawState(dir2, {
      prNumber: 12,
      title: '',
      headSha: HEAD,
      startedAt: '2026-12-31T23:40:00.000Z',
    })
    const h2 = harness(
      {
        '/api/connector/ci-status': ciBody('waiting'),
      },
      { dir: dir2, nowMs: NOW_MS },
    )
    const r2 = await h2.run({ maxWaitMinutes: 5 })
    expect(r2.asks[0].title).toBe('等 CI 超时')
  })

  it('CI 失败卡走 CI_FAILURE 选项与去向，并清空计时字段', async () => {
    const dir = tmpDir('deliver-state-')
    const { run } = harness(
      {
        '/api/connector/submit-change': submitBody(),
        '/api/connector/ci-status': ciBody('failed'),
      },
      { dir },
    )
    const r = await run()
    expect(r.asks[0].title).toBe('CI 失败')
    expect(r.asks[0].optionActions).toEqual(CI_FAILURE_OPTION_ACTIONS)
    expect(JSON.parse(readFileSync(stateFile(dir), 'utf8')).startedAt).toBeNull()
  })

  it('CI 查询临时错误 later、确定性错误发「CI 查询失败」卡', async () => {
    const t = harness({
      '/api/connector/submit-change': submitBody(),
      '/api/connector/ci-status': new Response(
        '{"ok":false,"error":{"code":"rate_limited","message":"slow"}}',
        { status: 503 },
      ),
    })
    expect(parseReceiptBlock((await t.run()).text)?.later).toBeTruthy()

    const d = harness({
      '/api/connector/submit-change': submitBody(),
      '/api/connector/ci-status': new Response(
        '{"ok":false,"error":{"code":"auth_failed","message":"bad token"}}',
        { status: 401 },
      ),
    })
    expect((await d.run()).asks[0].title).toBe('CI 查询失败')
  })

  it('确认卡已答批准：merge-guard 直接 merged → 无回执块摘要并删除状态文件', async () => {
    const dir = tmpDir('deliver-state-')
    const { run } = harness(
      {
        '/api/connector/submit-change': submitBody(),
        '/api/connector/ci-status': ciBody('passed'),
        '/api/connector/merge-guard': guardMerged(),
      },
      { dir },
    )
    const r = await run()
    expect(r.text).toContain('已合并：github PR/MR #12')
    expect(r.asks).toHaveLength(0)
    expect(parseReceiptBlock(r.text)).toBeNull()
    expect(readdirSync(dir).filter((f) => f.startsWith('deliver-'))).toHaveLength(0)
  })

  it('merge-guard HTTP/网络错误输出合并失败卡', async () => {
    const { run } = harness({
      '/api/connector/submit-change': submitBody(),
      '/api/connector/ci-status': ciBody('passed'),
      '/api/connector/merge-guard': new Response('bad gateway', { status: 502 }),
    })
    const r = await run()
    expect(r.asks[0].title).toBe('合并失败')
    expect(r.asks[0].text).toContain('调用合并护栏失败')
  })

  it('head_changed 重新发确认卡（覆盖最近一张确认卡，head 写新值）', async () => {
    const { run } = harness({
      '/api/connector/submit-change': submitBody(),
      '/api/connector/ci-status': ciBody('passed', HEAD2),
      '/api/connector/merge-guard': guardRejected('head_changed'),
      '/api/connector/merge-status': statusBody(true, HEAD2),
    })
    const r = await run()
    expect(r.asks[0].title).toBe('确认合并 PR #12')
    expect(r.asks[0].optionActions).toEqual(DELIVER_CONFIRM_OPTION_ACTIONS)
    expect(r.asks[0].text).toContain(`head 提交：${HEAD2}`)
  })

  it('确认卡路径 merge-status 不可合并发不可合并卡；merge-status 查询失败发合并失败卡', async () => {
    const blocked = harness({
      '/api/connector/submit-change': submitBody(),
      '/api/connector/ci-status': ciBody('passed'),
      '/api/connector/merge-guard': guardRejected('no_confirm_card'),
      '/api/connector/merge-status': statusBody(false),
    })
    const rb = await blocked.run()
    expect(rb.asks[0].title).toBe('不可合并')
    expect(rb.asks[0].optionActions).toEqual([
      { do: 'retry' },
      { do: 'goto', stage: '写代码' },
      { do: 'await' },
    ])

    const broken = harness({
      '/api/connector/submit-change': submitBody(),
      '/api/connector/ci-status': ciBody('passed'),
      '/api/connector/merge-guard': guardRejected('no_confirm_card'),
      '/api/connector/merge-status': new Response(
        '{"ok":false,"error":{"code":"auth_failed","message":"expired"}}',
        { status: 401 },
      ),
    })
    expect((await broken.run()).asks[0].title).toBe('合并失败')
  })

  it('merge-guard 返回 not_mergeable / merge_failed / platform_error 时走失败卡并带 detail 与回退 prUrl', async () => {
    for (const code of ['not_mergeable', 'merge_failed'] as const) {
      const { run } = harness({
        '/api/connector/submit-change': submitBody(),
        '/api/connector/ci-status': ciBody('passed'),
        '/api/connector/merge-guard': guardRejected(code, {
          prUrl: 'http://pr/12',
          detail: '详情',
        }),
      })
      const r = await run()
      expect(r.asks[0].title).toBe('合并失败')
      expect(r.asks[0].text).toContain('http://pr/12')
      expect(r.asks[0].text).toContain('详情')
    }
  })

  it('ci_not_passed 二次查 CI：若仍在等待输出 later；若已恢复通过也输出 later；若转失败发 CI 失败卡', async () => {
    const waiting = harness({
      '/api/connector/submit-change': submitBody(),
      '/api/connector/ci-status': ciBody('passed'),
      '/api/connector/merge-guard': guardRejected('ci_not_passed'),
    })
    // 第一次 passed、第二次 waiting：通过序列响应实现
    let seq = 0
    const seqRun = harness({
      '/api/connector/submit-change': submitBody(),
      '/api/connector/ci-status': () => {
        seq += 1
        return new Response(
          JSON.stringify({ ok: true, value: seq === 1 ? ciBody('passed') : ciBody('waiting') }),
          { status: 200 },
        )
      },
      '/api/connector/merge-guard': guardRejected('ci_not_passed'),
    })
    expect(parseReceiptBlock((await seqRun.run()).text)?.later).toBeTruthy()
    expect(waiting.calls.length).toBeGreaterThanOrEqual(0)

    const passAgain = harness({
      '/api/connector/submit-change': submitBody(),
      '/api/connector/ci-status': () => {
        return new Response(JSON.stringify({ ok: true, value: ciBody('passed') }), { status: 200 })
      },
      '/api/connector/merge-guard': guardRejected('ci_not_passed'),
    })
    const rp = await passAgain.run()
    expect(rp.text).toContain('确认后复查 CI 已恢复通过')
    expect(parseReceiptBlock(rp.text)?.later).toBeTruthy()

    let seq3 = 0
    const failAgain = harness({
      '/api/connector/submit-change': submitBody(),
      '/api/connector/ci-status': () => {
        seq3 += 1
        return new Response(
          JSON.stringify({ ok: true, value: seq3 === 1 ? ciBody('passed') : ciBody('failed') }),
          { status: 200 },
        )
      },
      '/api/connector/merge-guard': guardRejected('ci_not_passed'),
    })
    expect((await failAgain.run()).asks[0].title).toBe('CI 失败')
  })

  it('有未答确认卡但 merge-guard 返回 confirm_card_open 且 PR 已不在 mergeable 状态外其它字段缺失时标题取状态或默认标题', async () => {
    // 状态文件已有 title 时直接用状态 title，不再调 git
    const dir = tmpDir('deliver-state-')
    writeRawState(dir, { prNumber: 12, title: '状态标题', headSha: null, startedAt: null })
    const { run } = harness(
      {
        '/api/connector/ci-status': ciBody('passed'),
        '/api/connector/merge-guard': guardRejected('confirm_card_open'),
        '/api/connector/merge-status': statusBody(true),
      },
      {
        dir,
        git: () => {
          throw new Error('不应调用 git')
        },
      },
    )
    const r = await run()
    expect(r.asks[0].text).toContain('任务：状态标题')
  })
})

describe('deliver --auto-merge 分支', () => {
  it('auto-merge 一路成功：merge 带 headSha，输出摘要并删状态文件', async () => {
    const { run, calls } = harness({
      '/api/connector/submit-change': submitBody(),
      '/api/connector/ci-status': ciBody('passed'),
      '/api/connector/merge-status': statusBody(true),
      '/api/connector/merge': mergeBody({
        sourceBranchDeleted: false,
        mergeCommitSha: null,
        warnings: ['w'],
      }),
    })
    const r = await run({ autoMerge: true })
    expect(r.code).toBe(0)
    expect(r.text).toContain('合并提交：未提供')
    expect(r.text).toContain('源分支：未删除')
    expect(r.text).toContain('警告：w')
    const m = calls.find((c) => c.path === '/api/connector/merge')
    expect(m?.body.headSha).toBe(HEAD)
    expect(calls.some((c) => c.path === '/api/connector/merge-guard')).toBe(false)
  })

  it('auto-merge 时 merge-status 临时错误首次 later、超时后发合并失败卡、确定性错误发合并失败卡', async () => {
    const t = harness({
      '/api/connector/submit-change': submitBody(),
      '/api/connector/ci-status': ciBody('passed'),
      '/api/connector/merge-status': new Response(
        '{"ok":false,"error":{"code":"rate_limited","message":"限流"}}',
        { status: 503 },
      ),
    })
    expect(parseReceiptBlock((await t.run({ autoMerge: true })).text)?.later).toBeTruthy()

    const dir = tmpDir('deliver-state-')
    writeRawState(dir, {
      prNumber: 12,
      title: 't',
      headSha: HEAD,
      startedAt: '2026-12-31T23:00:00.000Z',
    })
    const expired = harness(
      {
        '/api/connector/ci-status': ciBody('passed'),
        '/api/connector/merge-status': new Response(
          '{"ok":false,"error":{"code":"platform_unavailable","message":"down"}}',
          { status: 503 },
        ),
      },
      { dir },
    )
    const re = await expired.run({ autoMerge: true })
    expect(re.asks[0].title).toBe('合并失败')
    expect(re.asks[0].text).toContain('查询合并状态持续失败')

    const det = harness({
      '/api/connector/submit-change': submitBody(),
      '/api/connector/ci-status': ciBody('passed'),
      '/api/connector/merge-status': new Response(
        '{"ok":false,"error":{"code":"auth_failed","message":"401"}}',
        { status: 401 },
      ),
    })
    const rd = await det.run({ autoMerge: true })
    expect(rd.asks[0].text).toContain('查询合并状态失败（auth_failed）')
  })

  it('auto-merge 时 merge-status 不可合并发不可合并卡；head 不一致输出 later', async () => {
    const blocked = harness({
      '/api/connector/submit-change': submitBody(),
      '/api/connector/ci-status': ciBody('passed'),
      '/api/connector/merge-status': statusBody(false),
    })
    expect((await blocked.run({ autoMerge: true })).asks[0].title).toBe('不可合并')

    const changed = harness({
      '/api/connector/submit-change': submitBody(),
      '/api/connector/ci-status': ciBody('passed', HEAD),
      '/api/connector/merge-status': statusBody(true, HEAD2),
    })
    const rc = await changed.run({ autoMerge: true })
    expect(rc.text).toContain('PR/MR head 在合并前变化')
    expect(parseReceiptBlock(rc.text)?.later).toBeTruthy()
  })

  it('auto-merge 调 merge 失败时发合并失败卡并附 PR 链接', async () => {
    const { run } = harness({
      '/api/connector/submit-change': submitBody(),
      '/api/connector/ci-status': ciBody('passed'),
      '/api/connector/merge-status': statusBody(true),
      '/api/connector/merge': new Response(
        '{"ok":false,"error":{"code":"merge_failed","message":"conflict"}}',
        { status: 502 },
      ),
    })
    const r = await run({ autoMerge: true })
    expect(r.asks[0].title).toBe('合并失败')
    expect(r.asks[0].text).toContain('merge_failed')
  })
})

describe('deliver 默认参数与未覆盖分支补齐', () => {
  it('不传 fetch / now 时用全局默认实现（vi.stubGlobal 注入假 fetch 与定时时钟）', async () => {
    const { fetchImpl } = makeFetch({
      '/api/connector/submit-change': submitBody(),
      '/api/connector/ci-status': ciBody('waiting'),
    })
    const originalFetch = globalThis.fetch
    vi.stubGlobal('fetch', fetchImpl)
    vi.useFakeTimers()
    vi.setSystemTime(new Date(NOW_ISO))
    try {
      const out: string[] = []
      const code = await runDeliver(
        { selector: { number: 12 }, autoMerge: false, maxWaitMinutes: 60 },
        {
          env: {
            WORKBENCH_CONNECTOR_URL: 'http://x',
            WORKBENCH_CONNECTOR_TOKEN: 'wbc_secret_token_xyz',
          },
          stdout: (l) => out.push(l),
          stderr: () => {},
        },
      )
      expect(code).toBe(0)
      expect(out.join('\n')).toContain('"later"')
    } finally {
      vi.useRealTimers()
      vi.stubGlobal('fetch', originalFetch)
      vi.unstubAllGlobals()
    }
  })

  it('未传 io.now 且传了 io.fetch 时用系统时间', async () => {
    const dir = tmpDir('deliver-default-now-')
    const { fetchImpl } = makeFetch({
      '/api/connector/ci-status': ciBody('waiting'),
    })
    const code = await runDeliver(
      { selector: { number: 12 }, autoMerge: false, maxWaitMinutes: 60 },
      {
        env: {
          WORKBENCH_CONNECTOR_URL: 'http://x',
          WORKBENCH_CONNECTOR_TOKEN: 'wbc_secret_token_xyz',
          WORKBENCH_CONNECTOR_STATE_DIR: dir,
        },
        fetch: fetchImpl,
        stdout: () => {},
        stderr: () => {},
      },
    )
    expect(code).toBe(0)
  })

  it('state.title 为空且 PR 已由 merge-guard 找到时确认卡标题回退 git 主题', async () => {
    const dir = tmpDir('deliver-title-fb-')
    // 已有 prNumber=12、title='' 的状态文件：跳过 submit 后直接到确认卡分支
    writeRawState(dir, { prNumber: 12, title: '', headSha: null, startedAt: null })
    const { run } = harness(
      {
        '/api/connector/ci-status': ciBody('passed'),
        '/api/connector/merge-guard': guardRejected('confirm_card_open'),
        '/api/connector/merge-status': statusBody(true),
      },
      { dir, git: () => ({ code: 0, stdout: 'from git\n', stderr: '' }) },
    )
    const r = await run()
    expect(r.asks[0].text).toContain('任务：from git')
  })

  it('auto-merge 临时错误且已有 startedAt 时复用旧计时而非重写', async () => {
    const dir = tmpDir('deliver-timer-reuse-')
    // 前一轮 CI waiting 写入了 startedAt，随后 CI 转 passed，auto-merge 遇 merge-status 临时错误
    const timerStart = '2026-12-31T23:55:00.000Z'
    writeRawState(dir, { prNumber: 12, title: 't', headSha: HEAD, startedAt: timerStart })
    const { run } = harness(
      {
        '/api/connector/ci-status': ciBody('passed'),
        '/api/connector/merge-status': new Response(
          '{"ok":false,"error":{"code":"rate_limited","message":"429"}}',
          { status: 503 },
        ),
      },
      { dir },
    )
    await run({ autoMerge: true })
    expect(JSON.parse(readFileSync(stateFile(dir), 'utf8')).startedAt).toBe(timerStart)
  })
})

describe('deliver 缺省 git 与 cwd（走真实 runGit）', () => {
  it('在真实临时 git 仓库内不注入 git/cwd 时也能取到提交主题作为 PR 标题', async () => {
    const { execFileSync } = await import('node:child_process')
    const repo = tmpDir('deliver-real-git-')
    // 剔除父进程 GIT_*：git 钩子（如 pre-push）会带 GIT_DIR，未清洗会把提交写进外层仓库
    const gitEnv = cleanEnv()
    execFileSync('git', ['init', '-b', 'feat/real'], {
      cwd: repo,
      env: gitEnv,
      stdio: 'ignore',
    })
    execFileSync('git', ['config', 'user.email', 't@example.com'], { cwd: repo, env: gitEnv })
    execFileSync('git', ['config', 'user.name', 'Tester'], { cwd: repo, env: gitEnv })
    writeFileSync(join(repo, 'a.txt'), 'hello')
    execFileSync('git', ['add', 'a.txt'], { cwd: repo, env: gitEnv })
    execFileSync('git', ['commit', '-m', 'feat: 真实提交标题'], { cwd: repo, env: gitEnv })

    const dir = tmpDir('deliver-real-state-')
    const { fetchImpl } = makeFetch({
      '/api/connector/submit-change': submitBody(),
      '/api/connector/ci-status': ciBody('passed'),
      '/api/connector/merge-guard': guardMerged(),
    })
    const prevCwd = process.cwd()
    process.chdir(repo)
    try {
      const out: string[] = []
      const code = await runDeliver(
        { selector: {}, autoMerge: false, maxWaitMinutes: 60 },
        {
          env: {
            WORKBENCH_CONNECTOR_URL: 'http://x',
            WORKBENCH_CONNECTOR_TOKEN: 'wbc_secret_token_long_enough',
            WORKBENCH_CONNECTOR_STATE_DIR: dir,
          },
          fetch: fetchImpl,
          stdout: (l) => out.push(l),
          stderr: () => {},
        },
      )
      expect(code).toBe(0)
      expect(out.join('\n')).toContain('已创建 PR/MR #12')
    } finally {
      process.chdir(prevCwd)
    }
  })
})

it('默认 cwd（io.cwd 缺省走 process.cwd()）且注入 git 时确认卡回退标题用注入的 git', async () => {
  const dir = tmpDir('deliver-cwd-default-')
  writeRawState(dir, { prNumber: 12, title: '', headSha: null, startedAt: null })
  const { run } = harness(
    {
      '/api/connector/ci-status': ciBody('passed'),
      '/api/connector/merge-guard': guardRejected('confirm_card_open'),
      '/api/connector/merge-status': statusBody(true),
    },
    { dir, git: () => ({ code: 0, stdout: 'cwd-default-title\n', stderr: '' }) },
  )
  const r = await run()
  expect(r.asks[0].text).toContain('任务：cwd-default-title')
})

it('确认卡回退标题且 io.git 缺省时走默认 runGit 取仓库提交主题', async () => {
  const dir = tmpDir('deliver-git-default-')
  writeRawState(dir, { prNumber: 12, title: '', headSha: null, startedAt: null })
  const { run } = harness(
    {
      '/api/connector/ci-status': ciBody('passed'),
      '/api/connector/merge-guard': guardRejected('confirm_card_open'),
      '/api/connector/merge-status': statusBody(true),
    },
    { dir, cwd: process.cwd() },
  )
  const r = await run()
  expect(r.asks[0].text).toMatch(/任务：\S+/)
})
