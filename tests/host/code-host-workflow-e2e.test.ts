// @vitest-environment node
/**
 * 端到端：真实宿主装配 + 打包后的连接器 CLI 子进程 + 假 GitHub / 假 GitLab 平台 + 临时裸仓库，
 * 走通「代码交付」9 阶段工作流的「合代码」单脚本阶段：
 * - 「合代码」（脚本 deliver：submit 建单 → later/直接查 CI → merge-guard 发确认卡）→ 用户选确认合并（retry 原地重跑）
 *   → 同一「合代码」阶段再次执行 deliver 走合并护栏合入 → 已完成；
 * - CI 失败卡选「放弃」→ 任务落「已阻塞」，不排新 run、不结束任务。
 */
import { execFileSync } from 'node:child_process'
import { chmodSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { createServer, type IncomingHttpHeaders, type ServerResponse } from 'node:http'
import { tmpdir } from 'node:os'
import { delimiter, join } from 'node:path'
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest'
import { seedChannelIsolation } from '../support/channel-isolation'
import { cleanEnv, git, gitOk } from '../support/process'
import type { Workbench } from '@workbench/bundle-base'
import type {
  Agent,
  Card,
  Project,
  Runtime,
  Task,
  Workflow,
  WorkflowStage,
} from '@workbench/protocol/entities'
import type { Fact } from '@workbench/kernel/core/types'

const bundleDir = mkdtempSync(join(tmpdir(), 'wb-code-host-workflow-cli-'))
const helpersDir = mkdtempSync(join(tmpdir(), 'wb-code-host-workflow-helpers-'))
const CLI = join(bundleDir, 'workbench-code-host.cjs')

const PLATFORM_TOKEN = 'platform-secret-token'
const HEAD_SHA = '1'.repeat(40)
const MERGE_SHA = '2'.repeat(40)

const NOOP_HELPER = join(helpersDir, 'noop-helper.mjs')

beforeAll(async () => {
  const { buildCodeHostCliBundle } = (await import('../../scripts/build/code-host-cli.mjs')) as {
    buildCodeHostCliBundle: (outDir: string) => Promise<void>
  }
  await buildCodeHostCliBundle(bundleDir)
  writeFileSync(
    NOOP_HELPER,
    `process.stdin.resume()
process.stdin.on('data', () => {})
process.exit(0)
`,
  )
}, 60_000)

afterAll(() => {
  rmSync(bundleDir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 })
  rmSync(helpersDir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 })
})

interface Recorded {
  method: string
  url: string
  headers: IncomingHttpHeaders
  body: unknown
}

type CiMode = 'success' | 'failure'

const cleanups: Array<() => void> = []
afterEach(() => {
  while (cleanups.length > 0) cleanups.pop()?.()
})

