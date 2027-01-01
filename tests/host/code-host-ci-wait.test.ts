// @vitest-environment node
/** 「等CI」检查命令单测：参数解析、状态文件跨轮保存、五条结论路径与错误归类（e2e 见 code-host-ci-wait-e2e.test.ts）。 */
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  CI_FAILURE_OPTIONS,
  CI_FAILURE_OPTION_ACTIONS,
  CI_WAIT_DEFAULTS,
  parseMaxWaitMinutes,
  runWaitCi,
  type WaitCiIo,
} from '@workbench/host-code-host/ci-wait'
import { parseReceiptBlock } from '@workbench/plugins-kit/receipt-block'
import type { CiStatusResult } from '@workbench/protocol/connector'
import { COMMAND_LIMITS } from '@workbench/protocol/validate'

const cleanups: Array<() => void> = []
afterEach(() => {
  while (cleanups.length > 0) cleanups.pop()?.()
})

function stateDir(): string {
  const dir = mkdtempSync(join(tmpdir(), 'wb-wait-ci-state-'))
  cleanups.push(() => rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }))
  return dir
}

const HEAD = '1111111111111111111111111111111111111111'
const HEAD2 = '2222222222222222222222222222222222222222'

function result(over: Partial<CiStatusResult> = {}): CiStatusResult {
  return {
    platform: 'github',
    pr: {
      number: 12,
      url: 'https://github.com/acme/demo/pull/12',
      headSha: HEAD,
      head: 'feat/x',
      target: 'main',
    },
    status: 'waiting',
    scope: 'all',
    noChecks: false,
    headSha: HEAD,
    checks: [
      {
        name: 'build',
        url: 'https://github.com/acme/demo/runs/1',
        state: 'waiting',
        raw: 'in_progress',
      },
    ],
    ...over,
  }
}

interface RunResult {
  code: number
  out: string[]
  err: string[]
  text: string
}

async function waitCi(options: {
  dir?: string
  now?: string
  argv?: string[]
  result?: CiStatusResult
  response?: { status: number; body: unknown }
  fetchThrows?: Error
  env?: NodeJS.ProcessEnv
  nonJson?: boolean
}): Promise<RunResult> {
  const dir = options.dir ?? stateDir()
  const out: string[] = []
  const err: string[] = []
  const fetchImpl = vi.fn(async () => {
    if (options.fetchThrows !== undefined) throw options.fetchThrows
    if (options.nonJson === true) return new Response('not json', { status: 502 })
    if (options.response !== undefined) {
      return new Response(JSON.stringify(options.response.body), {
        status: options.response.status,
      })
    }
    return new Response(JSON.stringify({ ok: true, value: options.result ?? result() }), {
      status: 200,
    })
  }) as unknown as typeof fetch
  const io: WaitCiIo = {
    env: {
      WORKBENCH_CONNECTOR_URL: 'http://127.0.0.1:9001',
      WORKBENCH_CONNECTOR_TOKEN: 'wbc_secret',
      WORKBENCH_CONNECTOR_TASK_ID: 'task-1',
      WORKBENCH_CONNECTOR_STAGE_ID: 'stage-ci',
      WORKBENCH_CONNECTOR_STATE_DIR: dir,
      ...options.env,
    },
    fetch: fetchImpl,
    now: () => new Date(options.now ?? '2027-01-01T00:00:00.000Z'),
    stdout: (line) => out.push(line),
    stderr: (line) => err.push(line),
  }
  const args = options.argv ?? []
  const maxRaw = args.indexOf('--max-wait-minutes')
  const maxWaitMinutes =
    maxRaw >= 0
      ? (parseMaxWaitMinutes(args[maxRaw + 1]) as number)
      : CI_WAIT_DEFAULTS.maxWaitMinutes
  const prRaw = args.indexOf('--pr')
  const selector = prRaw >= 0 ? { number: Number(args[prRaw + 1]) } : {}
  const code = await runWaitCi({ selector, maxWaitMinutes }, io)
  return { code, out, err, text: out.join('\n') }
}

describe('等CI 检查命令 · 参数与帮助', () => {
  it('--max-wait-minutes 只接受正整数且不超上限', () => {
    expect(parseMaxWaitMinutes('5')).toBe(5)
    expect(parseMaxWaitMinutes('0')).toContain('正整数')
    expect(parseMaxWaitMinutes('-1')).toContain('正整数')
    expect(parseMaxWaitMinutes('abc')).toContain('正整数')
    expect(parseMaxWaitMinutes('10081')).toContain('不能超过')
  })

  it('缺少连接器环境返回 2', async () => {
    const res = await waitCi({
      env: { WORKBENCH_CONNECTOR_URL: '', WORKBENCH_CONNECTOR_TOKEN: '' },
    })
    expect(res.code).toBe(2)
    expect(res.err.join('\n')).toContain('缺少连接器环境')
    const noToken = await waitCi({
      env: { WORKBENCH_CONNECTOR_URL: 'http://127.0.0.1:9001', WORKBENCH_CONNECTOR_TOKEN: '' },
    })
    expect(noToken.code).toBe(2)
    const noUrl = await waitCi({
      env: { WORKBENCH_CONNECTOR_URL: '', WORKBENCH_CONNECTOR_TOKEN: 'wbc_secret' },
    })
    expect(noUrl.code).toBe(2)
  })
})

