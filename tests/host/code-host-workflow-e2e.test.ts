// @vitest-environment node
/**
 * 票 08 端到端：真实宿主装配 + 打包后的连接器 CLI 子进程 + 假 GitHub / 假 GitLab 平台 + 临时裸仓库，
 * 走通「代码交付」12 阶段工作流的后段：
 * - 提PR（连接器 submit）→ 等CI（脚本 wait-ci）→ 确认合并（merge-status 发不过期确认卡）→ 用户选确认合并
 *   → 合并（脚本 do-merge 走合并护栏）→ 已完成；
 * - CI 失败卡选「放弃」→ 任务落「已阻塞」，不排新 run、不结束任务。
 * 阶段配置与活库「代码交付」一致（12 阶段、阶段名唯一、出口按名指向正确阶段、提PR/确认合并接连接器指令）。
 */
import { execFileSync, spawnSync } from 'node:child_process'
import { chmodSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { createServer, type IncomingHttpHeaders, type ServerResponse } from 'node:http'
import { tmpdir } from 'node:os'
import { delimiter, join } from 'node:path'
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest'
import type { Workbench } from '@workbench/bundle-base'
import { CONFIRM_MERGE_STAGE_INSTRUCTIONS } from '@workbench/host-code-host/confirm-merge'
import { SUBMIT_PR_STAGE_INSTRUCTIONS } from '@workbench/host-code-host/submit-pr'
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

const SUBMIT_HELPER = join(helpersDir, 'submit-helper.mjs')
const CONFIRM_HELPER = join(helpersDir, 'confirm-helper.mjs')
const NOOP_HELPER = join(helpersDir, 'noop-helper.mjs')

beforeAll(async () => {
  const { buildCodeHostCliBundle } = (await import('../../scripts/build/code-host-cli.mjs')) as {
    buildCodeHostCliBundle: (outDir: string) => Promise<void>
  }
  await buildCodeHostCliBundle(bundleDir)
  writeFileSync(
    SUBMIT_HELPER,
    `import { spawnSync } from 'node:child_process'
process.stdin.resume()
process.stdin.on('data', () => {})
process.stdin.on('error', () => {})
const cli = (process.env.WORKBENCH_CONNECTOR_CLI ?? '').trim()
if (cli === '') {
  process.stderr.write('缺少 WORKBENCH_CONNECTOR_CLI\\n')
  process.exit(3)
}
if ((process.env.WORKBENCH_CONNECTOR_URL ?? '').trim() === '' || (process.env.WORKBENCH_CONNECTOR_TOKEN ?? '').trim() === '') {
  process.stderr.write('缺少连接器地址或令牌\\n')
  process.exit(3)
}
const result = spawnSync(process.execPath, [cli, 'submit', '--title', 'feat: e2e change', '--body', 'e2e body'], { cwd: process.cwd(), encoding: 'utf8' })
process.stdout.write(result.stdout ?? '')
process.stderr.write(result.stderr ?? '')
process.exit(result.status ?? 1)
`,
  )
  writeFileSync(
    CONFIRM_HELPER,
    `import { spawnSync } from 'node:child_process'
process.stdin.resume()
process.stdin.on('data', () => {})
process.stdin.on('error', () => {})
const cli = (process.env.WORKBENCH_CONNECTOR_CLI ?? '').trim()
if (cli === '') {
  process.stderr.write('缺少 WORKBENCH_CONNECTOR_CLI\\n')
  process.exit(3)
}
const status = spawnSync(process.execPath, [cli, 'merge-status'], { cwd: process.cwd(), encoding: 'utf8' })
if (status.status !== 0) {
  process.stdout.write(status.stdout ?? '')
  process.stderr.write(status.stderr ?? '')
  process.exit(status.status ?? 1)
}
const value = JSON.parse(status.stdout)
if (value.mergeable !== true) {
  process.stderr.write('不可合并：' + JSON.stringify(value.reasons) + '\\n')
  process.exit(4)
}
const pr = value.pr
const ask = {
  title: '确认合并 PR #' + String(pr.number),
  text: [
    '任务：端到端验证',
    '方案：连接器自动提 PR 与合并',
    '影响范围：仅测试仓库',
    '代码评审结论：通过，无阻断项',
    '验收结论：通过',
    'PR/MR 链接：' + pr.url,
    'head 提交：' + pr.headSha,
  ].join(String.fromCharCode(10)),
  options: ['确认合并（推荐）', '暂不合并', '退回修改'],
  optionActions: [{ do: 'goto', stage: '合并' }, { do: 'await' }, { do: 'goto', stage: '写代码' }],
  key: 'merge',
}
const fence = String.fromCharCode(96).repeat(3)
process.stdout.write(status.stdout)
process.stdout.write(String.fromCharCode(10) + fence + 'json' + String.fromCharCode(10) + JSON.stringify({ ask: [ask] }) + String.fromCharCode(10) + fence + String.fromCharCode(10))
process.exit(0)
`,
  )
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

/** 按活库「代码交付」结构建 12 阶段工作流：阶段名唯一、出口按名指向、提PR/确认合并接连接器指令。 */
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
  const submitRuntime = await runtimeOf('提PR 智能体运行时', JSON.stringify([SUBMIT_HELPER]))
  const confirmRuntime = await runtimeOf('确认合并智能体运行时', JSON.stringify([CONFIRM_HELPER]))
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
  const submitAgent = await agentOf('提交者', submitRuntime.id)
  const confirmAgent = await agentOf('确认者', confirmRuntime.id)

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
    '提PR',
    '等CI',
    '确认合并',
    '合并',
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
      name: '提PR',
      entryMode: 'agent',
      agentId: submitAgent.id,
      instructions: SUBMIT_PR_STAGE_INSTRUCTIONS,
      exits: [{ on: 'done', do: 'goto', stageIndex: indexOf.get('等CI') }],
    },
    {
      name: '等CI',
      entryMode: 'script',
      script: {
        runtimeId: scriptRuntime.id,
        steps: [{ label: '等待 CI', args: [CLI, 'wait-ci'] }],
        cwd: null,
        env: {},
        timeoutMs: 7_200_000,
        runAll: true,
      },
      exits: [{ on: 'done', do: 'goto', stageIndex: indexOf.get('确认合并') }],
    },
    {
      name: '确认合并',
      entryMode: 'agent',
      agentId: confirmAgent.id,
      instructions: CONFIRM_MERGE_STAGE_INSTRUCTIONS,
      exits: [{ on: 'done', do: 'goto', stageIndex: indexOf.get('合并') }],
    },
    {
      name: '合并',
      entryMode: 'script',
      script: {
        runtimeId: scriptRuntime.id,
        steps: [{ label: '合并 PR/MR', args: [CLI, 'do-merge'] }],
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
    '提PR',
    '等CI',
    '确认合并',
    '合并',
    '已阻塞',
    '已完成',
    '已取消',
  ])
  expect(new Set(seeded.names).size).toBe(seeded.names.length)
  const { stageOf } = seeded
  expect(stageOf('提PR').entryMode).toBe('agent')
  expect(stageOf('提PR').exits.done).toEqual({ do: 'goto', stageId: stageOf('等CI').id })
  expect(stageOf('提PR').instructions).toBe(SUBMIT_PR_STAGE_INSTRUCTIONS.trim())
  expect(stageOf('提PR').instructions).toContain('WORKBENCH_CONNECTOR_CLI')
  expect(stageOf('提PR').instructions).toContain('submit --title')
  expect(stageOf('提PR').instructions).not.toContain('git:mr')
  expect(stageOf('提PR').instructions).not.toContain('submit-mr')

  expect(stageOf('等CI').entryMode).toBe('script')
  expect(stageOf('等CI').exits.done).toEqual({ do: 'goto', stageId: stageOf('确认合并').id })
  expect(stageOf('等CI').script?.steps).toEqual([{ label: '等待 CI', args: [CLI, 'wait-ci'] }])
  expect(stageOf('等CI').script?.timeoutMs).toBe(7_200_000)

  expect(stageOf('确认合并').entryMode).toBe('agent')
  expect(stageOf('确认合并').exits.done).toEqual({ do: 'goto', stageId: stageOf('合并').id })
  expect(stageOf('确认合并').instructions).toBe(CONFIRM_MERGE_STAGE_INSTRUCTIONS.trim())
  expect(stageOf('确认合并').instructions).toContain('WORKBENCH_CONNECTOR_CLI')
  expect(stageOf('确认合并').instructions).toContain('merge-status')

  expect(stageOf('合并').entryMode).toBe('script')
  expect(stageOf('合并').exits.done).toEqual({ do: 'goto', stageId: stageOf('已完成').id })
  expect(stageOf('合并').script?.steps).toEqual([{ label: '合并 PR/MR', args: [CLI, 'do-merge'] }])
  expect(stageOf('合并').script?.timeoutMs).toBe(600_000)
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

/** 一套平台上的完整流程：提PR → 等CI → 确认合并 → 合并 → 已完成，以及 CI 失败卡放弃 → 已阻塞。 */
async function runCodeDeliveryFlow(spec: FlowPlatform): Promise<void> {
  const host = await startHost(spec.platform, spec.fake.url)
  try {
    const wb = host.wb
    const seeded = await seedCodeDeliveryWorkflow(wb, host.repo.dir)
    expectWorkflowShape(seeded)

    // 1) 提PR：智能体 helper 调连接器 submit，真实调度器跑完后续脚本阶段直到发确认卡
    const happyTask = await createTask(
      wb,
      seeded.workflowId,
      seeded.projectId,
      seeded.stageOf('提PR').id,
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
      { do: 'goto', stage: '合并' },
      { do: 'await' },
      { do: 'goto', stage: '写代码' },
    ])
    expect(mergeCard.text).toContain(`PR/MR 链接：${spec.prUrl}`)
    expect(mergeCard.text).toContain(`head 提交：${HEAD_SHA}`)
    const beforeAnswer = digestOf(wb, happyTask.id)
    expect(beforeAnswer.task?.currentStageId).toBe(seeded.stageOf('确认合并').id)
    expect(beforeAnswer.runs.map((run) => run.status)).toEqual([
      'succeeded',
      'succeeded',
      'waiting',
    ])
    expect(beforeAnswer.runs.map((run) => run.stageId)).toEqual([
      seeded.stageOf('提PR').id,
      seeded.stageOf('等CI').id,
      seeded.stageOf('确认合并').id,
    ])
    expect(beforeAnswer.active.map((run) => run.id)).toEqual([beforeAnswer.runs[2].id])
    // 提PR 的 submit 真正推送了分支并建单
    expect(git(host.repo.bare, ['show-ref', '--verify', '--quiet', 'refs/heads/feat/x']).code).toBe(
      0,
    )

    // 2) 用户选「确认合并（推荐）」：任务进合并脚本阶段，do-merge 过护栏并调平台合并，最后落已完成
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
    expect(doneTask.runs.map((run) => run.status)).toEqual([
      'succeeded',
      'succeeded',
      'succeeded',
      'succeeded',
    ])
    expect(doneTask.runs.map((run) => run.stageId)).toEqual([
      seeded.stageOf('提PR').id,
      seeded.stageOf('等CI').id,
      seeded.stageOf('确认合并').id,
      seeded.stageOf('合并').id,
    ])
    const mergeOutput = doneTask.runs[3].output
    expect(mergeOutput).toContain(`已合并：${spec.platform} PR/MR #${spec.prNumber} ${spec.prUrl}`)
    expect(mergeOutput).toContain(`合并提交：${MERGE_SHA}`)
    expect(mergeOutput).toContain('源分支：已删除')
    expect(doneTask.cards).toHaveLength(1)
    expect(doneTask.cards[0]).toMatchObject({
      key: 'merge',
      status: 'answered',
      optionIndex: 0,
    })
    expectNoSecrets(doneTask)

    // 3) CI 失败卡：新建任务直接进等CI，wait-ci 输出带选项去向的「CI 失败」卡
    spec.fake.setCiMode('failure')
    const failTask = await createTask(
      wb,
      seeded.workflowId,
      seeded.projectId,
      seeded.stageOf('等CI').id,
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
    expect(failCard.text).toContain(
      `仓库：${spec.platform} PR/MR #${spec.prNumber} ${spec.prUrl}（head ${HEAD_SHA}）`,
    )
    expect(failCard.text).toContain('CI 失败（1 项检查未通过）。')
    expect(failCard.text).toContain('失败检查：')
    const failBefore = digestOf(wb, failTask.id)
    expect(failBefore.task?.currentStageId).toBe(seeded.stageOf('等CI').id)
    expect(failBefore.runs.map((run) => run.status)).toEqual(['waiting'])
    expect(failBefore.runs.map((run) => run.stageId)).toEqual([seeded.stageOf('等CI').id])

    // 4) 用户选「放弃」：选项去向 goto 已阻塞，等待中的 run 结算，不排新 run、任务不结束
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
    expect(blocked.cards).toHaveLength(1)
    expect(blocked.cards[0]).toMatchObject({
      title: 'CI 失败',
      status: 'answered',
      optionIndex: 3,
    })
    expect(blocked.cards[0].text).toContain('CI 失败（1 项检查未通过）。')
    expect(blocked.task?.archivedAt).toBeNull()
    expectNoSecrets(blocked)
  } finally {
    await host.stop()
  }
}

describe('代码交付工作流端到端 · 假 GitHub', () => {
  it('提PR → 等CI → 确认合并 → 合并 → 已完成；CI 失败卡放弃落已阻塞', async () => {
    const fake = await fakeGitHub()
    await runCodeDeliveryFlow({ platform: 'github', prUrl: GITHUB_PR_URL, prNumber: 12, fake })
    const requests = fake.requests
    const submits = requests.filter(
      (item) => item.method === 'POST' && item.url === '/repos/acme/demo/pulls',
    )
    expect(submits).toHaveLength(1)
    expect(submits[0].body).toEqual({
      title: 'feat: e2e change',
      head: 'feat/x',
      base: 'main',
      body: 'e2e body',
    })
    expect(submits[0].headers.authorization).toBe(`Bearer ${PLATFORM_TOKEN}`)
    const merges = requests.filter(
      (item) => item.method === 'PUT' && item.url === '/repos/acme/demo/pulls/12/merge',
    )
    expect(merges).toHaveLength(1)
    expect(merges[0].body).toEqual({ merge_method: 'merge', sha: HEAD_SHA })
    expect(
      requests.some(
        (item) => item.method === 'DELETE' && item.url === '/repos/acme/demo/git/refs/heads/feat/x',
      ),
    ).toBe(true)
  }, 120_000)
})

describe('代码交付工作流端到端 · 假 GitLab', () => {
  it('提PR → 等CI → 确认合并 → 合并 → 已完成；CI 失败卡放弃落已阻塞', async () => {
    const fake = await fakeGitLab()
    await runCodeDeliveryFlow({ platform: 'gitlab', prUrl: GITLAB_MR_URL, prNumber: 7, fake })
    const requests = fake.requests
    const creates = requests.filter(
      (item) => item.method === 'POST' && item.url === `${GITLAB_PROJECT}/merge_requests`,
    )
    expect(creates).toHaveLength(1)
    expect(creates[0].body).toEqual({
      source_branch: 'feat/x',
      target_branch: 'main',
      title: 'feat: e2e change',
      description: 'e2e body',
    })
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