function makeRepo(remote: string): { dir: string; bare: string } {
  const root = mkdtempSync(join(tmpdir(), 'code-host-workflow-e2e-'))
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
  gitOk(dir, ['remote', 'add', 'origin', remote])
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

function noContent(res: ServerResponse): void {
  res.writeHead(204)
  res.end()
}

function failingGhBin(): string {
  const bin = mkdtempSync(join(tmpdir(), 'fake-gh-'))
  cleanups.push(() => rmSync(bin, { recursive: true, force: true }))
  if (process.platform === 'win32') {
    writeFileSync(join(bin, 'gh.cmd'), '@echo off\r\necho not logged in 1>&2\r\nexit /b 1\r\n')
  } else {
    const gh = join(bin, 'gh')
    writeFileSync(gh, '#!/bin/sh\necho "not logged in" >&2\nexit 1\n')
    chmodSync(gh, 0o755)
  }
  return bin
}

/** 保留系统 PATH 并把假 gh 前置：宿主内 CLI 子进程仍要能找到 git，同时 gh auth token 必然失败。 */
function hostPath(bin: string): string {
  const base = process.env.PATH ?? process.env.Path ?? ''
  return base === '' ? bin : `${bin}${delimiter}${base}`
}

interface FakePlatform {
  url: string
  requests: Recorded[]
  setCiMode: (mode: CiMode) => void
}

const GITHUB_PR_URL = 'https://github.com/acme/demo/pull/12'

async function fakeGitHub(): Promise<FakePlatform> {
  const requests: Recorded[] = []
  let prCreated = false
  let ciMode: CiMode = 'success'
  const route = (method: string, url: string, res: ServerResponse): void => {
    if (method === 'GET' && url.startsWith('/repos/acme/demo/pulls?')) {
      json(res, 200, prCreated ? [{ number: 12 }] : [])
      return
    }
    if (method === 'POST' && url === '/repos/acme/demo/pulls') {
      prCreated = true
      json(res, 201, { number: 12, html_url: GITHUB_PR_URL })
      return
    }
    if (method === 'GET' && url === '/repos/acme/demo/pulls/12') {
      json(res, 200, {
        number: 12,
        html_url: GITHUB_PR_URL,
        head: { ref: 'feat/x', sha: HEAD_SHA },
        base: { ref: 'main' },
        mergeable: true,
        mergeable_state: 'clean',
      })
      return
    }
    if (
      method === 'GET' &&
      url === '/repos/acme/demo/branches/main/protection/required_status_checks'
    ) {
      json(res, 404, { message: 'Branch not protected' })
      return
    }
    if (
      method === 'GET' &&
      url === `/repos/acme/demo/commits/${HEAD_SHA}/check-runs?per_page=100`
    ) {
      json(res, 200, {
        check_runs:
          ciMode === 'failure'
            ? [
                {
                  name: 'lint',
                  status: 'completed',
                  conclusion: 'failure',
                  html_url: 'https://github.com/acme/demo/runs/2',
                },
              ]
            : [
                {
                  name: 'build',
                  status: 'completed',
                  conclusion: 'success',
                  html_url: 'https://github.com/acme/demo/runs/1',
                },
              ],
      })
      return
    }
    if (method === 'GET' && url === `/repos/acme/demo/commits/${HEAD_SHA}/status`) {
      json(res, 200, { statuses: [] })
      return
    }
    if (method === 'PUT' && url === '/repos/acme/demo/pulls/12/merge') {
      json(res, 200, { merged: true, sha: MERGE_SHA, message: 'merged' })
      return
    }
    if (method === 'DELETE' && url === '/repos/acme/demo/git/refs/heads/feat/x') {
      noContent(res)
      return
    }
    json(res, 500, { message: `unexpected ${method} ${url}` })
  }
  return startFakeServer(requests, route, (mode) => {
    ciMode = mode
  })
}

const GITLAB_PROJECT = '/api/v4/projects/acme%2Fdemo'
const GITLAB_MR_URL = 'https://gitlab.com/acme/demo/-/merge_requests/7'
const GITLAB_PIPELINE_URL = 'https://gitlab.com/acme/demo/-/pipelines/1'

async function fakeGitLab(): Promise<FakePlatform> {
  const requests: Recorded[] = []
  let mrCreated = false
  let ciMode: CiMode = 'success'
  const mr = (): Record<string, unknown> => ({
    iid: 7,
    web_url: GITLAB_MR_URL,
    sha: HEAD_SHA,
    source_branch: 'feat/x',
    target_branch: 'main',
    detailed_merge_status: 'mergeable',
    has_conflicts: false,
    head_pipeline: {
      id: 1,
      status: ciMode === 'failure' ? 'failed' : 'success',
      web_url: GITLAB_PIPELINE_URL,
      sha: HEAD_SHA,
    },
  })
  const route = (method: string, url: string, res: ServerResponse): void => {
    if (method === 'GET' && url.startsWith(`${GITLAB_PROJECT}/merge_requests?`)) {
      json(res, 200, mrCreated ? [mr()] : [])
      return
    }
    if (method === 'POST' && url === `${GITLAB_PROJECT}/merge_requests`) {
      mrCreated = true
      json(res, 201, mr())
      return
    }
    if (method === 'GET' && url === `${GITLAB_PROJECT}/merge_requests/7`) {
      json(res, 200, mr())
      return
    }
    if (method === 'PUT' && url === `${GITLAB_PROJECT}/merge_requests/7/merge`) {
      json(res, 200, {
        iid: 7,
        state: 'merged',
        web_url: GITLAB_MR_URL,
        source_branch: 'feat/x',
        target_branch: 'main',
        merge_commit_sha: MERGE_SHA,
      })
      return
    }
    if (method === 'DELETE' && url === `${GITLAB_PROJECT}/repository/branches/feat%2Fx`) {
      noContent(res)
      return
    }
    json(res, 404, { message: `unexpected ${method} ${url}` })
  }
  return startFakeServer(requests, route, (mode) => {
    ciMode = mode
  })
}

async function startFakeServer(
  requests: Recorded[],
  route: (method: string, url: string, res: ServerResponse) => void,
  onCiMode: (mode: CiMode) => void,
): Promise<FakePlatform> {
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
      route(recorded.method, recorded.url, res)
    })
  })
  await new Promise<void>((done) => server.listen(0, '127.0.0.1', done))
  cleanups.push(() => {
    server.close()
  })
  const address = server.address()
  if (address === null || typeof address === 'string') throw new Error('假平台没有拿到端口')
  return {
    url: `http://127.0.0.1:${address.port}`,
    requests,
    setCiMode: onCiMode,
  }
}