describe('等CI 检查命令 · 等待与通过', () => {
  it('等待：输出 later 回执（默认两分钟后）并写状态文件；到点通过后输出成功摘要并清状态', async () => {
    const dir = stateDir()
    const first = await waitCi({ dir, now: '2027-01-01T00:00:00.000Z' })
    expect(first.code).toBe(0)
    expect(first.err).toEqual([])
    const block = parseReceiptBlock(first.text)
    expect(block?.later).toBe('2027-01-01T00:02:00.000Z')
    expect(block?.ask).toBeUndefined()
    expect(first.text).toContain('等待检查结果：build')
    const stateFile = join(dir, 'ci-wait-task-1-stage-ci.json')
    expect(JSON.parse(readFileSync(stateFile, 'utf8'))).toMatchObject({
      headSha: HEAD,
      startedAt: '2027-01-01T00:00:00.000Z',
    })

    const passed = await waitCi({
      dir,
      now: '2027-01-01T00:04:00.000Z',
      result: result({
        status: 'passed',
        checks: [
          {
            name: 'build',
            url: 'https://github.com/acme/demo/runs/1',
            state: 'passed',
            raw: 'success',
          },
        ],
      }),
    })
    expect(passed.code).toBe(0)
    expect(parseReceiptBlock(passed.text)).toBeNull()
    expect(passed.text).toContain('CI 通过（全部检查）')
    expect(passed.text).toContain('PR/MR #12')
    const requiredPassed = await waitCi({
      dir: stateDir(),
      result: result({ status: 'passed', scope: 'required' }),
    })
    expect(requiredPassed.text).toContain('CI 通过（必过检查）')
    expect(() => readFileSync(stateFile)).toThrow()
  })

  it('等待中没有任何等待项时摘要仍可读（例如状态 waiting 但检查全是 passed 的边界）', async () => {
    const dir = stateDir()
    const res = await waitCi({
      dir,
      result: result({
        checks: [{ name: 'build', url: null, state: 'passed', raw: 'success' }],
      }),
    })
    expect(res.text).toContain('等待检查结果')
    expect(res.text).not.toContain('：build')
    expect(parseReceiptBlock(res.text)?.later).toBe('2027-01-01T00:02:00.000Z')
  })
})

describe('等CI 检查命令 · 无 CI 宽限期', () => {
  const noChecks = result({ status: 'waiting', scope: 'none', noChecks: true, checks: [] })

  it('宽限期 30 秒内继续 later（不判无 CI）；宽限后再查仍无检查才按通过（无 CI）结束', async () => {
    const dir = stateDir()
    const first = await waitCi({ dir, now: '2027-01-01T00:00:00.000Z', result: noChecks })
    expect(parseReceiptBlock(first.text)?.later).toBe('2027-01-01T00:02:00.000Z')
    expect(first.text).toContain('宽限 30 秒')

    const within = await waitCi({ dir, now: '2027-01-01T00:00:29.000Z', result: noChecks })
    expect(parseReceiptBlock(within.text)?.later).toBe('2027-01-01T00:02:29.000Z')
    expect(within.text).not.toContain('通过（无 CI）')

    const after = await waitCi({ dir, now: '2027-01-01T00:00:30.000Z', result: noChecks })
    expect(parseReceiptBlock(after.text)).toBeNull()
    expect(after.text).toContain('通过（无 CI）')
    expect(after.text).not.toContain('"ask"')
  })

  it('首次检查时间跨轮记住：第二轮无状态时重新计时宽限', async () => {
    const dir = stateDir()
    await waitCi({ dir, now: '2027-01-01T00:00:00.000Z', result: noChecks })
    // 模拟状态文件丢失：宽限重新计算
    rmSync(join(dir, 'ci-wait-task-1-stage-ci.json'))
    const restarted = await waitCi({ dir, now: '2027-01-01T00:10:00.000Z', result: noChecks })
    expect(parseReceiptBlock(restarted.text)?.later).toBe('2027-01-01T00:12:00.000Z')
    expect(restarted.text).not.toContain('通过（无 CI）')
  })
})

