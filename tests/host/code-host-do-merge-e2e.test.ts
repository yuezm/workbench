// @vitest-environment node
/**
 * 票 07 端到端：真实宿主装配 + 打包后的连接器 CLI 子进程 + 假 GitHub 平台 + 临时仓库 + 真实 store 卡片。
 * 覆盖「合并」执行命令 do-merge：
 * - 护栏全部满足（CI 通过 / 无 CI）→ 调平台合并接口（带 headSha）、输出纯文本摘要、无回执块；
 * - 七种拒绝路径（无确认卡、确认卡未答、所选不是确认合并、CI 变红、CI 等待、head 变化、不可合并、平台合并报错）
 *   → 前六种不调平台合并接口；全部输出带选项去向的「合并失败」卡回执（parseReceiptBlock 解析）。
 * 回执进入「已完成」出口与失败卡选项去向的内核逻辑见 tests/kernel/decide.merge-stage.test.ts。
 */
import { execFileSync, spawn, spawnSync } from 'node:child_process'
import { chmodSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { createServer, type IncomingHttpHeaders, type ServerResponse } from 'node:http'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest'
import { parseReceiptBlock } from '@workbench/plugins-kit/receipt-block'
import { mergeConfirmAsk } from '@workbench/host-code-host/confirm-merge'
import { openDatabase } from '@workbench/host-store/db'
import { createStore, type Store } from '@workbench/host-store/index'
import { decide } from '@workbench/kernel/decide'
import { project } from '@workbench/kernel/scopes/project'
import { viewSpec } from '@workbench/kernel/scopes/view-spec'
import type { Fact, KernelPort } from '@workbench/kernel/core/types'
import type {
  Agent,
  Card,
  Project,
  RunRow,
  Runtime,
  Task,
  Workflow,
} from '@workbench/protocol/entities'

const bundleDir = mkdtempSync(join(tmpdir(), 'wb-code-host-do-merge-cli-'))
const CLI = join(bundleDir, 'workbench-code-host.cjs')

beforeAll(async () => {
  const { buildCodeHostCliBundle } = (await import('../../scripts/build/code-host-cli.mjs')) as {
    buildCodeHostCliBundle: (outDir: string) => Promise<void>
  }
  await buildCodeHostCliBundle(bundleDir)
}, 60_000)

afterAll(() => {
  rmSync(bundleDir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 })
})

interface Recorded {
  method: string
  url: string
  headers: IncomingHttpHeaders
  body: unknown
}

type Handler = (req: Recorded, res: ServerResponse) => void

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

function makeRepo(): { dir: string; bare: string } {
  const root = mkdtempSync(join(tmpdir(), 'code-host-do-merge-e2e-'))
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
  gitOk(dir, ['remote', 'add', 'origin', 'git@github.com:acme/demo.git'])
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

async function fakeGitHub(
  table: Record<string, Handler>,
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
      const key = `${recorded.method} ${recorded.url}`
      const matched =
        table[key] ??
        Object.entries(table).find(([pattern]) => {
          if (!pattern.includes('*')) return false
          const escaped = pattern
            .split('*')
            .map((part) => part.replace(/[.*+?^${}()|[\]\\]/gu, '\\$&'))
            .join('.*')
          return new RegExp(`^${escaped}$`).test(key)
        })?.[1]
      if (matched === undefined) json(res, 500, { message: `unexpected ${key}` })
      else matched(recorded, res)
    })
  })
  await new Promise<void>((done) => server.listen(0, '127.0.0.1', done))
  cleanups.push(() => {
    server.close()
  })
  const address = server.address()
  if (address === null || typeof address === 'string') throw new Error('fake GitHub 没有拿到端口')
  return { url: `http://127.0.0.1:${address.port}`, requests }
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

const sha = (digit: string): string => digit.repeat(40)
const HEAD_OK = sha('1')
const HEAD_FAIL = sha('2')
const HEAD_WAIT = sha('3')
const HEAD_OLD = sha('4')
const HEAD_NEW = sha('5')
const HEAD_UNMERGE = sha('6')
const HEAD_MERR = sha('7')
const HEAD_NOCI = sha('8')
const MERGE_SHA = sha('9')

