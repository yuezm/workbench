// @vitest-environment node
/** 连接器 CLI 与宿主令牌源的单元测试：参数解析、脱敏、错误映射；端到端见 code-host.test.ts 与 code-host-auth.test.ts。 */
import { describe, expect, it, vi } from 'vitest'
import { runCodeHostCli } from '@workbench/host-code-host/cli'
import { createTokenRegistry } from '@workbench/host-code-host/token'
import { redactSecrets } from '@workbench/host-code-host/redact'
import { redactingIo } from '@workbench/host-code-host/redact'
import { parseRemote } from '@workbench/host-code-host/parse-remote'
import { resolveGitHubToken } from '@workbench/host-code-host/github'
import {
  connectorHttpStatus,
  ConnectorError,
  isTransientConnectorError,
} from '@workbench/host-code-host/error'
import { cleanGitEnv, runGit } from '@workbench/host-code-host/git'
import { createConnectorEnvSource } from '@workbench/bundle-base/connector-wiring'
import type { RunRow } from '@workbench/protocol/entities'

type FetchLike = typeof globalThis.fetch

function capture(
  env: NodeJS.ProcessEnv,
  fetchImpl?: FetchLike,
): {
  io: Parameters<typeof runCodeHostCli>[1]
  out: string[]
  err: string[]
} {
  const out: string[] = []
  const err: string[] = []
  return {
    out,
    err,
    io: {
      env,
      ...(fetchImpl === undefined ? {} : { fetch: fetchImpl }),
      stdout: (line) => out.push(line),
      stderr: (line) => err.push(line),
    },
  }
}

const BASE_ENV = {
  WORKBENCH_CONNECTOR_URL: 'http://127.0.0.1:9001/',
  WORKBENCH_CONNECTOR_TOKEN: 'wbc_secret',
}

describe('连接器 CLI · 参数与帮助', () => {
  it('无参数或 --help / -h 打印帮助并退出 0', async () => {
    for (const argv of [[], ['--help'], ['-h']]) {
      const { io, out, err } = capture({})
      expect(await runCodeHostCli(argv, io)).toBe(0)
      expect(out.join('\n')).toContain('submit --title')
      expect(out.join('\n')).toContain('WORKBENCH_CONNECTOR_URL')
      expect(out.join('\n')).toContain('do-merge [--pr')
      expect(err).toEqual([])
    }
  })

  it('未知子命令与非法参数：退出 2 并给出可读原因', async () => {
    const cases: Array<[string[], string]> = [
      [['deploy'], '不认识的子命令：deploy'],
      [['submit', '--bogus', 'x'], '不认识的参数：--bogus'],
      [['submit', '--title'], '参数 --title 缺少取值'],
      [['submit', '--title', '--body', 'x'], '参数 --title 缺少取值'],
      [['submit', '--body', 'x'], '缺少 --title'],
      [['submit', '--title', '   '], '缺少 --title'],
      [['ci-status', '--pr', '0'], '参数 --pr 必须是正整数'],
      [['merge-status', '--pr', 'x1'], '参数 --pr 必须是正整数'],
      [['merge', '--bogus', 'x'], '不认识的参数：--bogus'],
      [['ci-status', '--head-sha', 'abc'], '不认识的参数：--head-sha'],
      [['merge', '--head-sha'], '参数 --head-sha 缺少取值'],
      [['do-merge', '--bogus', 'x'], '不认识的参数：--bogus'],
      [['do-merge', '--pr', '0'], '参数 --pr 必须是正整数'],
      [['do-merge', '--pr'], '参数 --pr 缺少取值'],
      [['do-merge', '--head-sha', 'abc'], '不认识的参数：--head-sha'],
    ]
    for (const [argv, expected] of cases) {
      const { io, err } = capture(BASE_ENV)
      expect(await runCodeHostCli(argv, io)).toBe(2)
      expect(err.join('\n')).toContain(expected)
    }
    const unknown = capture(BASE_ENV)
    expect(await runCodeHostCli(['deploy'], unknown.io)).toBe(2)
    expect(unknown.err.join('\n')).toContain('wait-ci / do-merge')
  })

  it('缺宿主注入的环境：退出 2 并说明缺哪个键', async () => {
    for (const env of [
      {},
      { WORKBENCH_CONNECTOR_URL: 'http://x' },
      { WORKBENCH_CONNECTOR_TOKEN: 't' },
    ]) {
      const { io, err } = capture(env)
      expect(await runCodeHostCli(['submit', '--title', 't'], io)).toBe(2)
      expect(err.join('\n')).toContain('WORKBENCH_CONNECTOR_URL')
      expect(err.join('\n')).toContain('WORKBENCH_CONNECTOR_TOKEN')
    }
  })
})