describe('等CI 检查命令 · 失败卡', () => {
  it('失败：输出 ask 回执块，选项去向与文案正确，正文含失败检查名称、链接与摘要', async () => {
    const dir = stateDir()
    const res = await waitCi({
      dir,
      result: result({
        status: 'failed',
        scope: 'all',
        checks: [
          {
            name: 'lint',
            url: 'https://github.com/acme/demo/runs/2',
            state: 'failed',
            raw: 'failure',
          },
          {
            name: 'build',
            url: null,
            state: 'passed',
            raw: 'success',
          },
        ],
      }),
    })
    expect(res.code).toBe(0)
    const block = parseReceiptBlock(res.text)
    expect(block?.later).toBeUndefined()
    expect(block?.ask).toHaveLength(1)
    const ask = block!.ask![0]
    expect(ask.title).toBe('CI 失败')
    expect(ask.options).toEqual([...CI_FAILURE_OPTIONS])
    expect(ask.optionActions).toEqual(CI_FAILURE_OPTION_ACTIONS)
    expect(ask.optionActions).toEqual([
      { do: 'goto', stage: '写代码' },
      { do: 'retry' },
      { do: 'await' },
      { do: 'goto', stage: '已阻塞' },
    ])
    expect(ask.text).toContain('lint')
    expect(ask.text).toContain('https://github.com/acme/demo/runs/2')
    expect(ask.text).toContain('failure')
    expect(ask.text).toContain('PR/MR #12')
    expect(ask.text).toContain('https://github.com/acme/demo/pull/12')
    expect(ask.text).not.toContain('build：success')
  })

  it('失败但无失败明细：正文写平台结论为失败，链接仍给出', async () => {
    const res = await waitCi({
      result: result({
        status: 'failed',
        checks: [{ name: 'build', url: null, state: 'passed', raw: 'success' }],
      }),
    })
    const ask = parseReceiptBlock(res.text)?.ask?.[0]
    expect(ask?.text).toContain('无失败明细')
    expect(ask?.text).toContain('PR/MR #12')
    const empty = await waitCi({
      result: result({ status: 'failed', checks: [] }),
    })
    const emptyAsk = parseReceiptBlock(empty.text)?.ask?.[0]
    expect(emptyAsk?.text).toContain('CI 结论为失败')
    expect(emptyAsk?.text).toContain('失败检查：无失败明细（平台结论为失败）')
    const noChecksField = await waitCi({
      result: result({ status: 'waiting', noChecks: true, scope: 'none', checks: [] }),
    })
    expect(noChecksField.text).toContain('宽限 30 秒')
  })

  it('超长检查名截断后仍带省略号与原始状态', async () => {
    const longName = 'x'.repeat(100)
    const res = await waitCi({
      result: result({
        status: 'failed',
        checks: [{ name: longName, url: 'https://example.com/1', state: 'failed', raw: 'failure' }],
      }),
    })
    const text = parseReceiptBlock(res.text)?.ask?.[0].text ?? ''
    expect(text).toContain(`${'x'.repeat(80)}…：failure（https://example.com/1）`)
    expect(text).not.toContain('x'.repeat(81))
    const short = await waitCi({
      result: result({
        status: 'failed',
        checks: [{ name: 'lint', url: null, state: 'failed', raw: 'failure' }],
      }),
    })
    expect(parseReceiptBlock(short.text)?.ask?.[0].text).toContain('- lint：failure（（无链接））')
  })

  it('必过范围写进正文；无链接的失败检查写（无链接）', async () => {
    const res = await waitCi({
      result: result({
        status: 'failed',
        scope: 'required',
        checks: [{ name: 'build', url: null, state: 'failed', raw: 'timed_out' }],
      }),
    })
    const ask = parseReceiptBlock(res.text)?.ask?.[0]
    expect(ask?.text).toContain('必过检查')
    expect(ask?.text).toContain('- build：timed_out（（无链接））')
  })
})