interface PrSpec {
  sha: string
  mergeable?: boolean
  state?: string
}

/** 每个场景用独立 PR 编号：12 成功、21 无 CI、13 CI 失败、14 CI 等待、15 head 变化、16 不可合并、17 合并接口报错。 */
const PRS: Record<number, PrSpec> = {
  12: { sha: HEAD_OK },
  13: { sha: HEAD_FAIL },
  14: { sha: HEAD_WAIT },
  15: { sha: HEAD_NEW },
  16: { sha: HEAD_UNMERGE, mergeable: false, state: 'blocked' },
  17: { sha: HEAD_MERR },
  18: { sha: HEAD_OK },
  19: { sha: HEAD_OK },
  20: { sha: HEAD_OK },
  21: { sha: HEAD_NOCI },
}

const prUrlOf = (n: number): string => `https://github.com/acme/demo/pull/${n}`

function prFixture(n: number): Record<string, unknown> {
  const spec = PRS[n]
  if (spec === undefined) throw new Error(`未定义 PR 夹具：${n}`)
  return {
    number: n,
    html_url: prUrlOf(n),
    head: { ref: 'feat/x', sha: spec.sha },
    base: { ref: 'main' },
    mergeable: spec.mergeable ?? true,
    mergeable_state: spec.state ?? 'clean',
  }
}

function checksFor(shaValue: string): Array<Record<string, unknown>> {
  if (shaValue === HEAD_FAIL) {
    return [
      {
        name: 'lint',
        status: 'completed',
        conclusion: 'failure',
        html_url: 'https://github.com/acme/demo/runs/2',
      },
    ]
  }
  if (shaValue === HEAD_WAIT) {
    return [{ name: 'build', status: 'in_progress', conclusion: null, html_url: null }]
  }
  if (shaValue === HEAD_NOCI) return []
  return [{ name: 'build', status: 'completed', conclusion: 'success', html_url: null }]
}

function platformTable(): Record<string, Handler> {
  return {
    'GET /repos/acme/demo/pulls/*': (req, res) => {
      const n = Number(/\/pulls\/(\d+)/u.exec(req.url)?.[1] ?? NaN)
      if (Number.isNaN(n) || PRS[n] === undefined) json(res, 404, { message: 'Not Found' })
      else json(res, 200, prFixture(n))
    },
    'GET /repos/acme/demo/branches/main/protection/required_status_checks': (_req, res) =>
      json(res, 404, { message: 'Branch not protected' }),
    'GET /repos/acme/demo/commits/*/check-runs?per_page=100': (req, res) => {
      const head = /\/commits\/([0-9a-f]+)\/check-runs/u.exec(req.url)?.[1] ?? ''
      json(res, 200, { check_runs: checksFor(head) })
    },
    'GET /repos/acme/demo/commits/*/status': (_req, res) => json(res, 200, { statuses: [] }),
    'PUT /repos/acme/demo/pulls/*/merge': (req, res) => {
      const n = Number(/\/pulls\/(\d+)\/merge/u.exec(req.url)?.[1] ?? NaN)
      if (n === 17) json(res, 405, { message: 'Pull Request is not mergeable' })
      else json(res, 200, { merged: true, sha: MERGE_SHA, message: 'merged' })
    },
    'DELETE /repos/acme/demo/git/refs/heads/*': (_req, res) => {
      res.writeHead(204)
      res.end()
    },
  }
}

const kernel: KernelPort = { decide, project, viewSpec }

function payloadOf<T>(facts: readonly Fact[], type: string, what: string): T {
  const fact = facts.find((item) => item.type === type)
  if (fact === undefined) throw new Error(`合并护栏种子缺少事实：${what}（${type}）`)
  return fact.payload as T
}

type SeedCard =
  | { kind: 'none' }
  | { kind: 'open'; prNumber: number; headSha: string }
  | { kind: 'answered'; prNumber: number; headSha: string; optionIndex: number }