describe('连接器 CLI · 调用与输出', () => {
  it('成功：POST 到连接器路由，带 Bearer 令牌与全部可选字段，stdout 输出 JSON', async () => {
    const fetchMock = vi.fn(
      async () => new Response(JSON.stringify({ ok: true, value: { n: 1 } }), { status: 200 }),
    )
    const { io, out, err } = capture(BASE_ENV, fetchMock as unknown as typeof fetch)
    const code = await runCodeHostCli(
      ['submit', '--title', ' feat: x ', '--body', '正文', '--target', 'main', '--head', 'feat/x'],
      io,
    )
    expect(code).toBe(0)
    expect(out).toEqual(['{"n":1}'])
    expect(err).toEqual([])
    expect(fetchMock).toHaveBeenCalledWith('http://127.0.0.1:9001/api/connector/submit-change', {
      method: 'POST',
      headers: { authorization: 'Bearer wbc_secret', 'content-type': 'application/json' },
      body: JSON.stringify({ title: 'feat: x', body: '正文', target: 'main', head: 'feat/x' }),
    })
  })

  it('省略可选参数时不发送对应字段', async () => {
    const fetchMock = vi.fn(
      async () => new Response(JSON.stringify({ ok: true, value: null }), { status: 200 }),
    )
    const { io } = capture(BASE_ENV, fetchMock as unknown as typeof fetch)
    expect(await runCodeHostCli(['submit', '--title', 't'], io)).toBe(0)
    const init = (fetchMock.mock.calls[0] as unknown[])[1] as { body: string }
    expect(JSON.parse(init.body)).toEqual({ title: 't', body: '' })
  })

  it('ci-status / merge-status / merge：POST 到各自连接器路由，参数映射为 JSON 字段', async () => {
    const cases: Array<[string[], string, Record<string, unknown>]> = [
      [['ci-status'], '/api/connector/ci-status', {}],
      [
        ['ci-status', '--pr', '12', '--head', 'feat/x', '--target', 'main'],
        '/api/connector/ci-status',
        { number: 12, head: 'feat/x', target: 'main' },
      ],
      [['merge-status', '--head', 'feat/x'], '/api/connector/merge-status', { head: 'feat/x' }],
      [
        ['merge', '--pr', '12', '--head-sha', 'abc123'],
        '/api/connector/merge',
        { number: 12, headSha: 'abc123' },
      ],
    ]
    for (const [argv, path, payload] of cases) {
      const fetchMock = vi.fn(
        async () => new Response(JSON.stringify({ ok: true, value: { ok: 1 } }), { status: 200 }),
      )
      const { io, out, err } = capture(BASE_ENV, fetchMock as unknown as typeof fetch)
      expect(await runCodeHostCli(argv, io)).toBe(0)
      expect(out).toEqual(['{"ok":1}'])
      expect(err).toEqual([])
      expect(fetchMock).toHaveBeenCalledWith(`http://127.0.0.1:9001${path}`, {
        method: 'POST',
        headers: { authorization: 'Bearer wbc_secret', 'content-type': 'application/json' },
        body: JSON.stringify(payload),
      })
    }
    const { io, out } = capture({})
    expect(await runCodeHostCli(['--help'], io)).toBe(0)
    for (const line of ['ci-status [--pr', 'merge-status [--pr', 'merge [--pr']) {
      expect(out.join('\n')).toContain(line)
    }
  })

  it('do-merge：POST 到 merge-guard 路由，选择参数映射为 JSON 字段；成功摘要原样写出', async () => {
    const fetchMock = vi.fn(
      async () =>
        new Response(
          JSON.stringify({
            ok: true,
            value: {
              decision: 'merged',
              platform: 'github',
              pr: { number: 12, url: 'https://github.com/acme/demo/pull/12' },
              prUrl: 'https://github.com/acme/demo/pull/12',
              code: null,
              reasons: [],
              detail: null,
              merge: {
                platform: 'github',
                merged: true,
                pr: { number: 12, url: 'https://github.com/acme/demo/pull/12' },
                mergeCommitSha: 'abc',
                sourceBranchDeleted: true,
                warnings: [],
              },
            },
          }),
          { status: 200 },
        ),
    )
    const { io, out, err } = capture(BASE_ENV, fetchMock as unknown as typeof fetch)
    expect(await runCodeHostCli(['do-merge', '--pr', '12', '--head', 'feat/x'], io)).toBe(0)
    expect(err).toEqual([])
    expect(out.join('\n')).toContain('已合并：github PR/MR #12')
    expect(fetchMock).toHaveBeenCalledWith('http://127.0.0.1:9001/api/connector/merge-guard', {
      method: 'POST',
      headers: { authorization: 'Bearer wbc_secret', 'content-type': 'application/json' },
      body: JSON.stringify({ number: 12, head: 'feat/x' }),
    })
  })

  it('连接失败、非 JSON 响应、错误信封、无信封错误：退出 1 且错误脱敏', async () => {
    const env = { ...BASE_ENV, GH_TOKEN: 'ghp_platform' }
    const cases: Array<[typeof fetch, string]> = [
      [
        vi.fn(async () => {
          throw new Error('connect ECONNREFUSED wbc_secret ghp_platform')
        }) as unknown as typeof fetch,
        '无法连接连接器服务：connect ECONNREFUSED *** ***',
      ],
      [
        vi.fn(async () => new Response('<html>', { status: 502 })) as unknown as typeof fetch,
        '连接器返回了非 JSON 响应（HTTP 502）',
      ],
      [
        vi.fn(
          async () =>
            new Response(
              JSON.stringify({
                ok: false,
                error: { code: 'unauthorized', message: '令牌 wbc_secret 无效' },
              }),
              { status: 401 },
            ),
        ) as unknown as typeof fetch,
        '连接器调用失败（unauthorized）：令牌 *** 无效',
      ],
      [
        vi.fn(
          async () => new Response(JSON.stringify({ ok: false }), { status: 500 }),
        ) as unknown as typeof fetch,
        '连接器调用失败（HTTP 500）：{"ok":false}',
      ],
      [
        vi.fn(async () => {
          const raw: unknown = '炸了'
          throw raw
        }) as unknown as typeof fetch,
        '无法连接连接器服务：炸了',
      ],
    ]
    for (const [fetchImpl, expected] of cases) {
      const { io, out, err } = capture(env, fetchImpl)
      expect(await runCodeHostCli(['submit', '--title', 't'], io)).toBe(1)
      expect(out).toEqual([])
      expect(err.join('\n')).toBe(expected)
    }
  })
})