describe('等CI 检查命令 · 卡片正文封顶', () => {
  it('失败卡：上百个长名失败检查时正文不超过上限，写「…等 N 项」，保留 PR 链接与仓库行，回执解析不丢 ask', async () => {
    const checks = Array.from({ length: 100 }, (_, i) => ({
      name: `失败检查-${i}-${'n'.repeat(60)}`,
      url: `https://example.com/run/${i}`,
      state: 'failed' as const,
      raw: 'failure',
    }))
    const res = await waitCi({ result: result({ status: 'failed', checks }) })
    const block = parseReceiptBlock(res.text)
    expect(block?.ask).toHaveLength(1)
    const text = block!.ask![0].text ?? ''
    expect(text.length).toBeLessThanOrEqual(COMMAND_LIMITS.description)
    expect(text).toContain('PR/MR #12')
    expect(text).toContain('https://github.com/acme/demo/pull/12')
    expect(text).toContain('失败检查：')
    expect(text).toContain('…等 100 项')
    expect(text).toContain('失败检查-0-')
  })

  it('超时卡：上百个长名等待检查时正文不超过上限，写「…等 N 项」，回执解析不丢 ask', async () => {
    const dir = stateDir()
    await waitCi({ dir, now: '2027-01-01T00:00:00.000Z' })
    const checks = Array.from({ length: 100 }, (_, i) => ({
      name: `等待检查-${i}-${'w'.repeat(60)}`,
      url: null,
      state: 'waiting' as const,
      raw: 'in_progress',
    }))
    const res = await waitCi({
      dir,
      now: '2027-01-01T01:00:00.000Z',
      result: result({ checks }),
    })
    const block = parseReceiptBlock(res.text)
    expect(block?.ask).toHaveLength(1)
    const text = block!.ask![0].text ?? ''
    expect(text.length).toBeLessThanOrEqual(COMMAND_LIMITS.description)
    expect(text).toContain('总等待上限 60 分钟')
    expect(text).toContain('仍在等待的检查：')
    expect(text).toContain('…等 100 项')
    expect(text).toContain('https://github.com/acme/demo/pull/12')
  })

  it('确定性错误卡与超时临时错误卡：详情超长时正文封顶，保留原因与错误码，回执解析不丢 ask', async () => {
    const dir = stateDir()
    await waitCi({ dir, now: '2027-01-01T00:00:00.000Z' })
    const res = await waitCi({
      dir,
      now: '2027-01-01T00:00:10.000Z',
      response: {
        status: 502,
        body: { ok: false, error: { code: 'platform_error', message: `详情-${'e'.repeat(5000)}` } },
      },
    })
    const block = parseReceiptBlock(res.text)
    expect(block?.ask).toHaveLength(1)
    const text = block!.ask![0].text ?? ''
    expect(text.length).toBeLessThanOrEqual(COMMAND_LIMITS.description)
    expect(text).toContain('原因：平台接口返回错误。')
    expect(text).toContain('错误码：platform_error')
    expect(text).toContain('详情：详情-e')

    const dir2 = stateDir()
    await waitCi({ dir: dir2, now: '2027-01-01T00:00:00.000Z' })
    const timedOut = await waitCi({
      dir: dir2,
      now: '2027-01-01T01:00:00.000Z',
      response: {
        status: 503,
        body: { ok: false, error: { code: 'rate_limited', message: '限'.repeat(5000) } },
      },
    })
    const timeoutBlock = parseReceiptBlock(timedOut.text)
    expect(timeoutBlock?.ask).toHaveLength(1)
    const timeoutText = timeoutBlock!.ask![0].text ?? ''
    expect(timeoutText.length).toBeLessThanOrEqual(COMMAND_LIMITS.description)
    expect(timeoutText).toContain('总等待上限 60 分钟')
    expect(timeoutText).toContain('临时错误 rate_limited')
  })
})

