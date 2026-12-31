// @vitest-environment node
/** GitLab 适配器：假 GitLab HTTP 平台 + 临时裸仓库 + 真实宿主与 CLI 子进程，覆盖四类操作与错误归一。 */
import { execFileSync, spawn, spawnSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { createServer, type IncomingHttpHeaders, type ServerResponse } from 'node:http'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest'
import { createAuthenticator } from '@workbench/api-http/auth'
import { createEventStream } from '@workbench/api-http/event-stream'
import { startWebServer } from '@workbench/api-http/http'
import {
  ConnectorError,
  connectorHttpStatus,
  createCodeHostService,
  createGitLabConnector,
  gitlabMatches,
  normalizePipelineStatus,
  resolveGitLabToken,
  type ConnectorCallContext,
  type ConnectorContext,
} from '@workbench/host-code-host'
import { CONNECTOR_PATHS } from '@workbench/protocol/connector'

interface Recorded {
  method: string
  url: string
  headers: IncomingHttpHeaders
  body: unknown
}

interface Repo {
  dir: string
  bare: string
}

const cleanups: Array<() => void> = []

afterEach(() => {
  while (cleanups.length > 0) cleanups.pop()?.()
})

function cleanEnv(base: NodeJS.ProcessEnv = process.env): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = { ...base }
  for (const key of Object.keys(env)) {
    if (key.startsWith('GIT_') || key.startsWith('WORKBENCH_')) delete env[key]
  }
  return env
}

function git(cwd: string, args: string[]): { code: number; stdout: string; stderr: string } {
  const result = spawnSync('git', args, {
    cwd,
    env: cleanEnv(),
    encoding: 'utf8',
    windowsHide: true,
  })
  return { code: result.status ?? 1, stdout: result.stdout ?? '', stderr: result.stderr ?? '' }
}

function gitOk(cwd: string, args: string[]): string {
  const result = git(cwd, args)
  if (result.code !== 0) throw new Error(`git ${args.join(' ')} 失败：${result.stderr}`)
  return result.stdout.trim()
}

function hasRef(bare: string, ref: string): boolean {
  return git(bare, ['--git-dir', bare, 'show-ref', '--verify', '--quiet', ref]).code === 0
}

function makeRepo(): Repo {
  const root = mkdtempSync(join(tmpdir(), 'code-host-gitlab-'))
  cleanups.push(() =>
    rmSync(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }),
  )
  const bare = join(root, 'origin.git')
  execFileSync('git', ['init', '--bare', bare], {
    env: cleanEnv(),
    stdio: 'pipe',
    windowsHide: true,
  })
  const dir = join(root, 'repo')
  mkdirSync(dir)
  gitOk(dir, ['init', '-b', 'main'])
  gitOk(dir, ['config', 'user.email', 'test@example.com'])
  gitOk(dir, ['config', 'user.name', 'Test'])
  gitOk(dir, ['config', 'commit.gpgsign', 'false'])
  writeFileSync(join(dir, 'base.txt'), 'base\n')
  gitOk(dir, ['add', '.'])
  gitOk(dir, ['commit', '-m', 'chore: init'])
  gitOk(dir, ['remote', 'add', 'origin', 'git@gitlab.com:acme/demo.git'])
  gitOk(dir, ['remote', 'set-url', '--push', 'origin', bare])
  gitOk(dir, ['checkout', '-b', 'feat/x'])
  writeFileSync(join(dir, 'feature.txt'), 'x\n')
  gitOk(dir, ['add', '.'])
  gitOk(dir, ['commit', '-m', 'feat: add x'])
  return { dir, bare }
}

function json(res: ServerResponse, status: number, body: unknown): void {
  res.writeHead(status, { 'content-type': 'application/json' })
  res.end(JSON.stringify(body))
}

async function fakeGitLab(
  handler: (req: Recorded, res: ServerResponse) => void,
): Promise<{ url: string; requests: Recorded[] }> {
  const requests: Recorded[] = []
  const server = createServer((req, res) => {
    const chunks: Buffer[] = []
    req.on('data', (chunk: Buffer) => chunks.push(chunk))
    req.on('end', () => {
      const raw = Buffer.concat(chunks).toString('utf8')
      const recorded: Recorded = {
        method: req.method ?? '',
        url: req.url ?? '',
        headers: req.headers,
        body: raw === '' ? null : (JSON.parse(raw) as unknown),
      }
      requests.push(recorded)
      handler(recorded, res)
    })
  })
  await new Promise<void>((done) => server.listen(0, '127.0.0.1', done))
  cleanups.push(() => {
    server.close()
  })
  const address = server.address()
  if (address === null || typeof address === 'string') throw new Error('fake GitLab 没有拿到端口')
  return { url: `http://127.0.0.1:${address.port}`, requests }
}

const PROJECT = '/api/v4/projects/acme%2Fdemo'
const MR_PATH = `${PROJECT}/merge_requests/7`

function glEnv(apiUrl: string, token?: string): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = { ...cleanEnv(), GITLAB_API_URL: `${apiUrl}/api/v4` }
  delete env.GITLAB_TOKEN
  if (token !== undefined) env.GITLAB_TOKEN = token
  return env
}

const baseCtx: ConnectorContext = {
  runId: 'run-1',
  taskId: 'task-1',
  stageId: 'stage-1',
  leaseId: 'run-1:1',
  cwd: '',
  mainBranch: 'main',
}

