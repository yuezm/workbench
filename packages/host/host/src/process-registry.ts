/** 本机运行中 run→子进程登记，不是业务事实；投影重建不清理，启动时由 reconcile 对账。 */
import type { DatabaseSync } from 'node:sqlite'

/** 一行登记：`pid` 为 NULL 表示进程还没起来（或执行器不需要子进程）。 */
export interface ProcessRegistryRow {
  runId: string
  pid: number | null
  startedAt: string
}

export interface ProcessRegistry {
  begin(runId: string, startedAt: string): void
  attachPid(runId: string, pid: number): void
  remove(runId: string): void
  pidOf(runId: string): number | null
  list(): ProcessRegistryRow[]
  clear(): void
}

interface RawRow {
  run_id: string
  pid: number | null
  started_at: string
}

export function createProcessRegistry(db: DatabaseSync): ProcessRegistry {
  return {
    begin(runId, startedAt) {
      db.prepare(
        `INSERT INTO process_registry (run_id, pid, started_at) VALUES (?, NULL, ?)
         ON CONFLICT(run_id) DO UPDATE SET pid = NULL, started_at = excluded.started_at`,
      ).run(runId, startedAt)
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
        .prepare('SELECT run_id, pid, started_at FROM process_registry ORDER BY started_at, run_id')
        .all() as unknown as RawRow[]
      return rows.map((row) => ({ runId: row.run_id, pid: row.pid, startedAt: row.started_at }))
    },
    clear() {
      db.prepare('DELETE FROM process_registry').run()
    },
  }
}