type Platform = 'github' | 'gitlab'

interface Host {
  wb: Workbench
  repo: { dir: string; bare: string }
  stop: () => Promise<void>
}

/** 起一套真实宿主装配（startWorkbenchServer + createWorkbench），连接器 CLI 指向本测试打包产物。 */
async function startHost(platform: Platform, apiUrl: string): Promise<Host> {
  const dataDir = mkdtempSync(join(tmpdir(), 'wb-code-host-workflow-e2e-'))
  cleanups.push(() =>
    rmSync(dataDir, { recursive: true, force: true, maxRetries: 20, retryDelay: 100 }),
  )
  const remote =
    platform === 'github' ? 'git@github.com:acme/demo.git' : 'git@gitlab.com:acme/demo.git'
  const repo = makeRepo(remote)
  seedChannelIsolation(join(dataDir, 'ai-workflow.db'))
  const { createWorkbench } = await import('@workbench/bundle-base')
  const { startWorkbenchServer } = await import('@workbench/server/lifecycle')
  const { loadServerConfig } = await import('@workbench/server/config')
  let assembled: Workbench | undefined
  const server = await startWorkbenchServer({
    config: loadServerConfig({
      env: { WORKBENCH_PORT: '0', WORKBENCH_DATA_DIR: dataDir, WORKBENCH_UI: 'off' },
    }),
    log: () => undefined,
    assemble: async (assembleOptions) => {
      const assembleEnv: NodeJS.ProcessEnv = {
        ...cleanEnv(),
        PATH: hostPath(failingGhBin()),
        WORKBENCH_RECEIPT_TOOL: '0',
        WORKBENCH_GLOBAL_MCP: '0',
      }
      for (const key of [
        'GH_TOKEN',
        'GITHUB_TOKEN',
        'GITLAB_TOKEN',
        'GITHUB_API_URL',
        'GITLAB_API_URL',
        'CI_SERVER_URL',
      ]) {
        delete assembleEnv[key]
      }
      if (platform === 'github') {
        assembleEnv.GITHUB_API_URL = apiUrl
        assembleEnv.GH_TOKEN = PLATFORM_TOKEN
      } else {
        assembleEnv.GITLAB_API_URL = `${apiUrl}/api/v4`
        assembleEnv.GITLAB_TOKEN = PLATFORM_TOKEN
      }
      assembled = await createWorkbench({
        ...assembleOptions,
        env: assembleEnv,
        connectorCliPath: CLI,
      })
      return assembled
    },
  })
  cleanups.push(() => {
    void server.stop()
  })
  if (assembled === undefined) throw new Error('宿主装配未返回 Workbench')
  return { wb: assembled, repo, stop: () => server.stop() }
}