function callCtx(cwd: string, mainBranch = 'main'): ConnectorCallContext {
  return {
    ...baseCtx,
    cwd,
    mainBranch,
    remote: { host: 'gitlab.com', projectPath: 'acme/demo' },
  }
}

/** 默认假平台：一个打开的 MR（!7），可按需覆盖各接口响应。 */
function defaultHandler(
  overrides: Partial<
    Record<'lookup' | 'create' | 'update' | 'merge' | 'delete', () => [number, unknown]>
  >,
): (req: Recorded, res: ServerResponse) => void {
  return (req, res) => {
    const reply = (key: keyof typeof overrides, fallback: [number, unknown]): void => {
      const [status, body] = overrides[key]?.() ?? fallback
      json(res, status, body)
    }
    const method = req.method
    const url = req.url ?? ''
    if (method === 'GET' && url.startsWith(`${PROJECT}/merge_requests?`)) {
      reply('lookup', [
        200,
        [
          {
            iid: 7,
            web_url: 'https://gitlab.com/acme/demo/-/merge_requests/7',
            sha: 'headsha1',
            source_branch: 'feat/x',
            target_branch: 'main',
            detailed_merge_status: 'mergeable',
            has_conflicts: false,
          },
        ],
      ])
    } else if (method === 'POST' && url === `${PROJECT}/merge_requests`) {
      reply('create', [201, { iid: 7, web_url: 'https://gitlab.com/acme/demo/-/merge_requests/7' }])
    } else if (method === 'PUT' && url === MR_PATH) {
      reply('update', [200, { iid: 7, web_url: 'https://gitlab.com/acme/demo/-/merge_requests/7' }])
    } else if (method === 'PUT' && url === `${MR_PATH}/merge`) {
      reply('merge', [
        200,
        {
          iid: 7,
          state: 'merged',
          web_url: 'https://gitlab.com/acme/demo/-/merge_requests/7',
          source_branch: 'feat/x',
          target_branch: 'main',
          merge_commit_sha: 'abc123',
        },
      ])
    } else if (method === 'DELETE' && url.startsWith(`${PROJECT}/repository/branches/`)) {
      reply('delete', [204, null])
    } else {
      json(res, 404, { message: `unexpected ${method} ${url}` })
    }
  }
}

describe('GitLab 适配器 · 提交变更', () => {
  it('新分支：推送并创建 MR（GET 查 opened 为空 → POST 创建）', async () => {
    const api = await fakeGitLab(defaultHandler({ lookup: () => [200, []] }))
    const repo = makeRepo()
    const connector = createGitLabConnector({ env: glEnv(api.url, 'glpat-token') })

    const result = await connector.submitChange(
      { title: 'feat: add x', body: '说明' },
      callCtx(repo.dir),
    )

    expect(hasRef(repo.bare, 'refs/heads/feat/x')).toBe(true)
    expect(result).toEqual({
      action: 'created',
      platform: 'gitlab',
      number: 7,
      url: 'https://gitlab.com/acme/demo/-/merge_requests/7',
      head: 'feat/x',
      target: 'main',
    })
    expect(api.requests.map((item) => `${item.method} ${item.url}`)).toEqual([
      `GET ${PROJECT}/merge_requests?state=opened&source_branch=feat%2Fx&target_branch=main&per_page=1`,
      `POST ${PROJECT}/merge_requests`,
    ])
    expect(api.requests[0].headers['private-token']).toBe('glpat-token')
    expect(api.requests[1].body).toEqual({
      source_branch: 'feat/x',
      target_branch: 'main',
      title: 'feat: add x',
      description: '说明',
    })
  }, 60_000)

  it('同源同目标重跑：复用已打开 MR 并更新标题/正文，不重复建单', async () => {
    const api = await fakeGitLab(defaultHandler({}))
    const repo = makeRepo()
    const connector = createGitLabConnector({ env: glEnv(api.url, 'glpat-token') })

    const result = await connector.submitChange(
      { title: 'feat: add x（更新）', body: '新说明', target: 'release/v1' },
      callCtx(repo.dir),
    )

    expect(result).toMatchObject({
      action: 'updated',
      platform: 'gitlab',
      number: 7,
      head: 'feat/x',
      target: 'release/v1',
    })
    expect(api.requests.map((item) => `${item.method} ${item.url}`)).toEqual([
      `GET ${PROJECT}/merge_requests?state=opened&source_branch=feat%2Fx&target_branch=release%2Fv1&per_page=1`,
      `PUT ${MR_PATH}`,
    ])
    expect(api.requests[1].body).toEqual({ title: 'feat: add x（更新）', description: '新说明' })
  }, 60_000)

  it('凭据缺失：在推送前失败并说明缺什么，不推送不建单', async () => {
    const api = await fakeGitLab((_req, res) => json(res, 500, { message: 'should not be called' }))
    const repo = makeRepo()
    const connector = createGitLabConnector({ env: glEnv(api.url) })

    const failure = await connector
      .submitChange({ title: 'feat: add x', body: '' }, callCtx(repo.dir))
      .catch((error: unknown) => error)

    expect(failure).toBeInstanceOf(ConnectorError)
    expect((failure as ConnectorError).code).toBe('missing_credentials')
    expect((failure as ConnectorError).message).toContain('GITLAB_TOKEN')
    expect((failure as ConnectorError).message).toContain('git')
    expect(hasRef(repo.bare, 'refs/heads/feat/x')).toBe(false)
    expect(api.requests).toHaveLength(0)
  }, 60_000)

  it('推送失败与平台响应缺字段都归一为稳定错误码且脱敏', async () => {
    const repo = makeRepo()
    gitOk(repo.dir, ['remote', 'set-url', '--push', 'origin', join(repo.bare, 'missing.git')])
    const pushFail = createGitLabConnector({ env: glEnv('http://127.0.0.1:1', 'glpat-secret') })
    await expect(
      pushFail.submitChange({ title: 't', body: '' }, callCtx(repo.dir)),
    ).rejects.toMatchObject({ code: 'push_failed' })

    const repo2 = makeRepo()
    const api = await fakeGitLab(defaultHandler({ lookup: () => [200, []] }))
    const badCreate = createGitLabConnector({
      env: glEnv(api.url, 'glpat-secret'),
      fetch: (async (_url: string, init?: { method?: string }) =>
        init?.method === 'GET'
          ? new Response('[]', { status: 200 })
          : new Response('{"iid":1}', { status: 201 })) as unknown as typeof fetch,
    })
    const failure = await badCreate
      .submitChange({ title: 't', body: '' }, callCtx(repo2.dir))
      .catch((error: unknown) => error)
    expect(failure).toMatchObject({ code: 'platform_error' })
    expect((failure as ConnectorError).message).toContain('缺少 MR 编号或链接')
  }, 60_000)
})

