// @vitest-environment node
import { spawn, type ChildProcess } from 'node:child_process'
import { cpSync, mkdirSync, mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { createWorkbench, type Workbench } from '@workbench/bundle-base'
import { decide } from '@workbench/kernel/decide'
import { nextWakeAt } from '@workbench/kernel/core/next-wake'
import { project } from '@workbench/kernel/scopes/project'
import { viewSpec } from '@workbench/kernel/scopes/view-spec'
import { openDatabase } from '@workbench/host-store/db'
import { createStore } from '@workbench/host-store/index'
import { createProcessRegistry, registryOwnerOf } from '@workbench/host/process-registry'
import { seedChannelIsolation } from '../support/channel-isolation'

const dirs: string[] = []
const children: ChildProcess[] = []
let workbench: Workbench | undefined

afterEach(async () => {
  await workbench?.shutdown()
  workbench = undefined
  for (const child of children.splice(0)) child.kill('SIGKILL')
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true })
})

const alive = (pid: number): boolean => {
  try {
    process.kill(pid, 0)
    return true
  } catch {
    return false
  }
}

describe('启动对账：复制库起隔离实例', () => {
  it('副本实例不终止、也不清理主数据目录登记的运行中进程', async () => {
    const root = mkdtempSync(path.join(tmpdir(), 'wb-copy-'))
    dirs.push(root)
    const mainDir = path.join(root, 'main')
    const copyDir = path.join(root, 'copy')
    mkdirSync(mainDir, { recursive: true })

    const sleeper = spawn(process.execPath, ['-e', 'setInterval(() => {}, 1000)'], {
      stdio: 'ignore',
    })
    children.push(sleeper)
    expect(sleeper.pid).toBeDefined()
    const pid = sleeper.pid as number

    const mainDb = openDatabase(path.join(mainDir, 'ai-workflow.db'))
    try {
      const store = createStore({
        db: mainDb,
        kernel: { decide, project, viewSpec, nextWakeAt },
      })
      store.ensureProjection()
      const future = new Date(Date.now() + 3_600_000).toISOString()
      mainDb
        .prepare(
          `INSERT INTO runs (id, status, lease_id, lease_until, deadline_at, created_at)
           VALUES (?, 'running', ?, ?, ?, ?)`,
        )
        .run('run-main', 'lease-main', future, future, new Date().toISOString())
      const registry = createProcessRegistry(mainDb, registryOwnerOf(mainDir))
      registry.begin('run-main', new Date().toISOString())
      registry.attachPid('run-main', pid)
    } finally {
      mainDb.close()
    }

    cpSync(mainDir, copyDir, { recursive: true })
    seedChannelIsolation(path.join(copyDir, 'ai-workflow.db'))
    workbench = await createWorkbench({
      dataDir: copyDir,
      publish: () => undefined,
      log: () => undefined,
    })

    expect(alive(pid)).toBe(true)
    const copyDb = openDatabase(path.join(copyDir, 'ai-workflow.db'))
    try {
      const rows = copyDb.prepare('SELECT run_id, pid, owner FROM process_registry').all()
      expect(rows).toEqual([{ run_id: 'run-main', pid, owner: registryOwnerOf(mainDir) }])
    } finally {
      copyDb.close()
    }
  }, 120_000)
})