describe('等CI 检查命令 · 总等待上限与 head 变化重置', () => {
  it('超过总等待上限（默认 60 分钟）输出超时卡并说明超时与仍在等待的检查', async () => {
    const dir = stateDir()
    await waitCi({ dir, now: '2027-01-01T00:00:00.000Z' })
    const res = await waitCi({ dir, now: '2027-01-01T01:00:00.000Z' })
    const block = parseReceiptBlock(res.text)
    expect(block?.later).toBeUndefined()
    const ask = block?.ask?.[0]
    expect(ask?.title).toBe('等 CI 超时')
    expect(ask?.text).toContain('总等待上限 60 分钟')
    expect(ask?.text).toContain('build')
    expect(ask?.options).toEqual([...CI_FAILURE_OPTIONS])
    expect(ask?.optionActions).toEqual(CI_FAILURE_OPTION_ACTIONS)
    expect(() => readFileSync(join(dir, 'ci-wait-task-1-stage-ci.json'))).toThrow()
  })

  it('总等待上限可由参数覆盖（分钟）', async () => {
    const dir = stateDir()
    await waitCi({ dir, now: '2027-01-01T00:00:00.000Z', argv: ['--max-wait-minutes', '5'] })
    const stillWaiting = await waitCi({
      dir,
      now: '2027-01-01T00:04:00.000Z',
      argv: ['--max-wait-minutes', '5'],
    })
    expect(parseReceiptBlock(stillWaiting.text)?.later).toBe('2027-01-01T00:06:00.000Z')
    const timedOut = await waitCi({
      dir,
      now: '2027-01-01T00:05:00.000Z',
      argv: ['--max-wait-minutes', '5'],
    })
    expect(parseReceiptBlock(timedOut.text)?.ask?.[0].title).toBe('等 CI 超时')
    expect(parseReceiptBlock(timedOut.text)?.ask?.[0].text).toContain('总等待上限 5 分钟')
  })

  it('超时但等待项为空时列出全部检查明细', async () => {
    const dir = stateDir()
    await waitCi({ dir, now: '2027-01-01T00:00:00.000Z' })
    const res = await waitCi({
      dir,
      now: '2027-01-01T02:00:00.000Z',
      result: result({
        checks: [{ name: 'build', url: null, state: 'passed', raw: 'success' }],
      }),
    })
    const text = parseReceiptBlock(res.text)?.ask?.[0].text ?? ''
    expect(text).toContain('build：success')
    expect(text).toContain('检查：')
  })

  it('head 变化重置计时与宽限：新 head 从零开始计，旧计时作废', async () => {
    const dir = stateDir()
    await waitCi({ dir, now: '2027-01-01T00:00:00.000Z' })
    // 原本 50 分钟后已接近超时；head 变化后重置，再过 15 分钟仍应等待
    const changed = await waitCi({
      dir,
      now: '2027-01-01T00:50:00.000Z',
      result: result({ headSha: HEAD2, pr: { ...result().pr, headSha: HEAD2 } }),
    })
    expect(parseReceiptBlock(changed.text)?.later).toBe('2027-01-01T00:52:00.000Z')
    expect(changed.text).toContain(HEAD2)
    const later = await waitCi({
      dir,
      now: '2027-01-01T01:05:00.000Z',
      result: result({ headSha: HEAD2, pr: { ...result().pr, headSha: HEAD2 } }),
    })
    expect(parseReceiptBlock(later.text)?.later).toBe('2027-01-01T01:07:00.000Z')
    // 新 head 无检查：宽限从头算，不因旧计时判无 CI（旧状态已超过宽限）
    const HEAD3 = '3333333333333333333333333333333333333333'
    const noChecksNewHead = await waitCi({
      dir,
      now: '2027-01-01T01:06:00.000Z',
      result: result({
        headSha: HEAD3,
        noChecks: true,
        scope: 'none',
        checks: [],
        pr: { ...result().pr, headSha: HEAD3 },
      }),
    })
    expect(parseReceiptBlock(noChecksNewHead.text)?.later).toBe('2027-01-01T01:08:00.000Z')
    expect(noChecksNewHead.text).not.toContain('通过（无 CI）')
    const afterGrace = await waitCi({
      dir,
      now: '2027-01-01T01:06:30.000Z',
      result: result({
        headSha: HEAD3,
        noChecks: true,
        scope: 'none',
        checks: [],
        pr: { ...result().pr, headSha: HEAD3 },
      }),
    })
    expect(afterGrace.text).toContain('通过（无 CI）')
  })

  it('状态里没有 head（仅临时错误留下）时首次拿到 head 只补记，不重置计时', async () => {
    const dir = stateDir()
    const first = await waitCi({
      dir,
      now: '2027-01-01T00:00:00.000Z',
      response: {
        status: 503,
        body: { ok: false, error: { code: 'rate_limited', message: '限流' } },
      },
    })
    expect(parseReceiptBlock(first.text)?.later).toBe('2027-01-01T00:02:00.000Z')
    const stateFile = join(dir, 'ci-wait-task-1-stage-ci.json')
    expect(JSON.parse(readFileSync(stateFile, 'utf8')).headSha).toBeNull()
    const after = await waitCi({ dir, now: '2027-01-01T00:40:00.000Z' })
    expect(parseReceiptBlock(after.text)?.later).toBe('2027-01-01T00:42:00.000Z')
    expect(JSON.parse(readFileSync(stateFile, 'utf8'))).toMatchObject({
      headSha: HEAD,
      startedAt: '2027-01-01T00:00:00.000Z',
    })
  })
})