describe('GitLab 适配器 · 查询 CI 状态', () => {
  function mrWithPipeline(head_pipeline: unknown, extra: Record<string, unknown> = {}): unknown {
    return [
      {
        iid: 7,
        web_url: 'https://gitlab.com/acme/demo/-/merge_requests/7',
        sha: 'headsha1',
        head_pipeline,
        ...extra,
      },
    ]
  }

  it('按 head_pipeline 结论归一：成功/跳过通过，失败/取消/超时失败，运行中/排队/准备中/等待资源等待', async () => {
    const cases: Array<[string, string]> = [
      ['success', 'passed'],
      ['skipped', 'passed'],
      ['failed', 'failed'],
      ['canceled', 'failed'],
      ['timed_out', 'timed_out'],
      ['running', 'waiting'],
      ['pending', 'waiting'],
      ['preparing', 'waiting'],
      ['waiting_for_resource', 'waiting'],
    ]
    for (const [status, expected] of cases) {
      const api = await fakeGitLab(
        defaultHandler({
          lookup: () => [
            200,
            mrWithPipeline({ id: 9, status, sha: 'pipe-sha', web_url: 'https://gitlab.com/p/9' }),
          ],
        }),
      )
      const connector = createGitLabConnector({ env: glEnv(api.url, 'glpat-token') })
      const result = await connector.ciStatus(callCtx(makeRepo().dir))
      expect(result).toMatchObject({
        platform: 'gitlab',
        state: expected,
        status,
        headSha: 'pipe-sha',
        url: 'https://gitlab.com/acme/demo/-/merge_requests/7',
      })
      if (expected === 'passed' || expected === 'waiting') {
        expect(result.failedChecks).toEqual([])
      } else {
        expect(result.failedChecks).toEqual([{ name: '流水线 #9', url: 'https://gitlab.com/p/9' }])
      }
    }
  }, 60_000)

  it('人工、阻塞及其他状态按失败处理并在结果里写出状态名，附失败检查链接', async () => {
    for (const status of ['manual', 'blocked', 'scheduled']) {
      const api = await fakeGitLab(
        defaultHandler({
          lookup: () => [
            200,
            mrWithPipeline({
              id: 11,
              name: 'verify',
              status,
              sha: 'pipe-sha',
              web_url: 'https://gitlab.com/p/11',
            }),
          ],
        }),
      )
      const connector = createGitLabConnector({ env: glEnv(api.url, 'glpat-token') })
      const result = await connector.ciStatus(callCtx(makeRepo().dir))
      expect(result.state).toBe('failed')
      expect(result.status).toBe(status)
      expect(result.reason).toContain(status)
      expect(result.failedChecks).toEqual([{ name: 'verify', url: 'https://gitlab.com/p/11' }])
    }
  }, 60_000)

  it('无 head_pipeline 归一为 no_ci（与 waiting 可区分）；head 提交号回落 MR sha；失败检查缺链接回落 MR 链接', async () => {
    const noCi = await fakeGitLab(defaultHandler({ lookup: () => [200, mrWithPipeline(null)] }))
    const connector = createGitLabConnector({ env: glEnv(noCi.url, 'glpat-token') })
    const noCiResult = await connector.ciStatus(callCtx(makeRepo().dir))
    expect(noCiResult).toMatchObject({
      state: 'no_ci',
      headSha: 'headsha1',
      status: 'none',
      failedChecks: [],
    })
    expect(noCiResult.state).not.toBe('waiting')

    const fallback = await fakeGitLab(
      defaultHandler({
        lookup: () => [200, mrWithPipeline({ status: 'failed' })],
      }),
    )
    const connector2 = createGitLabConnector({ env: glEnv(fallback.url, 'glpat-token') })
    const fallbackResult = await connector2.ciStatus(callCtx(makeRepo().dir))
    expect(fallbackResult).toMatchObject({ state: 'failed', headSha: 'headsha1' })
    expect(fallbackResult.failedChecks).toEqual([
      { name: '流水线', url: 'https://gitlab.com/acme/demo/-/merge_requests/7' },
    ])

    const pipelineSha = await fakeGitLab(
      defaultHandler({
        lookup: () => [
          200,
          mrWithPipeline({ id: 3, status: 'running', sha: 'p-sha' }, { sha: '' }),
        ],
      }),
    )
    const connector3 = createGitLabConnector({ env: glEnv(pipelineSha.url, 'glpat-token') })
    expect((await connector3.ciStatus(callCtx(makeRepo().dir))).headSha).toBe('p-sha')
  }, 60_000)

  it('找不到打开的 MR、缺状态、缺 head 提交号、响应非法分别归一为稳定错误码', async () => {
    const missing = await fakeGitLab(defaultHandler({ lookup: () => [200, []] }))
    const c1 = createGitLabConnector({ env: glEnv(missing.url, 'glpat-token') })
    await expect(c1.ciStatus(callCtx(makeRepo().dir))).rejects.toMatchObject({ code: 'not_found' })
    await expect(c1.ciStatus(callCtx(makeRepo().dir, ''))).rejects.toMatchObject({
      code: 'not_found',
      message: expect.stringContaining('任意目标分支'),
    })

    const noStatus = await fakeGitLab(
      defaultHandler({ lookup: () => [200, mrWithPipeline({ sha: 's' })] }),
    )
    const c2 = createGitLabConnector({ env: glEnv(noStatus.url, 'glpat-token') })
    await expect(c2.ciStatus(callCtx(makeRepo().dir))).rejects.toMatchObject({
      code: 'platform_error',
      message: expect.stringContaining('缺少流水线状态'),
    })

    const noSha = await fakeGitLab(
      defaultHandler({
        lookup: () => [200, mrWithPipeline({ status: 'success' }, { sha: '' })],
      }),
    )
    const c3 = createGitLabConnector({ env: glEnv(noSha.url, 'glpat-token') })
    await expect(c3.ciStatus(callCtx(makeRepo().dir))).rejects.toMatchObject({
      code: 'platform_error',
      message: expect.stringContaining('缺少 head 提交号'),
    })

    const badItem = await fakeGitLab(
      defaultHandler({ lookup: () => [200, [{ iid: 7, web_url: 123 }]] }),
    )
    const cBad = createGitLabConnector({ env: glEnv(badItem.url, 'glpat-token') })
    await expect(cBad.ciStatus(callCtx(makeRepo().dir))).rejects.toMatchObject({
      code: 'platform_error',
      message: expect.stringContaining('缺少 MR 编号或链接'),
    })

    const nonObject = await fakeGitLab(defaultHandler({ lookup: () => [200, [null]] }))
    const cNon = createGitLabConnector({ env: glEnv(nonObject.url, 'glpat-token') })
    await expect(cNon.ciStatus(callCtx(makeRepo().dir))).rejects.toMatchObject({
      code: 'platform_error',
      message: expect.stringContaining('缺少 MR 编号或链接'),
    })

    const notList = await fakeGitLab(defaultHandler({ lookup: () => [200, { iid: 7 }] }))
    const c4 = createGitLabConnector({ env: glEnv(notList.url, 'glpat-token') })
    await expect(c4.ciStatus(callCtx(makeRepo().dir))).rejects.toMatchObject({
      code: 'platform_error',
      message: expect.stringContaining('不是 MR 列表'),
    })
  }, 60_000)
})