function payloadOf<T>(facts: readonly Fact[], type: string, what: string): T {
  const fact = facts.find((item) => item.type === type)
  if (fact === undefined) throw new Error(`种子缺少事实：${what}（${type}）`)
  return fact.payload as T
}

interface Seeded {
  workflowId: string
  projectId: string
  stageOf: (name: string) => WorkflowStage
  names: string[]
}

/** 按「代码交付」结构建 9 阶段工作流：「合代码」为脚本阶段调用 deliver，出口 done → 已完成。 */
async function seedCodeDeliveryWorkflow(wb: Workbench, repoDir: string): Promise<Seeded> {
  const runtimeOf = async (name: string, argsTemplate: string): Promise<Runtime> => {
    const result = (await wb.router.dispatch({
      type: 'runtime.create',
      commandId: `seed-runtime-${name}`,
      input: {
        name,
        executorKey: 'command',
        command: process.execPath,
        argsTemplate,
        profile: '',
        enabled: true,
      },
    })) as { value: Runtime }
    return result.value
  }
  const scriptRuntime = await runtimeOf('脚本运行时', '')
  const noopRuntime = await runtimeOf('占位智能体运行时', JSON.stringify([NOOP_HELPER]))

  const agentOf = async (name: string, runtimeId: string): Promise<Agent> => {
    const result = (await wb.router.dispatch({
      type: 'agent.create',
      commandId: `seed-agent-${name}`,
      input: { name, runtimeId, permissionMode: 'workspace-write' },
    })) as { value: Agent }
    return result.value
  }
  const engineer = await agentOf('工程师', noopRuntime.id)
  const reviewer = await agentOf('评审者', noopRuntime.id)
  const qa = await agentOf('验收者', noopRuntime.id)

  const projectFacts = wb.store.dispatch({
    type: 'project.create',
    commandId: 'seed-project',
    input: { name: '端到端仓库', path: repoDir, mainBranch: 'main' },
  }).facts
  const project = payloadOf<{ project: Project }>(projectFacts, 'project.created', '工作区').project

  const order = [
    '待办',
    '写代码',
    '跑检查',
    '审代码',
    '跑验收',
    '合代码',
    '已阻塞',
    '已完成',
    '已取消',
  ]
  const indexOf = new Map(order.map((name, index) => [name, index]))
  const stages = [
    { name: '待办', entryMode: 'none', builtin: 'todo' },
    { name: '写代码', entryMode: 'agent', agentId: engineer.id },
    {
      name: '跑检查',
      entryMode: 'script',
      script: {
        runtimeId: scriptRuntime.id,
        steps: [{ label: '快速自测', args: ['run', 'check:all'] }],
        cwd: null,
        env: {},
        timeoutMs: 1_800_000,
        runAll: true,
      },
      judge: { maxFails: 3 },
      exits: [{ on: 'failed', do: 'goto', stageIndex: indexOf.get('写代码') }],
    },
    {
      name: '审代码',
      entryMode: 'agent',
      agentId: reviewer.id,
      judge: { maxFails: 3 },
      acceptance: ['改动与需求一致', '测试覆盖新增行为', '没有越界改动', '没有遗留调试代码'],
      exits: [{ on: 'failed', do: 'goto', stageIndex: indexOf.get('写代码') }],
    },
    {
      name: '跑验收',
      entryMode: 'agent',
      agentId: qa.id,
      judge: { maxFails: 3 },
      acceptance: ['按验收标准逐条核对通过'],
      exits: [{ on: 'failed', do: 'goto', stageIndex: indexOf.get('写代码') }],
    },
    {
      name: '合代码',
      entryMode: 'script',
      script: {
        runtimeId: scriptRuntime.id,
        steps: [{ label: '合代码', args: [CLI, 'deliver'] }],
        cwd: null,
        env: {},
        timeoutMs: 600_000,
        runAll: true,
      },
      exits: [{ on: 'done', do: 'goto', stageIndex: indexOf.get('已完成') }],
    },
    { name: '已阻塞', entryMode: 'none', builtin: 'blocked' },
    { name: '已完成', entryMode: 'none', builtin: 'done' },
    { name: '已取消', entryMode: 'none', builtin: 'cancelled' },
  ]
  const workflowFacts = wb.store.dispatch({
    type: 'workflow.create',
    commandId: 'seed-workflow',
    input: { name: '代码交付', description: '', defaultTier: 'quick', stages },
  }).facts
  const workflow = payloadOf<{ workflow: Workflow }>(
    workflowFacts,
    'workflow.created',
    '工作流',
  ).workflow
  const saved = wb.store.query('workflows.all').find((row) => row.id === workflow.id)
  if (saved === undefined) throw new Error('工作流创建后查不到')
  const sorted = [...saved.stages].sort((left, right) => left.position - right.position)
  const stageOf = (name: string): WorkflowStage => {
    const found = sorted.find((stage) => stage.name === name)
    if (found === undefined) throw new Error(`工作流缺少阶段：${name}`)
    return found
  }
  return {
    workflowId: workflow.id,
    projectId: project.id,
    stageOf,
    names: sorted.map((stage) => stage.name),
  }
}