describe('等CI 检查命令 · 错误归类', () => {
  it('临时错误（rate_limited / platform_unavailable）记为等待继续复查；超过上限转超时卡', async () => {
    const dir = stateDir()
    const limited = await waitCi({
      dir,
      now: '2027-01-01T00:00:00.000Z',
      response: {
        status: 503,
        body: { ok: false, error: { code: 'rate_limited', message: '限流' } },
      },
    })
    expect(parseReceiptBlock(limited.text)?.later).toBe('2027-01-01T00:02:00.000Z')
    expect(limited.text).toContain('临时错误 rate_limited')

    const unavailable = await waitCi({
      dir,
      now: '2027-01-01T00:02:00.000Z',
      response: {
        status: 504,
        body: { ok: false, error: { code: 'platform_unavailable', message: '5xx' } },
      },
    })
    expect(parseReceiptBlock(unavailable.text)?.later).toBe('2027-01-01T00:04:00.000Z')

    const timedOut = await waitCi({
      dir,
      now: '2027-01-01T01:00:00.000Z',
      response: {
        status: 503,
        body: { ok: false, error: { code: 'rate_limited', message: '限流' } },
      },
    })
    const ask = parseReceiptBlock(timedOut.text)?.ask?.[0]
    expect(ask?.title).toBe('等 CI 超时')
    expect(ask?.text).toContain('总等待上限 60 分钟')
    expect(ask?.text).toContain('临时错误 rate_limited')
    expect(ask?.optionActions).toEqual(CI_FAILURE_OPTION_ACTIONS)
  })

  it('临时错误在无状态时从当前时刻起算；连接异常与非 JSON 响应按 platform_unavailable 处理', async () => {
    const dir = stateDir()
    const thrown = await waitCi({
      dir,
      now: '2027-01-01T00:00:00.000Z',
      fetchThrows: new Error('ECONNREFUSED'),
    })
    expect(parseReceiptBlock(thrown.text)?.later).toBe('2027-01-01T00:02:00.000Z')
    expect(thrown.text).toContain('无法连接连接器服务：ECONNREFUSED')
    const thrownString = await waitCi({
      dir: stateDir(),
      fetchThrows: 'boom' as unknown as Error,
    })
    expect(thrownString.text).toContain('无法连接连接器服务：boom')
    expect(
      JSON.parse(readFileSync(join(dir, 'ci-wait-task-1-stage-ci.json'), 'utf8')),
    ).toMatchObject({
      headSha: null,
      startedAt: '2027-01-01T00:00:00.000Z',
    })
    const nonJson = await waitCi({ dir, now: '2027-01-01T00:01:00.000Z', nonJson: true })
    expect(nonJson.text).toContain('非 JSON 响应')
    expect(parseReceiptBlock(nonJson.text)?.later).toBe('2027-01-01T00:03:00.000Z')
  })

  it('确定性错误直接发失败卡并清状态，正文写原因与错误码', async () => {
    const dir = stateDir()
    await waitCi({ dir, now: '2027-01-01T00:00:00.000Z' })
    for (const [code, status, expectText] of [
      ['missing_credentials', 412, '缺少平台凭据'],
      ['auth_failed', 502, '平台鉴权失败'],
      ['not_found', 404, '不存在'],
      ['platform_error', 502, '平台接口返回错误'],
      ['not_a_repo', 400, '不是带 origin 远端'],
      ['unsupported_platform', 501, '暂不支持'],
      ['unauthorized', 401, '令牌无效'],
      ['internal', 500, '连接器调用失败'],
    ] as const) {
      await waitCi({ dir, now: '2027-01-01T00:00:00.000Z' })
      const res = await waitCi({
        dir,
        now: '2027-01-01T00:00:10.000Z',
        response: { status, body: { ok: false, error: { code, message: `详情-${code}` } } },
      })
      const ask = parseReceiptBlock(res.text)?.ask?.[0]
      expect(ask?.title).toBe('CI 查询失败')
      expect(ask?.text).toContain(expectText)
      expect(ask?.text).toContain(`错误码：${code}`)
      expect(ask?.text).toContain(`详情-${code}`)
      expect(ask?.optionActions).toEqual(CI_FAILURE_OPTION_ACTIONS)
      expect(parseReceiptBlock(res.text)?.later).toBeUndefined()
      expect(() => readFileSync(join(dir, 'ci-wait-task-1-stage-ci.json'))).toThrow()
    }
  })

  it('错误信封缺少 code/message 时按 HTTP 状态兜底；ok:true 但非 2xx 也按 HTTP 兜底', async () => {
    const res = await waitCi({
      response: { status: 418, body: { ok: false, error: {} } },
    })
    const ask = parseReceiptBlock(res.text)?.ask?.[0]
    expect(ask?.text).toContain('错误码：HTTP 418')
    expect(ask?.text).toContain('详情：')
    const weird = await waitCi({ response: { status: 500, body: { ok: true } } })
    expect(parseReceiptBlock(weird.text)?.ask?.[0].text).toContain('错误码：HTTP 500')
  })

  it('成功状态但信封 ok 不为 true 时按 HTTP 兜底为确定性失败卡', async () => {
    const res = await waitCi({ response: { status: 200, body: { ok: false } } })
    const ask = parseReceiptBlock(res.text)?.ask?.[0]
    expect(ask?.text).toContain('错误码：HTTP 200')
    expect(parseReceiptBlock(res.text)?.later).toBeUndefined()
  })
})