describe('GitLab 适配器 · 查询合并状态与合并', () => {
  it('可合并：detailed_merge_status 为 mergeable 且无冲突时 mergeable=true', async () => {
    const api = await fakeGitLab(
      defaultHandler({
        lookup: () => [
          200,
          [
            {
              iid: 7,
              web_url: 'https://gitlab.com/acme/demo/-/merge_requests/7',
              detailed_merge_status: 'mergeable',
              has_conflicts: false,
            },
          ],
        ],
      }),
    )
    const connector = createGitLabConnector({ env: glEnv(api.url, 'glpat-token') })
    expect(await connector.mergeStatus(callCtx(makeRepo().dir))).toEqual({
      platform: 'gitlab',
      mergeable: true,
      status: 'mergeable',
      reasons: [],
    })
  }, 60_000)

  it('不可合并：has_conflicts 与 detailed_merge_status / merge_status 归一为可读中文原因', async () => {
    const cases: Array<[Record<string, unknown>, string, string[]]> = [
      [
        { detailed_merge_status: 'conflict', has_conflicts: true },
        'conflict',
        ['存在合并冲突（has_conflicts）', '存在合并冲突（conflict）'],
      ],
      [
        { detailed_merge_status: 'not_approved', has_conflicts: false },
        'not_approved',
        ['缺少必要的审批（not_approved）'],
      ],
      [
        { detailed_merge_status: 'ci_still_running' },
        'ci_still_running',
        ['流水线仍在运行（ci_still_running）'],
      ],
      [
        { merge_status: 'cannot_be_merged' },
        'cannot_be_merged',
        ['当前不可合并（cannot_be_merged）'],
      ],
      [{ detailed_merge_status: 'mystery' }, 'mystery', ['当前不可合并（mystery）']],
      [{ merge_status: 'can_be_merged' }, 'can_be_merged', []],
      [{}, 'unknown', ['当前不可合并（unknown）']],
    ]
    for (const [fields, status, reasons] of cases) {
      const api = await fakeGitLab(
        defaultHandler({
          lookup: () => [
            200,
            [
              {
                iid: 7,
                web_url: 'https://gitlab.com/acme/demo/-/merge_requests/7',
                ...fields,
              },
            ],
          ],
        }),
      )
      const connector = createGitLabConnector({ env: glEnv(api.url, 'glpat-token') })
      expect(await connector.mergeStatus(callCtx(makeRepo().dir))).toEqual({
        platform: 'gitlab',
        mergeable: reasons.length === 0,
        status,
        reasons,
      })
    }
  }, 60_000)

  it('合并：平台默认 merge commit、不 squash；合并后删源分支', async () => {
    const api = await fakeGitLab(defaultHandler({}))
    const connector = createGitLabConnector({ env: glEnv(api.url, 'glpat-token') })
    const result = await connector.merge(callCtx(makeRepo().dir))

    expect(result).toEqual({
      platform: 'gitlab',
      merged: true,
      number: 7,
      url: 'https://gitlab.com/acme/demo/-/merge_requests/7',
      head: 'feat/x',
      target: 'main',
      sha: 'abc123',
      sourceBranchDeleted: true,
      warnings: [],
    })
    expect(api.requests.map((item) => `${item.method} ${item.url}`)).toEqual([
      `GET ${PROJECT}/merge_requests?state=opened&source_branch=feat%2Fx&target_branch=main&per_page=1`,
      `PUT ${MR_PATH}/merge`,
      `DELETE ${PROJECT}/repository/branches/feat%2Fx`,
    ])
    expect(api.requests[1].body).toEqual({ squash: false, should_remove_source_branch: false })
  }, 60_000)

  it('受保护源分支（main/master/develop/release/*）合并不删；合并响应缺字段时回落查找结果', async () => {
    for (const branch of ['develop', 'release/v1']) {
      const repo = makeRepo()
      gitOk(repo.dir, ['checkout', '-b', branch])
      const api = await fakeGitLab((req, res) => {
        const url = req.url ?? ''
        if (req.method === 'GET') {
          json(res, 200, [
            {
              iid: 7,
              web_url: 'https://gitlab.com/acme/demo/-/merge_requests/7',
              source_branch: branch,
              target_branch: 'main',
            },
          ])
        } else if (req.method === 'PUT' && url === `${MR_PATH}/merge`) {
          json(res, 200, { state: 'merged' })
        } else {
          json(res, 500, { message: `should not delete ${url}` })
        }
      })
      const connector = createGitLabConnector({ env: glEnv(api.url, 'glpat-token') })
      const result = await connector.merge(callCtx(repo.dir))
      expect(result).toEqual({
        platform: 'gitlab',
        merged: true,
        number: 7,
        url: 'https://gitlab.com/acme/demo/-/merge_requests/7',
        head: branch,
        target: 'main',
        sourceBranchDeleted: false,
        warnings: [],
      })
      expect(api.requests).toHaveLength(2)
    }
  }, 60_000)

  it('删源分支失败只记警告，不改变已合并结论', async () => {
    const api = await fakeGitLab(
      defaultHandler({ delete: () => [403, { message: 'protected branch glpat-token' }] }),
    )
    const connector = createGitLabConnector({ env: glEnv(api.url, 'glpat-token') })
    const result = await connector.merge(callCtx(makeRepo().dir))
    expect(result.merged).toBe(true)
    expect(result.sourceBranchDeleted).toBe(false)
    expect(result.warnings).toHaveLength(1)
    expect(result.warnings[0]).toContain('删除源分支 feat/x 失败（HTTP 403）')
    expect(result.warnings[0]).not.toContain('glpat-token')
    expect(result.warnings[0]).toContain('不影响已合并结论')
  }, 60_000)

  it('合并接口报错归一成稳定错误码（409/405/422 → merge_rejected），状态未变已合并报 platform_error', async () => {
    const cases: Array<[number, string, string]> = [
      [405, 'merge_rejected', 'platform_error'],
      [409, 'merge_rejected', 'platform_error'],
      [422, 'merge_rejected', 'platform_error'],
      [406, 'merge_rejected', 'platform_error'],
    ]
    for (const [status, expectedCode] of cases) {
      const api = await fakeGitLab(
        defaultHandler({
          merge: () => [status, { message: 'not mergeable glpat-token' }],
        }),
      )
      const connector = createGitLabConnector({ env: glEnv(api.url, 'glpat-token') })
      const failure = await connector
        .merge(callCtx(makeRepo().dir))
        .catch((error: unknown) => error)
      expect(failure).toBeInstanceOf(ConnectorError)
      expect((failure as ConnectorError).code).toBe(expectedCode)
      expect((failure as ConnectorError).message).toContain(`合并 MR 失败（HTTP ${status}）`)
      expect((failure as ConnectorError).message).not.toContain('glpat-token')
    }

    const unmerged = await fakeGitLab(defaultHandler({ merge: () => [200, { state: 'opened' }] }))
    const c2 = createGitLabConnector({ env: glEnv(unmerged.url, 'glpat-token') })
    await expect(c2.merge(callCtx(makeRepo().dir))).rejects.toMatchObject({
      code: 'platform_error',
      message: expect.stringContaining('state=opened'),
    })
    const noState = await fakeGitLab(defaultHandler({ merge: () => [200, {}] }))
    const c3 = createGitLabConnector({ env: glEnv(noState.url, 'glpat-token') })
    await expect(c3.merge(callCtx(makeRepo().dir))).rejects.toMatchObject({
      code: 'platform_error',
      message: expect.stringContaining('state=缺失'),
    })
    const emptyBody = await fakeGitLab(defaultHandler({ merge: () => [200, null] }))
    const c4 = createGitLabConnector({ env: glEnv(emptyBody.url, 'glpat-token') })
    await expect(c4.merge(callCtx(makeRepo().dir))).rejects.toMatchObject({
      code: 'platform_error',
      message: expect.stringContaining('响应格式异常'),
    })
  }, 60_000)

  it('合并响应缺 iid/source/target 时回落查找结果与上下文主分支', async () => {
    const repo = makeRepo()
    gitOk(repo.dir, ['checkout', '-b', 'feat/y'])
    const api = await fakeGitLab((req, res) => {
      const url = req.url ?? ''
      if (req.method === 'GET') {
        json(res, 200, [{ iid: 7, web_url: 'https://gitlab.com/acme/demo/-/merge_requests/7' }])
      } else if (req.method === 'PUT' && url === `${MR_PATH}/merge`) {
        json(res, 200, { state: 'merged', web_url: '' })
      } else {
        json(res, 204, null)
      }
    })
    const connector = createGitLabConnector({ env: glEnv(api.url, 'glpat-token') })
    const result = await connector.merge(callCtx(repo.dir, 'develop'))
    expect(result).toMatchObject({
      number: 7,
      url: 'https://gitlab.com/acme/demo/-/merge_requests/7',
      head: 'develop',
      target: 'develop',
    })
    expect('sha' in result).toBe(false)
  }, 60_000)
})