function expectWorkflowShape(seeded: Seeded): void {
  expect(seeded.names).toEqual([
    '待办',
    '写代码',
    '跑检查',
    '审代码',
    '跑验收',
    '合代码',
    '已阻塞',
    '已完成',
    '已取消',
  ])
  expect(new Set(seeded.names).size).toBe(seeded.names.length)
  const { stageOf } = seeded
  expect(stageOf('合代码').entryMode).toBe('script')
  expect(stageOf('合代码').exits.done).toEqual({ do: 'goto', stageId: stageOf('已完成').id })
  expect(stageOf('合代码').exits.errored ?? null).toBeNull()
  expect(stageOf('合代码').script?.steps).toEqual([{ label: '合代码', args: [CLI, 'deliver'] }])
  expect(stageOf('合代码').script?.runAll).toBe(true)
  expect(stageOf('跑检查').exits.failed).toEqual({ do: 'goto', stageId: stageOf('写代码').id })
  expect(stageOf('审代码').exits.failed).toEqual({ do: 'goto', stageId: stageOf('写代码').id })
  expect(stageOf('跑验收').exits.failed).toEqual({ do: 'goto', stageId: stageOf('写代码').id })
}

async function waitFor<T>(
  label: string,
  probe: () => T | null | undefined | false,
  diag: () => string,
  timeoutMs = 60_000,
): Promise<T> {
  const deadline = Date.now() + timeoutMs
  while (Date.now() < deadline) {
    const value = probe()
    if (value) return value
    await new Promise((resolve) => setTimeout(resolve, 100))
  }
  throw new Error(`等待超时：${label}\n${diag()}`)
}

interface TaskDigest {
  task: Task | null
  runs: Array<{
    id: string
    stageId: string | null
    status: string
    output: string
    error: string | null
  }>
  cards: Card[]
  active: Array<{ id: string; status: string }>
}

function digestOf(wb: Workbench, taskId: string): TaskDigest {
  return {
    task: wb.store.query('task.byId', { taskId }),
    runs: wb.store.query('runs.byTask', { taskId }),
    cards: wb.store.query('cards.byTask', { taskId }),
    active: wb.store.query('runs.active-by-task', { taskId }),
  }
}