describe('等CI 检查命令 · 状态文件健壮性', () => {
  it('状态文件损坏或形状不对按无状态处理；任务/阶段缺省用 default 且特殊字符替换', async () => {
    const dir = stateDir()
    const file = join(dir, 'ci-wait-task-1-stage-ci.json')
    writeFileSync(file, 'not json')
    const broken = await waitCi({ dir, now: '2027-01-01T00:00:00.000Z' })
    expect(parseReceiptBlock(broken.text)?.later).toBe('2027-01-01T00:02:00.000Z')
    writeFileSync(file, JSON.stringify({ headSha: 5, startedAt: 'bad' }))
    const badShape = await waitCi({ dir, now: '2027-01-01T00:03:00.000Z' })
    expect(parseReceiptBlock(badShape.text)?.later).toBe('2027-01-01T00:05:00.000Z')
    writeFileSync(file, 'null')
    expect(
      parseReceiptBlock((await waitCi({ dir, now: '2027-01-01T00:04:00.000Z' })).text)?.later,
    ).toBe('2027-01-01T00:06:00.000Z')
    writeFileSync(file, JSON.stringify({ headSha: 5, startedAt: '2027-01-01T00:00:00.000Z' }))
    expect(
      parseReceiptBlock((await waitCi({ dir, now: '2027-01-01T00:04:30.000Z' })).text)?.later,
    ).toBe('2027-01-01T00:06:30.000Z')
    writeFileSync(file, JSON.stringify({ startedAt: '2027-01-01T00:00:00.000Z' }))
    const noHeadKey = await waitCi({ dir, now: '2027-01-01T00:05:00.000Z' })
    expect(parseReceiptBlock(noHeadKey.text)?.later).toBe('2027-01-01T00:07:00.000Z')
    writeFileSync(file, JSON.stringify({ headSha: HEAD, startedAt: '2027-01-01T00:00:00.000Z' }))
    writeFileSync(file, JSON.stringify({ headSha: HEAD, startedAt: '2027-01-01T00:00:00.000Z' }))
    expect(
      parseReceiptBlock((await waitCi({ dir, now: '2027-01-01T00:01:00.000Z' })).text)?.later,
    ).toBe('2027-01-01T00:03:00.000Z')
    writeFileSync(file, JSON.stringify([]))
    expect(
      parseReceiptBlock((await waitCi({ dir, now: '2027-01-01T00:01:00.000Z' })).text)?.later,
    ).toBe('2027-01-01T00:03:00.000Z')

    const envDir = stateDir()
    const defaults = await waitCi({
      dir: envDir,
      env: { WORKBENCH_CONNECTOR_TASK_ID: '', WORKBENCH_CONNECTOR_STAGE_ID: 'st/age:1' },
    })
    expect(defaults.code).toBe(0)
    expect(readFileSync(join(envDir, 'ci-wait-default-st_age_1.json'), 'utf8')).toContain(
      'startedAt',
    )
  })

  it('状态目录不可写时不拦本轮结论（按无状态继续输出回执）', async () => {
    const dir = stateDir()
    const blocker = join(dir, 'blocker')
    writeFileSync(blocker, 'not a directory')
    const res = await waitCi({ dir: blocker, now: '2027-01-01T00:00:00.000Z' })
    expect(res.code).toBe(0)
    expect(parseReceiptBlock(res.text)?.later).toBe('2027-01-01T00:02:00.000Z')
  })

  it('未配置状态目录时落系统临时目录（可由状态文件读出）', async () => {
    const out: string[] = []
    const io: WaitCiIo = {
      env: {
        WORKBENCH_CONNECTOR_URL: 'http://127.0.0.1:9001',
        WORKBENCH_CONNECTOR_TOKEN: 'wbc_secret',
        WORKBENCH_CONNECTOR_TASK_ID: `tmp-${process.pid}`,
        WORKBENCH_CONNECTOR_STAGE_ID: 'ci',
      },
      fetch: (async () =>
        new Response(JSON.stringify({ ok: true, value: result() }), {
          status: 200,
        })) as unknown as typeof fetch,
      now: () => new Date('2027-01-01T00:00:00.000Z'),
      stdout: (line) => out.push(line),
      stderr: () => undefined,
    }
    expect(await runWaitCi({ selector: {}, maxWaitMinutes: 60 }, io)).toBe(0)
    const file = join(tmpdir(), 'workbench-ci-wait', `ci-wait-tmp-${process.pid}-ci.json`)
    cleanups.push(() => rmSync(file, { force: true }))
    expect(JSON.parse(readFileSync(file, 'utf8'))).toMatchObject({ headSha: HEAD })
    // 清理临时目录下本次测试产生的状态
    expect(parseReceiptBlock(out.join('\n'))?.later).toBe('2027-01-01T00:02:00.000Z')
  })
})