describe('GitLab 适配器 · 错误归一', () => {
  it('401/403 → platform_auth_failed，404 → not_found，429 → platform_rate_limited，5xx → platform_unavailable，网络异常 → platform_unavailable', async () => {
    const cases: Array<[number, string]> = [
      [401, 'platform_auth_failed'],
      [403, 'platform_auth_failed'],
      [404, 'not_found'],
      [429, 'platform_rate_limited'],
      [500, 'platform_unavailable'],
      [503, 'platform_unavailable'],
      [418, 'platform_error'],
    ]
    for (const [status, expected] of cases) {
      const api = await fakeGitLab(
        defaultHandler({ lookup: () => [status, { message: 'nope glpat-token' }] }),
      )
      const connector = createGitLabConnector({ env: glEnv(api.url, 'glpat-token') })
      const failure = await connector
        .mergeStatus(callCtx(makeRepo().dir))
        .catch((error: unknown) => error)
      expect(failure).toBeInstanceOf(ConnectorError)
      expect((failure as ConnectorError).code).toBe(expected)
      expect((failure as ConnectorError).message).toContain(`HTTP ${status}`)
      expect((failure as ConnectorError).message).not.toContain('glpat-token')
    }

    const network = createGitLabConnector({
      env: glEnv('http://127.0.0.1:1', 'glpat-token'),
      fetch: (async () => {
        throw new Error('connect ECONNREFUSED glpat-token')
      }) as unknown as typeof fetch,
    })
    const failure = await network
      .mergeStatus(callCtx(makeRepo().dir))
      .catch((error: unknown) => error)
    expect(failure).toMatchObject({ code: 'platform_unavailable' })
    expect((failure as ConnectorError).message).toContain('查询已有 MR 失败')
    expect((failure as ConnectorError).message).not.toContain('glpat-token')
  }, 60_000)

  it('平台返回非 JSON 时归一为 platform_error；空响应体按 null 处理', async () => {
    const notJson = createGitLabConnector({
      env: glEnv('http://127.0.0.1:1', 'glpat-token'),
      fetch: (async () =>
        new Response('<html>bad</html>', { status: 200 })) as unknown as typeof fetch,
    })
    await expect(notJson.mergeStatus(callCtx(makeRepo().dir))).rejects.toMatchObject({
      code: 'platform_error',
      message: expect.stringContaining('非 JSON 响应'),
    })

    const empty = createGitLabConnector({
      env: glEnv('http://127.0.0.1:1', 'glpat-token'),
      fetch: (async () => new Response('', { status: 200 })) as unknown as typeof fetch,
    })
    await expect(empty.mergeStatus(callCtx(makeRepo().dir))).rejects.toMatchObject({
      code: 'platform_error',
      message: expect.stringContaining('不是 MR 列表'),
    })
  }, 60_000)
})