function diagOf(wb: Workbench, taskId: string): () => string {
  return () => {
    const digest = digestOf(wb, taskId)
    return JSON.stringify({
      stage: digest.task?.currentStageId ?? null,
      runs: digest.runs.map((run) => ({
        stage: run.stageId,
        status: run.status,
        output: run.output.slice(-400),
        error: run.error,
      })),
      cards: digest.cards.map((card) => ({
        title: card.title,
        key: card.key,
        status: card.status,
      })),
      active: digest.active,
    })
  }
}

async function createTask(
  wb: Workbench,
  workflowId: string,
  projectId: string,
  stageId: string,
  title: string,
): Promise<Task> {
  const result = (await wb.router.dispatch({
    type: 'task.create',
    commandId: `task-${title}`,
    input: { title, workflowId, projectId, stageId },
  })) as { value: Task }
  return result.value
}

function expectNoSecrets(digest: TaskDigest): void {
  const text = [
    ...digest.runs.map((run) => `${run.output}\n${run.error ?? ''}`),
    ...digest.cards.map((card) => `${card.title}\n${card.text}`),
  ].join('\n')
  expect(text).not.toContain(PLATFORM_TOKEN)
  expect(text).not.toContain('wbc_')
}

interface FlowPlatform {
  platform: Platform
  prUrl: string
  prNumber: number
  fake: FakePlatform
}

/** 一套平台上的主流程：「合代码」单阶段内提PR → 等CI → 确认合并 → 合并 → 已完成。 */
async function runCodeDeliveryFlow(spec: FlowPlatform): Promise<void> {
  const host = await startHost(spec.platform, spec.fake.url)
  try {
    const wb = host.wb
    const seeded = await seedCodeDeliveryWorkflow(wb, host.repo.dir)
    expectWorkflowShape(seeded)
    const mergeStageId = seeded.stageOf('合代码').id

    const happyTask = await createTask(
      wb,
      seeded.workflowId,
      seeded.projectId,
      mergeStageId,
      '代码交付主流程',
    )
    const mergeCard = await waitFor(
      '确认合并确认卡',
      () =>
        wb.store
          .query('cards.byTask', { taskId: happyTask.id })
          .find((card) => card.key === 'merge' && card.status === 'open'),
      diagOf(wb, happyTask.id),
    )
    expect(mergeCard.title).toBe(`确认合并 PR #${spec.prNumber}`)
    expect(mergeCard.options).toEqual(['确认合并（推荐）', '暂不合并', '退回修改'])
    expect(mergeCard.optionActions).toEqual([
      { do: 'retry' },
      { do: 'await' },
      { do: 'goto', stage: '写代码' },
    ])
    expect(mergeCard.text).toContain(`PR/MR 链接：${spec.prUrl}`)
    expect(mergeCard.text).toContain(`head 提交：${HEAD_SHA}`)
    expect(mergeCard.text).toContain('代码评审结论：')
    expect(mergeCard.text).toContain('验收结论：')
    expect(mergeCard.text).not.toContain('失败检查')
    expect(mergeCard.text.length).toBeLessThanOrEqual(2000)
    expect(mergeCard.optionActions?.[1]).toEqual({ do: 'await' })
    expect(mergeCard.optionActions?.[2]).toEqual({ do: 'goto', stage: '写代码' })
    const beforeAnswer = digestOf(wb, happyTask.id)
    expect(beforeAnswer.task?.currentStageId).toBe(mergeStageId)
    expect(beforeAnswer.task?.archivedAt).toBeNull()
    expect(beforeAnswer.runs.map((run) => run.status)).toEqual(['waiting'])
    expect(beforeAnswer.runs.map((run) => run.stageId)).toEqual([mergeStageId])
    expect(beforeAnswer.cards).toHaveLength(1)
    expect(beforeAnswer.cards[0].key).toBe('merge')
    expect(beforeAnswer.active.map((run) => run.id)).toEqual([beforeAnswer.runs[0].id])
    expect(git(host.repo.bare, ['show-ref', '--verify', '--quiet', 'refs/heads/feat/x']).code).toBe(
      0,
    )

    await wb.router.dispatch({
      type: 'card.answer',
      commandId: 'answer-merge-confirm',
      cardId: mergeCard.id,
      optionIndex: 0,
    })
    const doneTask = await waitFor(
      '任务进入已完成',
      () => {
        const digest = digestOf(wb, happyTask.id)
        return digest.task?.currentStageId === seeded.stageOf('已完成').id ? digest : null
      },
      diagOf(wb, happyTask.id),
    )
    expect(doneTask.active).toEqual([])
    expect(doneTask.runs.map((run) => run.status)).toEqual(['succeeded', 'succeeded'])
    expect(doneTask.runs.map((run) => run.stageId)).toEqual([mergeStageId, mergeStageId])
    expect(doneTask.runs[1].output).toContain(
      `已合并：${spec.platform} PR/MR #${spec.prNumber} ${spec.prUrl}`,
    )
    expect(doneTask.runs[1].output).toContain(`合并提交：${MERGE_SHA}`)
    expect(doneTask.runs[1].output).toContain('源分支：已删除')
    expect(doneTask.runs[1].error).toBeNull()
    expect(doneTask.runs[0].error).toBeNull()
    expect(doneTask.cards).toHaveLength(1)
    expect(doneTask.cards[0]).toMatchObject({
      key: 'merge',
      status: 'answered',
      optionIndex: 0,
    })
    expectNoSecrets(doneTask)
  } finally {
    await host.stop()
  }
}