describe('等CI 检查命令 · CLI 分派', () => {
  it('帮助列出 wait-ci 与默认参数；非法参数与非法 --max-wait-minutes 退出 2', async () => {
    const { runCodeHostCli } = await import('@workbench/host-code-host/cli')
    const helpOut: string[] = []
    const helpErr: string[] = []
    expect(
      await runCodeHostCli(['--help'], {
        env: {},
        stdout: (line) => helpOut.push(line),
        stderr: (line) => helpErr.push(line),
      }),
    ).toBe(0)
    expect(helpOut.join('\n')).toContain('wait-ci')
    expect(helpOut.join('\n')).toContain('60 分钟')

    const err: string[] = []
    const env = {
      WORKBENCH_CONNECTOR_URL: 'http://127.0.0.1:9001',
      WORKBENCH_CONNECTOR_TOKEN: 'wbc_secret',
    }
    const io = {
      env,
      stdout: () => undefined,
      stderr: (line: string) => err.push(line),
    }
    expect(await runCodeHostCli(['wait-ci', '--bogus', 'x'], io)).toBe(2)
    expect(err.at(-1)).toContain('不认识的参数')
    expect(await runCodeHostCli(['wait-ci', '--pr'], io)).toBe(2)
    expect(err.at(-1)).toContain('缺少取值')
    expect(await runCodeHostCli(['wait-ci', '--pr', '0'], io)).toBe(2)
    expect(err.at(-1)).toContain('正整数')
    expect(await runCodeHostCli(['wait-ci', '--max-wait-minutes', '0'], io)).toBe(2)
    expect(err.at(-1)).toContain('正整数')
    // 不带 --max-wait-minutes 走默认上限；不注入 fetch 时走全局 fetch
    const stub = vi.fn(
      async () => new Response(JSON.stringify({ ok: true, value: result() }), { status: 200 }),
    )
    vi.stubGlobal('fetch', stub)
    try {
      const okOut: string[] = []
      expect(
        await runCodeHostCli(['wait-ci'], {
          env: { ...env, WORKBENCH_CONNECTOR_STATE_DIR: stateDir() },
          stdout: (line) => okOut.push(line),
          stderr: (line) => err.push(line),
        }),
      ).toBe(0)
      expect(okOut.join('\n')).toContain('"later"')
    } finally {
      vi.unstubAllGlobals()
    }
    // env 键完全缺失（undefined）时按空串处理并报缺少连接器环境
    expect(
      await runCodeHostCli(['wait-ci'], {
        env: {},
        stdout: () => undefined,
        stderr: (line: string) => err.push(line),
      }),
    ).toBe(2)
    expect(err.at(-1)).toContain('缺少连接器环境')
    // 注入 fetch 走成功路径
    expect(
      await runCodeHostCli(['wait-ci', '--max-wait-minutes', '10'], {
        ...io,
        fetch: (async () =>
          new Response(JSON.stringify({ ok: true, value: result() }), {
            status: 200,
          })) as unknown as typeof fetch,
      }),
    ).toBe(0)
    // 注入 io.now 固定时钟
    const fixed = await runWaitCi(
      { selector: {}, maxWaitMinutes: 60 },
      {
        env: {
          WORKBENCH_CONNECTOR_URL: 'http://127.0.0.1:9001',
          WORKBENCH_CONNECTOR_TOKEN: 'wbc_secret',
          WORKBENCH_CONNECTOR_STATE_DIR: stateDir(),
        },
        fetch: (async () =>
          new Response(JSON.stringify({ ok: true, value: result() }), {
            status: 200,
          })) as unknown as typeof fetch,
        now: () => new Date('2027-01-01T00:00:00.000Z'),
        stdout: () => undefined,
        stderr: () => undefined,
      },
    )
    expect(fixed).toBe(0)
  })
})

describe('等CI 检查命令 · 输出脱敏', () => {
  it('直接调用 runWaitCi 时 stdout 与 stderr 也脱敏令牌与平台凭据', async () => {
    const out: string[] = []
    const err: string[] = []
    const env = {
      WORKBENCH_CONNECTOR_URL: 'http://127.0.0.1:9001',
      WORKBENCH_CONNECTOR_TOKEN: 'wbc_ci_secret',
      WORKBENCH_CONNECTOR_STATE_DIR: stateDir(),
      GITHUB_TOKEN: 'gh_ci_secret',
    }
    const io: WaitCiIo = {
      env,
      fetch: (async () =>
        new Response(
          JSON.stringify({
            ok: false,
            error: { code: 'platform_error', message: 'upstream wbc_ci_secret gh_ci_secret' },
          }),
          { status: 502 },
        )) as unknown as typeof fetch,
      now: () => new Date('2027-01-01T00:00:00.000Z'),
      stdout: (line) => out.push(line),
      stderr: (line) => err.push(line),
    }
    expect(await runWaitCi({ selector: {}, maxWaitMinutes: 60 }, io)).toBe(0)
    expect(out.join('\n')).toContain('upstream *** ***')
    expect(out.join('\n')).not.toContain('wbc_ci_secret')
    expect(out.join('\n')).not.toContain('gh_ci_secret')

    const missing: WaitCiIo = {
      env: { GITLAB_TOKEN: 'gl_ci_secret', GH_TOKEN: 'gh_ci_secret' },
      stdout: (line) => out.push(line),
      stderr: (line) => err.push(line),
    }
    expect(await runWaitCi({ selector: {}, maxWaitMinutes: 60 }, missing)).toBe(2)
    expect(err.at(-1)).toContain('缺少连接器环境')
  })
})