describe('连接器小模块', () => {
  it('redactingIo：stdout 与 stderr 都按环境中的令牌与平台凭据脱敏，空值不参与', () => {
    const out: string[] = []
    const err: string[] = []
    const io = redactingIo(
      {
        WORKBENCH_CONNECTOR_TOKEN: 'wbc_t',
        GH_TOKEN: 'gh_t',
        GITHUB_TOKEN: 'gh2_t',
        GITLAB_TOKEN: 'gl_t',
        OTHER_TOKEN: 'keep',
      },
      { stdout: (line) => out.push(line), stderr: (line) => err.push(line) },
    )
    io.stdout('out wbc_t gh_t gh2_t gl_t keep')
    io.stderr('err wbc_t gh_t gh2_t gl_t keep')
    expect(out).toEqual(['out *** *** *** *** keep'])
    expect(err).toEqual(['err *** *** *** *** keep'])
  })

  it('redactSecrets：逐个替换已知密文，空串不参与', () => {
    expect(redactSecrets('a secret b secret2', ['secret', '', 'secret2'])).toBe('a *** b ***')
    expect(redactSecrets('plain', [])).toBe('plain')
  })

  it('parseRemote：https / ssh / scp 写法归一，非法返回 null', () => {
    expect(parseRemote('https://github.com/acme/demo.git')).toEqual({
      host: 'github.com',
      projectPath: 'acme/demo',
    })
    expect(parseRemote('git@GitHub.com:acme/demo.git')).toEqual({
      host: 'github.com',
      projectPath: 'acme/demo',
    })
    expect(parseRemote('ssh://git@github.com/acme/demo/')).toEqual({
      host: 'github.com',
      projectPath: 'acme/demo',
    })
    expect(parseRemote('not a remote')).toBeNull()
    expect(parseRemote('https:///acme/demo')).toBeNull()
  })

  it('resolveGitHubToken：GH_TOKEN 优先于 GITHUB_TOKEN，空白跳过，都缺走 gh', () => {
    expect(resolveGitHubToken({ GH_TOKEN: ' a ', GITHUB_TOKEN: 'b' })).toEqual({
      token: 'a',
      source: 'GH_TOKEN',
    })
    expect(resolveGitHubToken({ GH_TOKEN: '  ', GITHUB_TOKEN: 'b' })).toEqual({
      token: 'b',
      source: 'GITHUB_TOKEN',
    })
    // 空 PATH 传给 resolveGitHubToken（ghAuthToken 用传入的 env 起子进程），不改进程环境。
    expect(resolveGitHubToken({ PATH: '' })).toBeNull()
  })

  it('令牌注册表：签发/校验/按运行撤销/全部撤销；非前缀令牌与未知运行安全忽略', () => {
    const tokens = createTokenRegistry()
    const ctx = {
      runId: 'r1',
      taskId: null,
      stageId: null,
      leaseId: 'r1:1',
      cwd: '/w',
      mainBranch: '',
    }
    const issued = tokens.issue(ctx)
    expect(issued.startsWith('wbc_')).toBe(true)
    expect(tokens.verify(issued)).toEqual(ctx)
    expect(tokens.verify('not-a-connector-token')).toBeNull()
    tokens.revokeRun('unknown-run')
    tokens.revokeAll()
    expect(tokens.verify(issued)).toBeNull()
  })

  it('错误码状态映射与 ConnectorError 名称', () => {
    expect(connectorHttpStatus('unauthorized')).toBe(401)
    expect(connectorHttpStatus('missing_credentials')).toBe(412)
    expect(connectorHttpStatus('internal')).toBe(500)
    expect(new ConnectorError('not_found', 'x').name).toBe('ConnectorError')
    expect(connectorHttpStatus('rate_limited')).toBe(503)
    expect(connectorHttpStatus('platform_unavailable')).toBe(504)
    expect(connectorHttpStatus('auth_failed')).toBe(502)
    expect(connectorHttpStatus('merge_failed')).toBe(502)
    // 临时错误（可继续等待）与确定性错误的区分
    expect(isTransientConnectorError('rate_limited')).toBe(true)
    expect(isTransientConnectorError('platform_unavailable')).toBe(true)
    expect(isTransientConnectorError('auth_failed')).toBe(false)
    expect(isTransientConnectorError('not_found')).toBe(false)
    expect(isTransientConnectorError('merge_failed')).toBe(false)
  })

  it('cleanGitEnv / runGit：剔除 GIT_* 与 WORKBENCH_*；失败与非 git 目录归一为 code 1', () => {
    const cleaned = cleanGitEnv({ GIT_DIR: '/x', workbench_token: 't', KEEP: '1' })
    expect(cleaned).toEqual({ KEEP: '1' })
    expect(runGit(process.cwd(), ['rev-parse', '--is-inside-work-tree']).code).toBe(0)
    const failed = runGit(process.cwd(), ['rev-parse', '--verify', 'refs/heads/no-such-branch-xyz'])
    expect(failed.code).toBe(1)
    expect(failed.stderr).not.toBe('')
    const missing = runGit(process.cwd(), ['not-a-git-subcommand'])
    expect(missing.code).toBe(1)
  })
})