/** 独立平台上的 CI 失败流程：「合代码」发 CI 失败卡 → 用户选「放弃」→ 已阻塞。 */
async function runCiFailureFlow(spec: FlowPlatform): Promise<void> {
  spec.fake.setCiMode('failure')
  const host = await startHost(spec.platform, spec.fake.url)
  try {
    const wb = host.wb
    const seeded = await seedCodeDeliveryWorkflow(wb, host.repo.dir)
    const mergeStageId = seeded.stageOf('合代码').id
    const failTask = await createTask(
      wb,
      seeded.workflowId,
      seeded.projectId,
      mergeStageId,
      'CI 失败落已阻塞',
    )
    const failCard = await waitFor(
      'CI 失败卡',
      () =>
        wb.store
          .query('cards.byTask', { taskId: failTask.id })
          .find((card) => card.status === 'open' && card.title === 'CI 失败'),
      diagOf(wb, failTask.id),
    )
    expect(failCard.options).toEqual(['让智能体重修（推荐）', '重跑 CI', '暂不处理', '放弃'])
    expect(failCard.optionActions).toEqual([
      { do: 'goto', stage: '写代码' },
      { do: 'retry' },
      { do: 'await' },
      { do: 'goto', stage: '已阻塞' },
    ])
    expect(failCard.text).toContain('CI 失败（1 项检查未通过）。')
    const failBefore = digestOf(wb, failTask.id)
    expect(failBefore.task?.currentStageId).toBe(mergeStageId)
    expect(failBefore.runs.map((run) => run.status)).toEqual(['waiting'])
    expect(failBefore.runs.map((run) => run.stageId)).toEqual([mergeStageId])

    await wb.router.dispatch({
      type: 'card.answer',
      commandId: 'answer-ci-failure-give-up',
      cardId: failCard.id,
      optionIndex: 3,
    })
    const blocked = await waitFor(
      '任务落入已阻塞',
      () => {
        const digest = digestOf(wb, failTask.id)
        return digest.task?.currentStageId === seeded.stageOf('已阻塞').id ? digest : null
      },
      diagOf(wb, failTask.id),
    )
    expect(blocked.active).toEqual([])
    expect(blocked.runs).toHaveLength(1)
    expect(blocked.runs[0].status).toBe('succeeded')
    expect(blocked.cards[0]).toMatchObject({ title: 'CI 失败', status: 'answered', optionIndex: 3 })
    expect(blocked.task?.archivedAt).toBeNull()
    expectNoSecrets(blocked)
  } finally {
    await host.stop()
  }
}