interface SeedScenario {
  label: string
  card: SeedCard
}

/** 离线种库：建运行时/智能体/工作流/任务，经真实内核回执建确认卡并按需作答；返回 label → taskId。 */
function seedDatabase(
  dbPath: string,
  repoDir: string,
  scenarios: SeedScenario[],
): Record<string, string> {
  const db = openDatabase(dbPath)
  try {
    const store: Store = createStore({ db, kernel })
    store.ensureProjection()

    const runtime = payloadOf<{ runtime: Runtime }>(
      store.dispatch({
        type: 'runtime.create',
        commandId: 'seed-runtime',
        input: {
          name: '合并护栏运行时',
          executorKey: 'dsh',
          command: process.execPath,
          profile: 'multica',
          enabled: true,
        },
      }).facts,
      'runtime.created',
      '运行时',
    ).runtime
    const agent = payloadOf<{ agent: Agent }>(
      store.dispatch({
        type: 'agent.create',
        commandId: 'seed-agent',
        input: { name: '合并护栏智能体', runtimeId: runtime.id, permissionMode: 'workspace-write' },
      }).facts,
      'agent.created',
      '智能体',
    ).agent
    const workflow = payloadOf<{ workflow: Workflow }>(
      store.dispatch({
        type: 'workflow.create',
        commandId: 'seed-workflow',
        input: {
          name: '合并护栏流程',
          stages: [
            { name: '写代码', entryMode: 'none' },
            { name: '确认合并', entryMode: 'agent', agentId: agent.id },
            { name: '合并', entryMode: 'none' },
          ],
        },
      }).facts,
      'workflow.created',
      '工作流',
    ).workflow
    const projectRow = payloadOf<{ project: Project }>(
      store.dispatch({
        type: 'project.create',
        commandId: 'seed-project',
        input: { name: '合并护栏项目', path: repoDir },
      }).facts,
      'project.created',
      '项目',
    ).project
    const stages = store.query('workflows.all').find((row) => row.id === workflow.id)?.stages ?? []
    const stageOf = (name: string): string => {
      const found = stages.find((stage) => stage.name === name)
      if (found === undefined) throw new Error(`种子工作流缺少阶段：${name}`)
      return found.id
    }

    const taskIds: Record<string, string> = {}
    for (const scenario of scenarios) {
      const { label, card } = scenario
      const startStage = card.kind === 'none' ? stageOf('写代码') : stageOf('确认合并')
      const taskFacts = store.dispatch({
        type: 'task.create',
        commandId: `seed-task-${label}`,
        input: {
          title: `合并护栏任务 ${label}`,
          workflowId: workflow.id,
          projectId: projectRow.id,
          stageId: startStage,
        },
      }).facts
      const task = payloadOf<{ task: Task }>(taskFacts, 'task.created', '任务').task
      taskIds[label] = task.id
      if (card.kind === 'none') continue

      const claimedFacts = store.dispatch({
        type: 'run.claim',
        runtimeId: runtime.id,
        capacity: 1,
      }).facts
      const claimed = payloadOf<{ run: RunRow }>(claimedFacts, 'run.claimed', '领取').run
      if (claimed.taskId !== task.id) throw new Error(`种子领取了别的任务的 run：${label}`)
      if (claimed.leaseId === null) throw new Error(`种子领取缺少租约：${label}`)
      const receiptFacts = store.dispatch({
        type: 'run.receipt',
        runId: claimed.id,
        receipt: {
          status: 'succeeded',
          leaseId: claimed.leaseId,
          turn: claimed.turn,
          ask: [
            mergeConfirmAsk({
              task: `任务 ${label}`,
              solution: '实现合并护栏',
              impact: '仅合并阶段',
              review: '通过',
              acceptance: '通过',
              prUrl: prUrlOf(card.prNumber),
              prNumber: card.prNumber,
              headSha: card.headSha,
            }),
          ],
        },
      }).facts
      const opened = payloadOf<{ card: Card }>(receiptFacts, 'card.opened', '确认卡').card
      expect(opened.key).toBe('merge')
      if (card.kind === 'answered') {
        store.dispatch({
          type: 'card.answer',
          commandId: `seed-answer-${label}`,
          cardId: opened.id,
          optionIndex: card.optionIndex,
        })
      }
    }
    return taskIds
  } finally {
    db.close()
  }
}

