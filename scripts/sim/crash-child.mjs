/** 写进程被父进程随机 SIGKILL，用于验证已确认写入不丢与重启自愈。 */
import { createLoader } from '../lib/ts-loader.mjs'

const [dbPath, seedArg] = process.argv.slice(2)
if (dbPath === undefined) throw new Error('用法：node scripts/sim/crash-child.mjs <dbPath> [seed]')

let state = Number(seedArg ?? 1) >>> 0
const rng = () => {
  state = (state + 0x6d2b79f5) >>> 0
  let t = state
  t = Math.imul(t ^ (t >>> 15), t | 1)
  t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296
}

const { load } = await createLoader()
const { openDatabase } = await load('/packages/host/store/src/db.ts')
const { createStore } = await load('/packages/host/store/src/index.ts')
const kernel = {
  decide: (await load('/packages/core/kernel/src/decide.ts')).decide,
  project: (await load('/packages/core/kernel/src/scopes/project.ts')).project,
  viewSpec: (await load('/packages/core/kernel/src/scopes/view-spec.ts')).viewSpec,
  nextWakeAt: (await load('/packages/core/kernel/src/core/next-wake.ts')).nextWakeAt,
}

const db = openDatabase(dbPath)
const store = createStore({ db, kernel, timezone: 'UTC' })
store.ensureProjection()
store.ensureBuiltinStages()

const send = (input) => {
  try {
    store.dispatch(input)
  } catch {
    // 崩溃仿真只关心「写进去的事实」；业务拒绝与主题无关
  }
}

const idOf = (table) => db.prepare(`SELECT id FROM ${table} ORDER BY id LIMIT 1`).get()?.id

send({
  type: 'runtime.create',
  commandId: 'c-rt',
  input: { name: '崩溃运行时', executorKey: 'command', command: 'echo' },
})
const runtimeId = idOf('runtimes')
send({ type: 'agent.create', commandId: 'c-ag', input: { name: '崩溃智能体', runtimeId } })
const agentId = idOf('agents')
send({
  type: 'workflow.create',
  commandId: 'c-wf',
  input: {
    name: '崩溃流程',
    stages: [
      { name: '待办', entryMode: 'none' },
      { name: '进行中', entryMode: 'agent', agentId },
    ],
  },
})

let counter = 0
for (;;) {
  counter += 1
  const workflowId = idOf('workflows')
  const taskId = db
    .prepare('SELECT id FROM tasks WHERE archived_at IS NULL ORDER BY id LIMIT 1')
    .get()?.id
  if (workflowId !== undefined && rng() < 0.5) {
    send({
      type: 'task.create',
      commandId: `c-t-${counter}`,
      input: { title: `崩溃任务 ${counter}`, workflowId },
    })
  } else if (taskId !== undefined) {
    send({ type: 'task.comment', commandId: `c-c-${counter}`, taskId, text: `第 ${counter} 条` })
  } else {
    send({ type: 'run.claim', runtimeId: idOf('runtimes'), capacity: 2 })
  }
  if (counter % 10 === 0) {
    process.stdout.write(`seq=${db.prepare('SELECT MAX(seq) AS seq FROM facts').get()?.seq ?? 0}\n`)
  }
  await new Promise((resolve) => setTimeout(resolve, 2))
}