describe('createConnectorEnvSource', () => {
  const run = {
    id: 'run-1',
    taskId: 'task-1',
    stageId: 'stage-1',
    cwd: '/work',
  } as unknown as RunRow

  it('地址未回填时签发抛错；回填后签发绑定上下文（主分支 trim）并可撤销', () => {
    const tokens = createTokenRegistry()
    const source = createConnectorEnvSource({
      service: { tokens },
      mainBranchOf: (row) => (row === run ? ' main ' : null),
    })
    expect(() => source.connector.issue(run, 'run-1:1')).toThrow('连接器服务地址尚未就绪')
    source.setUrl('http://127.0.0.1:9001/')
    const issued = source.connector.issue(run, 'run-1:1')
    expect(issued.url).toBe('http://127.0.0.1:9001')
    expect(tokens.verify(issued.token)).toEqual({
      runId: 'run-1',
      taskId: 'task-1',
      stageId: 'stage-1',
      leaseId: 'run-1:1',
      cwd: '/work',
      mainBranch: 'main',
    })
    source.connector.revoke('run-1')
    expect(tokens.verify(issued.token)).toBeNull()
  })

  it('主分支为 null 时按空串签发', () => {
    const tokens = createTokenRegistry()
    const source = createConnectorEnvSource({ service: { tokens }, mainBranchOf: () => null })
    source.setUrl('http://127.0.0.1:9001')
    const issued = source.connector.issue(run, 'run-1:1')
    expect(tokens.verify(issued.token)?.mainBranch).toBe('')
  })

  it('配置 stateDir / cliPath 时随签发结果返回；空串不返回', () => {
    const tokens = createTokenRegistry()
    const withDir = createConnectorEnvSource({
      service: { tokens },
      mainBranchOf: () => null,
      stateDir: '/data/connector-state',
      cliPath: '/opt/workbench/workbench-code-host.cjs',
    })
    withDir.setUrl('http://127.0.0.1:9001')
    expect(withDir.connector.issue(run, 'run-1:1').stateDir).toBe('/data/connector-state')
    expect(withDir.connector.issue(run, 'run-1:1').cliPath).toBe(
      '/opt/workbench/workbench-code-host.cjs',
    )
    const emptyDir = createConnectorEnvSource({
      service: { tokens },
      mainBranchOf: () => null,
      stateDir: '',
      cliPath: '',
    })
    emptyDir.setUrl('http://127.0.0.1:9001')
    expect(emptyDir.connector.issue(run, 'run-1:1').stateDir).toBeUndefined()
    expect(emptyDir.connector.issue(run, 'run-1:1').cliPath).toBeUndefined()
  })
})