interface SeededHost {
  url: string
  dataDir: string
  repoDir: string
  tokenOf: (label: string) => string
  taskOf: (label: string) => string
  stop: () => Promise<void>
}

/** 先离线种库，再起真实宿主装配（startWorkbenchServer + createWorkbench），令牌绑定种子任务。 */
async function startHost(apiUrl: string, scenarios: SeedScenario[]): Promise<SeededHost> {
  const dataDir = mkdtempSync(join(tmpdir(), 'wb-code-host-do-merge-e2e-'))
  cleanups.push(() =>
    rmSync(dataDir, { recursive: true, force: true, maxRetries: 20, retryDelay: 100 }),
  )
  const repo = makeRepo()
  const taskIds = seedDatabase(join(dataDir, 'ai-workflow.db'), repo.dir, scenarios)
  const ghToken = 'platform-secret-token'
  const { createWorkbench } = await import('@workbench/bundle-base')
  const { startWorkbenchServer } = await import('@workbench/server/lifecycle')
  const { loadServerConfig } = await import('@workbench/server/config')
  let assembled: Awaited<ReturnType<typeof createWorkbench>> | undefined
  const server = await startWorkbenchServer({
    config: loadServerConfig({
      env: {
        WORKBENCH_PORT: '0',
        WORKBENCH_DATA_DIR: dataDir,
        WORKBENCH_UI: 'off',
        GITHUB_API_URL: apiUrl,
        PATH: failingGhBin(),
        GH_TOKEN: ghToken,
      },
    }),
    log: () => undefined,
    assemble: async (assembleOptions) => {
      assembled = await createWorkbench({
        ...assembleOptions,
        env: {
          ...cleanEnv(),
          GITHUB_API_URL: apiUrl,
          PATH: failingGhBin(),
          GH_TOKEN: ghToken,
          WORKBENCH_RECEIPT_TOOL: '0',
          WORKBENCH_GLOBAL_MCP: '0',
        },
      })
      return assembled
    },
  })
  const tokens = (assembled as Awaited<ReturnType<typeof createWorkbench>> | undefined)?.connector
    ?.tokens
  expect(tokens).toBeDefined()
  const tokenByLabel: Record<string, string> = {}
  for (const [label, taskId] of Object.entries(taskIds)) {
    tokenByLabel[label] = tokens!.issue({
      runId: `run-${label}`,
      taskId,
      stageId: null,
      leaseId: `run-${label}:1`,
      cwd: repo.dir,
      mainBranch: 'main',
    })
  }
  return {
    url: server.url,
    dataDir,
    repoDir: repo.dir,
    tokenOf: (label) => {
      const token = tokenByLabel[label]
      if (token === undefined) throw new Error(`没有种子令牌：${label}`)
      return token
    },
    taskOf: (label) => {
      const taskId = taskIds[label]
      if (taskId === undefined) throw new Error(`没有种子任务：${label}`)
      return taskId
    },
    stop: () => server.stop(),
  }
}

function cliEnv(host: SeededHost, label: string): Record<string, string> {
  return {
    WORKBENCH_CONNECTOR_URL: host.url,
    WORKBENCH_CONNECTOR_TOKEN: host.tokenOf(label),
    WORKBENCH_CONNECTOR_TASK_ID: host.taskOf(label),
  }
}

const FAILED_OPTIONS = ['重试合并（推荐）', '退回写代码', '原地等待']
const FAILED_ACTIONS = [{ do: 'retry' }, { do: 'goto', stage: '写代码' }, { do: 'await' }]

function mergeCallsFor(requests: Recorded[], prNumber: number): Recorded[] {
  return requests.filter(
    (item) => item.method === 'PUT' && item.url === `/repos/acme/demo/pulls/${prNumber}/merge`,
  )
}

