/** 本机运行中 run→子进程登记，不是业务事实；投影重建不清理，启动时由 reconcile 对账。 */
import { realpathSync } from 'node:fs'
import path from 'node:path'
import type { DatabaseSync } from 'node:sqlite'

/** 一行登记：`pid` 为 NULL 表示进程还没起来（或执行器不需要子进程）；owner 是登记它的数据目录真路径。 */
export interface ProcessRegistryRow {
  runId: string
  pid: number | null
  startedAt: string
  owner: string | null
}

export interface ProcessRegistry {
  /** 本实例的数据目录真路径；对账只终止这个 owner 的登记。 */
  readonly owner: string
  begin(runId: string, startedAt: string): void
  attachPid(runId: string, pid: number): void
  remove(runId: string): void
  pidOf(runId: string): number | null
  list(): ProcessRegistryRow[]
  /** 清掉本 owner 与旧版本无 owner 的登记，返回清理行数；别的数据目录的行原样保留。 */
  clear(): number
}

interface RawRow {
  run_id: string
  pid: number | null
  started_at: string
  owner: string | null
}

/** 数据目录按真路径归一：同一目录的不同写法（相对路径、尾斜杠、软链接）得到同一个 owner。 */
export function registryOwnerOf(dataDir: string): string {
  const absolute = path.resolve(dataDir)
  try {
    return realpathSync.native(absolute)
  } catch {
    return absolute
  }
}

export function createProcessRegistry(db: DatabaseSync, owner = ''): ProcessRegistry {
  return {
    owner,
    begin(runId, startedAt) {
      db.prepare(
        `INSERT INTO process_registry (run_id, pid, started_at, owner) VALUES (?, NULL, ?, ?)
         ON CONFLICT(run_id) DO UPDATE SET pid = NULL, started_at = excluded.started_at, owner = excluded.owner`,
      ).run(runId, startedAt, owner)
    },
    attachPid(runId, pid) {
      db.prepare('UPDATE process_registry SET pid = ? WHERE run_id = ?').run(pid, runId)
    },
    remove(runId) {
      db.prepare('DELETE FROM process_registry WHERE run_id = ?').run(runId)
    },
    pidOf(runId) {
      const row = db.prepare('SELECT pid FROM process_registry WHERE run_id = ?').get(runId) as
        { pid: number | null } | undefined
      return row?.pid ?? null
    },
    list() {
      const rows = db
        .prepare(
          'SELECT run_id, pid, started_at, owner FROM process_registry ORDER BY started_at, run_id',
        )
        .all() as unknown as RawRow[]
      return rows.map((row) => ({
        runId: row.run_id,
        pid: row.pid,
        startedAt: row.started_at,
        owner: row.owner,
      }))
    },
    clear() {
      const result = db
        .prepare('DELETE FROM process_registry WHERE owner = ? OR owner IS NULL')
        .run(owner)
      return Number(result.changes)
    },
  }
}