describe('连接器 CLI · 默认 fetch', () => {
  it('未注入 io.fetch 时用全局 fetch', async () => {
    const stub = vi.fn(
      async () => new Response(JSON.stringify({ ok: true, value: { ok: 1 } }), { status: 200 }),
    )
    vi.stubGlobal('fetch', stub)
    try {
      const { io, out } = capture(BASE_ENV)
      expect(await runCodeHostCli(['submit', '--title', 't'], io)).toBe(0)
      expect(out).toEqual(['{"ok":1}'])
      expect(stub).toHaveBeenCalledTimes(1)

      // do-merge 同样走全局 fetch：返回被拒绝的结果时输出合并失败卡
      const guardStub = vi.fn(
        async () =>
          new Response(
            JSON.stringify({
              ok: true,
              value: {
                decision: 'rejected',
                platform: null,
                pr: null,
                prUrl: null,
                code: 'no_confirm_card',
                reasons: ['没有找到确认卡'],
                detail: null,
                merge: null,
              },
            }),
            { status: 200 },
          ),
      )
      vi.stubGlobal('fetch', guardStub)
      const guard = capture(BASE_ENV)
      expect(await runCodeHostCli(['do-merge'], guard.io)).toBe(0)
      expect(guard.out.join('\n')).toContain('合并失败')
      expect(guardStub).toHaveBeenCalledTimes(1)
    } finally {
      vi.unstubAllGlobals()
    }
  })
})