function expectFailedReceipt(
  result: { code: number; stdout: string; stderr: string },
  host: SeededHost,
  label: string,
  prNumber: number,
  reasonParts: string[],
): void {
  expect(result.code, result.stderr).toBe(0)
  expect(result.stderr).toBe('')
  const block = parseReceiptBlock(result.stdout)
  expect(block?.later).toBeUndefined()
  expect(block?.ask).toHaveLength(1)
  const ask = block?.ask?.[0]
  expect(ask?.title).toBe('合并失败')
  expect(ask?.key).toBeUndefined()
  expect(ask?.options).toEqual(FAILED_OPTIONS)
  expect(ask?.optionActions).toEqual(FAILED_ACTIONS)
  expect(ask?.text).toContain(`PR/MR 链接：${prUrlOf(prNumber)}`)
  expect(ask?.text).toContain('失败原因：')
  for (const part of reasonParts) expect(ask?.text).toContain(part)
  expect(result.stdout).not.toContain(host.tokenOf(label))
  expect(result.stdout).not.toContain('platform-secret-token')
}

describe('连接器 CLI 子进程端到端 · 合并执行命令 do-merge', () => {
  it('护栏全部满足：调平台合并接口（带 headSha）、纯文本摘要无回执块；无 CI 也按通过合并', async () => {
    const api = await fakeGitHub(platformTable())
    const host = await startHost(api.url, [
      { label: 'ok', card: { kind: 'answered', prNumber: 12, headSha: HEAD_OK, optionIndex: 0 } },
      {
        label: 'noci',
        card: { kind: 'answered', prNumber: 21, headSha: HEAD_NOCI, optionIndex: 0 },
      },
    ])
    try {
      const ok = await runCli(['do-merge', '--pr', '12'], cliEnv(host, 'ok'), host.repoDir)
      expect(ok.code, ok.stderr).toBe(0)
      expect(ok.stderr).toBe('')
      expect(parseReceiptBlock(ok.stdout)).toBeNull()
      expect(ok.stdout).toContain(`已合并：github PR/MR #12 ${prUrlOf(12)}`)
      expect(ok.stdout).toContain(`合并提交：${MERGE_SHA}`)
      expect(ok.stdout).toContain('源分支：已删除')
      expect(ok.stdout).not.toContain(host.tokenOf('ok'))
      expect(ok.stdout).not.toContain('platform-secret-token')
      const calls = mergeCallsFor(api.requests, 12)
      expect(calls).toHaveLength(1)
      expect(calls[0]?.body).toEqual({ merge_method: 'merge', sha: HEAD_OK })
      expect(
        api.requests.some(
          (item) =>
            item.method === 'DELETE' && item.url === '/repos/acme/demo/git/refs/heads/feat/x',
        ),
      ).toBe(true)

      // 无 CI 仓库：没有任何检查（noChecks）按通过处理，仍走平台合并
      const noci = await runCli(['do-merge', '--pr', '21'], cliEnv(host, 'noci'), host.repoDir)
      expect(noci.code, noci.stderr).toBe(0)
      expect(parseReceiptBlock(noci.stdout)).toBeNull()
      expect(noci.stdout).toContain(`已合并：github PR/MR #21 ${prUrlOf(21)}`)
      const nociCalls = mergeCallsFor(api.requests, 21)
      expect(nociCalls).toHaveLength(1)
      expect(nociCalls[0]?.body).toEqual({ merge_method: 'merge', sha: HEAD_NOCI })
    } finally {
      await host.stop()
    }
  }, 120_000)

  it('七种拒绝路径：不满足护栏的六种不调平台合并接口，全部输出带选项去向的合并失败卡回执', async () => {
    const api = await fakeGitHub(platformTable())
    const host = await startHost(api.url, [
      { label: 'none', card: { kind: 'none' } },
      { label: 'open', card: { kind: 'open', prNumber: 19, headSha: HEAD_OK } },
      {
        label: 'notapproved',
        card: { kind: 'answered', prNumber: 20, headSha: HEAD_OK, optionIndex: 1 },
      },
      {
        label: 'cifail',
        card: { kind: 'answered', prNumber: 13, headSha: HEAD_FAIL, optionIndex: 0 },
      },
      {
        label: 'ciwait',
        card: { kind: 'answered', prNumber: 14, headSha: HEAD_WAIT, optionIndex: 0 },
      },
      {
        label: 'head',
        card: { kind: 'answered', prNumber: 15, headSha: HEAD_OLD, optionIndex: 0 },
      },
      {
        label: 'unmergeable',
        card: { kind: 'answered', prNumber: 16, headSha: HEAD_UNMERGE, optionIndex: 0 },
      },
      {
        label: 'merr',
        card: { kind: 'answered', prNumber: 17, headSha: HEAD_MERR, optionIndex: 0 },
      },
    ])
    try {
      // 1) 无确认卡：只读查合并状态取 PR 链接，拒绝合并
      const none = await runCli(['do-merge', '--pr', '18'], cliEnv(host, 'none'), host.repoDir)
      expectFailedReceipt(none, host, 'none', 18, ['没有找到确认卡'])
      expect(mergeCallsFor(api.requests, 18)).toHaveLength(0)

      // 2) 确认卡未答
      const open = await runCli(['do-merge', '--pr', '19'], cliEnv(host, 'open'), host.repoDir)
      expectFailedReceipt(open, host, 'open', 19, ['确认卡尚未作答', 'open'])
      expect(mergeCallsFor(api.requests, 19)).toHaveLength(0)

      // 3) 所选选项不是确认合并（选了「暂不合并」）
      const notApproved = await runCli(
        ['do-merge', '--pr', '20'],
        cliEnv(host, 'notapproved'),
        host.repoDir,
      )
      expectFailedReceipt(notApproved, host, 'notapproved', 20, [
        '不是「确认合并（推荐）」',
        '暂不合并',
      ])
      expect(mergeCallsFor(api.requests, 20)).toHaveLength(0)

      // 4) CI 变红：失败检查名写进原因
      const ciFail = await runCli(['do-merge', '--pr', '13'], cliEnv(host, 'cifail'), host.repoDir)
      expectFailedReceipt(ciFail, host, 'cifail', 13, ['CI 不通过', '失败检查：lint'])
      expect(mergeCallsFor(api.requests, 13)).toHaveLength(0)

      // 5) CI 仍在等待
      const ciWait = await runCli(['do-merge', '--pr', '14'], cliEnv(host, 'ciwait'), host.repoDir)
      expectFailedReceipt(ciWait, host, 'ciwait', 14, ['CI 尚未通过', '仍在等待：build'])
      expect(mergeCallsFor(api.requests, 14)).toHaveLength(0)

      // 6) head 变化：确认时 head 与平台当前 head 不一致
      const head = await runCli(['do-merge', '--pr', '15'], cliEnv(host, 'head'), host.repoDir)
      expectFailedReceipt(head, host, 'head', 15, ['head 提交已变化', HEAD_OLD, HEAD_NEW])
      expect(mergeCallsFor(api.requests, 15)).toHaveLength(0)

      // 7) 当前不可合并
      const unmergeable = await runCli(
        ['do-merge', '--pr', '16'],
        cliEnv(host, 'unmergeable'),
        host.repoDir,
      )
      expectFailedReceipt(unmergeable, host, 'unmergeable', 16, [
        '平台报告当前不可合并',
        '保护规则',
        'blocked',
      ])
      expect(mergeCallsFor(api.requests, 16)).toHaveLength(0)

      // 8) 平台合并接口报错：确实调用了合并接口，但报错归为合并失败卡（不静默、不自动重排）
      const mergeError = await runCli(
        ['do-merge', '--pr', '17'],
        cliEnv(host, 'merr'),
        host.repoDir,
      )
      expectFailedReceipt(mergeError, host, 'merr', 17, ['平台合并接口报错', '405'])
      expect(mergeCallsFor(api.requests, 17)).toHaveLength(1)
      expect(mergeError.stdout).not.toContain('已合并')
    } finally {
      await host.stop()
    }
  }, 120_000)
})