describe('GitLab 适配器 · 平台选择、路由与辅助函数', () => {
  it('远端主机按 gitlab.com 与自建实例（CI_SERVER_URL / GITLAB_API_URL）匹配 GitLab；其他主机回 unsupported_platform', async () => {
    expect(gitlabMatches({}, 'gitlab.com')).toBe(true)
    expect(gitlabMatches({}, 'git.example.com')).toBe(false)
    expect(gitlabMatches({ CI_SERVER_URL: 'https://Git.Example.com/' }, 'git.example.com')).toBe(
      true,
    )
    expect(
      gitlabMatches({ GITLAB_API_URL: 'http://127.0.0.1:9000/api/v4' }, '127.0.0.1:9000'),
    ).toBe(true)
    expect(gitlabMatches({ CI_SERVER_URL: 'not a url' }, 'git.example.com')).toBe(false)

    const service = createCodeHostService({ env: cleanEnv() })
    const repo = makeRepo()
    gitOk(repo.dir, ['remote', 'set-url', 'origin', 'git@bitbucket.org:acme/demo.git'])
    const token = service.tokens.issue({ ...baseCtx, cwd: repo.dir })
    await expect(service.ciStatus(token)).rejects.toMatchObject({ code: 'unsupported_platform' })
    await expect(service.mergeStatus(token)).rejects.toMatchObject({ code: 'unsupported_platform' })
    await expect(service.merge(token)).rejects.toMatchObject({ code: 'unsupported_platform' })
  }, 60_000)

  it('服务按远端主机把四类操作分派给 GitLab 适配器；handle 走同一分派并回 200 信封', async () => {
    const api = await fakeGitLab(defaultHandler({}))
    const service = createCodeHostService({ env: glEnv(api.url, 'glpat-token') })
    const repo = makeRepo()
    const token = service.tokens.issue({ ...baseCtx, cwd: repo.dir })

    expect(await service.ciStatus(token)).toMatchObject({ platform: 'gitlab', state: 'no_ci' })
    expect(await service.mergeStatus(token)).toMatchObject({ platform: 'gitlab', mergeable: true })
    const merged = await service.merge(token)
    expect(merged).toMatchObject({ platform: 'gitlab', merged: true, number: 7 })

    for (const pathname of [
      CONNECTOR_PATHS.ciStatus,
      CONNECTOR_PATHS.mergeStatus,
      CONNECTOR_PATHS.merge,
    ]) {
      const response = await service.handle({ pathname, token, body: {} })
      expect(response.status).toBe(200)
      expect(response.body).toMatchObject({ ok: true })
    }
    const submitted = await service.handle({
      pathname: CONNECTOR_PATHS.submitChange,
      token,
      body: { title: 'feat: x', head: 'feat/x' },
    })
    expect(submitted.status).toBe(200)
    expect(submitted.body).toMatchObject({
      ok: true,
      value: { action: 'updated', platform: 'gitlab', number: 7 },
    })
  }, 60_000)

  it('normalizePipelineStatus / resolveGitLabToken / 新错误码 HTTP 状态', () => {
    expect(normalizePipelineStatus('success')).toBe('passed')
    expect(normalizePipelineStatus('manual')).toBe('failed')
    expect(resolveGitLabToken({ GITLAB_TOKEN: '  ' })).toBeNull()
    expect(resolveGitLabToken({ GITLAB_TOKEN: ' t ' })).toEqual({
      token: 't',
      source: 'GITLAB_TOKEN',
    })
    expect(connectorHttpStatus('platform_auth_failed')).toBe(502)
    expect(connectorHttpStatus('platform_rate_limited')).toBe(429)
    expect(connectorHttpStatus('platform_unavailable')).toBe(503)
    expect(connectorHttpStatus('merge_rejected')).toBe(409)
  })
})