describe('代码交付工作流端到端 · 假 GitHub', () => {
  it('「合代码」单阶段走通合入已完成；CI 失败卡放弃落已阻塞', async () => {
    const fake = await fakeGitHub()
    await runCodeDeliveryFlow({ platform: 'github', prUrl: GITHUB_PR_URL, prNumber: 12, fake })
    await runCiFailureFlow({
      platform: 'github',
      prUrl: GITHUB_PR_URL,
      prNumber: 12,
      fake: await fakeGitHub(),
    })
    const requests = fake.requests
    const submits = requests.filter(
      (item) => item.method === 'POST' && item.url === '/repos/acme/demo/pulls',
    )
    expect(submits).toHaveLength(1)
    const submitBody = submits[0].body as Record<string, unknown>
    expect(submits[0].body).toMatchObject({ head: 'feat/x', base: 'main' })
    expect(submits[0].body).not.toMatchObject({ base: 'feat/x' })
    expect(typeof submitBody.title).toBe('string')
    expect(submitBody.title).toBeTruthy()
    expect(submits[0].headers.authorization).toBe(`Bearer ${PLATFORM_TOKEN}`)
    const merges = requests.filter(
      (item) => item.method === 'PUT' && item.url === '/repos/acme/demo/pulls/12/merge',
    )
    expect(merges).toHaveLength(1)
    expect(merges[0].body).toEqual({ merge_method: 'merge', sha: HEAD_SHA })
    expect((merges[0].body as { sha?: string }).sha).toBe(HEAD_SHA)
    expect(
      requests.some(
        (item) => item.method === 'DELETE' && item.url === '/repos/acme/demo/git/refs/heads/feat/x',
      ),
    ).toBe(true)
  }, 120_000)
})

describe('代码交付工作流端到端 · 假 GitLab', () => {
  it('「合代码」单阶段走通合入已完成；CI 失败卡放弃落已阻塞', async () => {
    const fake = await fakeGitLab()
    await runCodeDeliveryFlow({ platform: 'gitlab', prUrl: GITLAB_MR_URL, prNumber: 7, fake })
    await runCiFailureFlow({
      platform: 'gitlab',
      prUrl: GITLAB_MR_URL,
      prNumber: 7,
      fake: await fakeGitLab(),
    })
    const requests = fake.requests
    const creates = requests.filter(
      (item) => item.method === 'POST' && item.url === `${GITLAB_PROJECT}/merge_requests`,
    )
    expect(creates).toHaveLength(1)
    const createBody = creates[0].body as Record<string, unknown>
    expect(creates[0].body).toMatchObject({ source_branch: 'feat/x', target_branch: 'main' })
    expect(creates[0].body).not.toMatchObject({ target_branch: 'feat/x' })
    expect(typeof createBody.title).toBe('string')
    expect(createBody.title).toBeTruthy()
    expect(creates[0].headers['private-token']).toBe(PLATFORM_TOKEN)
    const merges = requests.filter(
      (item) => item.method === 'PUT' && item.url === `${GITLAB_PROJECT}/merge_requests/7/merge`,
    )
    expect(merges).toHaveLength(1)
    expect(merges[0].body).toEqual({
      squash: false,
      should_remove_source_branch: false,
      sha: HEAD_SHA,
    })
    expect(
      requests.some(
        (item) =>
          item.method === 'DELETE' && item.url === `${GITLAB_PROJECT}/repository/branches/feat%2Fx`,
      ),
    ).toBe(true)
  }, 120_000)
})