describe('连接器 CLI · deliver 参数解析与分派', () => {
  it('非法参数与缺取值均退出 2 并输出中文错误（不发起请求）', async () => {
    const cases: Array<{ argv: string[]; message: string }> = [
      { argv: ['--unknown'], message: '不认识的参数' },
      { argv: ['--pr'], message: '缺少取值' },
      { argv: ['--title', '--body'], message: '缺少取值' },
      { argv: ['--pr', 'abc'], message: '正整数' },
      { argv: ['--max-wait-minutes', '0'], message: '正整数' },
      { argv: ['--max-wait-minutes', '99999'], message: '不能超过' },
      { argv: ['--title', '   '], message: '不能为空' },
    ]
    for (const c of cases) {
      const { io, err } = capture(BASE_ENV)
      const code = await runCodeHostCli(['deliver', ...c.argv], io)
      expect(code, c.argv.join(' ')).toBe(2)
      expect(err.join('\n')).toContain(c.message)
    }
  })

  it('合法参数（--auto-merge / --title / --body / --head / --target）透传到 deliver 执行', async () => {
    const calls: string[] = []
    const fakeFetch: FetchLike = (async (url: string) => {
      calls.push(url)
      const u = String(url)
      if (u.includes('ci-status')) {
        return new Response(
          JSON.stringify({
            ok: true,
            value: {
              platform: 'github',
              pr: {
                number: 12,
                url: 'http://pr/12',
                headSha: 'abcdef123456',
                head: 'feat/x',
                target: 'main',
              },
              status: 'passed',
              scope: 'all',
              noChecks: false,
              headSha: 'abcdef123456',
              checks: [],
            },
          }),
        )
      }
      if (u.includes('merge-status')) {
        return new Response(
          JSON.stringify({
            ok: true,
            value: {
              platform: 'github',
              pr: {
                number: 12,
                url: 'http://pr/12',
                headSha: 'abcdef123456',
                head: 'feat/x',
                target: 'main',
              },
              mergeable: false,
              reasons: ['不可合并'],
              mergeableState: 'dirty',
            },
          }),
        )
      }
      return new Response('{"ok":false}', { status: 500 })
    }) as unknown as FetchLike
    const { io, out } = capture(BASE_ENV, fakeFetch)
    const code = await runCodeHostCli(
      [
        'deliver',
        '--pr',
        '12',
        '--head',
        'feat/x',
        '--target',
        'main',
        '--title',
        'feat: 标题',
        '--body',
        '正文',
        '--max-wait-minutes',
        '15',
        '--auto-merge',
      ],
      io,
    )
    expect(code).toBe(0)
    expect(out.join('\n')).toContain('不可合并')
    expect(calls.some((u) => u.includes('ci-status'))).toBe(true)
  })
})

it('deliver 无 --body 且注入 fetch 时走到 runDeliver 并透传自定义 fetch', async () => {
  const fakeFetch: FetchLike = (async () =>
    new Response(
      JSON.stringify({
        ok: true,
        value: {
          platform: 'github',
          pr: { number: 1, url: 'http://pr/1', headSha: 'abc1234567', head: 'a', target: 'main' },
          status: 'failed',
          scope: 'all',
          noChecks: false,
          headSha: 'abc1234567',
          checks: [{ name: 'x', url: null, state: 'failed', raw: 'failure' }],
        },
      }),
    )) as unknown as FetchLike
  const { io, out } = capture(BASE_ENV, fakeFetch)
  const code = await runCodeHostCli(['deliver', '--pr', '1', '--title', 't'], io)
  expect(code).toBe(0)
  expect(out.join('\n')).toContain('CI 失败')
})

it('deliver 仅给 --body 不给 --title 且不带 io.fetch 时正常透传参数', async () => {
  const original = globalThis.fetch
  const calls: string[] = []
  globalThis.fetch = (async (url: string) => {
    calls.push(String(url))
    return new Response(
      JSON.stringify({
        ok: true,
        value: {
          platform: 'github',
          pr: {
            number: 12,
            url: 'http://pr/12',
            headSha: 'abcdef123456',
            head: 'feat/x',
            target: 'main',
          },
          status: 'waiting',
          scope: 'all',
          noChecks: false,
          headSha: 'abcdef123456',
          checks: [{ name: 'build', url: null, state: 'waiting', raw: 'in_progress' }],
        },
      }),
    )
  }) as unknown as FetchLike
  try {
    const { io, out } = capture({ ...BASE_ENV, WORKBENCH_CONNECTOR_TOKEN: 'wbc_secret_abcdef' })
    // 删除 io.fetch，让 runDeliver 使用 io.fetch ?? globalThis.fetch 分支
    delete (io as { fetch?: FetchLike }).fetch
    const code = await runCodeHostCli(['deliver', '--pr', '12', '--body', '仅正文'], io)
    expect(code).toBe(0)
    expect(out.join('\n')).toContain('later')
  } finally {
    globalThis.fetch = original
  }
})