const bundleDir = mkdtempSync(join(tmpdir(), 'wb-code-host-gl-cli-'))
const CLI = join(bundleDir, 'workbench-code-host.cjs')

beforeAll(async () => {
  const { buildCodeHostCliBundle } = (await import('../../scripts/build/code-host-cli.mjs')) as {
    buildCodeHostCliBundle: (outDir: string) => Promise<void>
  }
  await buildCodeHostCliBundle(bundleDir)
}, 60_000)

afterAll(() => {
  rmSync(bundleDir, { recursive: true, force: true })
})

function runCli(
  args: string[],
  env: Record<string, string | undefined>,
  cwd: string,
): Promise<{ code: number; stdout: string; stderr: string }> {
  return new Promise((done) => {
    const merged = cleanEnv()
    for (const [key, value] of Object.entries(env)) {
      if (value === undefined) delete merged[key]
      else merged[key] = value
    }
    const child = spawn(process.execPath, [CLI, ...args], { cwd, env: merged, windowsHide: true })
    let stdout = ''
    let stderr = ''
    child.stdout.on('data', (chunk: Buffer) => (stdout += chunk.toString('utf8')))
    child.stderr.on('data', (chunk: Buffer) => (stderr += chunk.toString('utf8')))
    child.on('close', (code) => done({ code: code ?? 1, stdout, stderr }))
  })
}

describe('GitLab 适配器 · CLI 子进程端到端', () => {
  it('submit / ci-status / merge-status / merge 经连接器路由完成四类操作，输出与错误不含令牌和平台凭据', async () => {
    const platformSecret = 'glpat-platform-secret'
    let pipelineStatus = 'running'
    let created = false
    const api = await fakeGitLab((req, res) => {
      const url = req.url ?? ''
      if (req.method === 'GET' && !created) {
        json(res, 200, [])
      } else if (req.method === 'POST' && url === `${PROJECT}/merge_requests`) {
        created = true
        json(res, 201, { iid: 7, web_url: 'https://gitlab.com/acme/demo/-/merge_requests/7' })
      } else if (req.method === 'GET') {
        json(res, 200, [
          {
            iid: 7,
            web_url: 'https://gitlab.com/acme/demo/-/merge_requests/7',
            sha: 'headsha1',
            source_branch: 'feat/x',
            target_branch: 'main',
            detailed_merge_status: 'mergeable',
            has_conflicts: false,
            head_pipeline: {
              id: 5,
              status: pipelineStatus,
              sha: 'headsha1',
              web_url: 'https://gitlab.com/acme/demo/-/pipelines/5',
            },
          },
        ])
      } else if (req.method === 'PUT' && url === `${MR_PATH}/merge`) {
        json(res, 200, {
          iid: 7,
          state: 'merged',
          web_url: 'https://gitlab.com/acme/demo/-/merge_requests/7',
          source_branch: 'feat/x',
          target_branch: 'main',
        })
      } else if (req.method === 'DELETE') {
        json(res, 204, null)
      } else {
        json(res, 500, { message: 'should not be called' })
      }
    })
    const service = createCodeHostService({
      env: { ...glEnv(api.url, platformSecret), GITLAB_TOKEN: platformSecret },
    })
    const events = createEventStream()
    cleanups.push(() => {
      events.close()
    })
    const web = await startWebServer(
      {
        auth: createAuthenticator('m'.repeat(32)),
        router: { dispatch: async () => ({ facts: [], value: null }), query: async () => [] },
        notify: () => undefined,
        events,
        listDirs: () => ({ path: '/', parent: null, roots: ['/'], entries: [] }),
        info: () => ({
          name: 'workbench',
          version: '2.0.0',
          kernelVersion: 'M47.0.0',
          dataDir: '/data',
          defaultWorkdir: '/work',
          startedAt: 't',
          clients: 0,
          pid: 1,
        }),
        webDir: null,
        connector: service,
      },
      { host: '127.0.0.1', port: 0 },
    )
    cleanups.push(() => web.close())
    const hostUrl = `http://127.0.0.1:${web.port}`
    const repo = makeRepo()
    const token = service.tokens.issue({ ...baseCtx, cwd: repo.dir })
    const env = {
      WORKBENCH_CONNECTOR_URL: hostUrl,
      WORKBENCH_CONNECTOR_TOKEN: token,
    }

    const submit = await runCli(
      ['submit', '--title', 'feat: add x', '--body', '说明'],
      env,
      repo.dir,
    )
    expect(submit.code, submit.stderr).toBe(0)
    expect(JSON.parse(submit.stdout)).toMatchObject({
      action: 'created',
      platform: 'gitlab',
      number: 7,
      url: 'https://gitlab.com/acme/demo/-/merge_requests/7',
    })

    const waiting = await runCli(['ci-status'], env, repo.dir)
    expect(waiting.code, waiting.stderr).toBe(0)
    expect(JSON.parse(waiting.stdout)).toMatchObject({
      state: 'waiting',
      status: 'running',
      headSha: 'headsha1',
    })

    pipelineStatus = 'failed'
    const failed = await runCli(['ci-status'], env, repo.dir)
    expect(failed.code).toBe(0)
    expect(JSON.parse(failed.stdout)).toMatchObject({
      state: 'failed',
      failedChecks: [{ name: '流水线 #5', url: 'https://gitlab.com/acme/demo/-/pipelines/5' }],
    })

    const status = await runCli(['merge-status'], env, repo.dir)
    expect(status.code, status.stderr).toBe(0)
    expect(JSON.parse(status.stdout)).toEqual({
      platform: 'gitlab',
      mergeable: true,
      status: 'mergeable',
      reasons: [],
    })

    const merged = await runCli(['merge'], env, repo.dir)
    expect(merged.code, merged.stderr).toBe(0)
    expect(JSON.parse(merged.stdout)).toMatchObject({
      platform: 'gitlab',
      merged: true,
      number: 7,
      sourceBranchDeleted: true,
      warnings: [],
    })

    const all = [submit, waiting, failed, status, merged]
      .map((item) => `${item.stdout}\n${item.stderr}`)
      .join('\n')
    expect(all).not.toContain(token)
    expect(all).not.toContain(platformSecret)

    // 无参数子命令多给参数：退出 2
    const extra = await runCli(['ci-status', '--bogus'], env, repo.dir)
    expect(extra.code).toBe(2)
    expect(extra.stderr).toContain('不接受参数')
  }, 60_000)

  it('CLI 失败时退出 1 并脱敏：平台凭据不出现在 stderr', async () => {
    const platformSecret = 'glpat-platform-secret'
    const service = createCodeHostService({
      env: glEnv('http://127.0.0.1:1', platformSecret),
      fetch: (async () =>
        new Response('denied glpat-platform-secret', { status: 401 })) as unknown as typeof fetch,
    })
    const repo = makeRepo()
    const token = service.tokens.issue({ ...baseCtx, cwd: repo.dir })
    const events = createEventStream()
    cleanups.push(() => {
      events.close()
    })
    const web = await startWebServer(
      {
        auth: createAuthenticator('m'.repeat(32)),
        router: { dispatch: async () => ({ facts: [], value: null }), query: async () => [] },
        notify: () => undefined,
        events,
        listDirs: () => ({ path: '/', parent: null, roots: ['/'], entries: [] }),
        info: () => ({
          name: 'workbench',
          version: '2.0.0',
          kernelVersion: 'M47.0.0',
          dataDir: '/data',
          defaultWorkdir: '/work',
          startedAt: 't',
          clients: 0,
          pid: 1,
        }),
        webDir: null,
        connector: service,
      },
      { host: '127.0.0.1', port: 0 },
    )
    cleanups.push(() => web.close())
    const result = await runCli(
      ['merge'],
      {
        WORKBENCH_CONNECTOR_URL: `http://127.0.0.1:${web.port}`,
        WORKBENCH_CONNECTOR_TOKEN: token,
        GITLAB_TOKEN: platformSecret,
      },
      repo.dir,
    )
    expect(result.code).toBe(1)
    expect(result.stdout).toBe('')
    expect(result.stderr).toContain('platform_auth_failed')
    expect(result.stderr).not.toContain(platformSecret)
    expect(result.stderr).not.toContain(token)
  }, 60_000)
})
