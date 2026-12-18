/** 事实日志只追加；seq 由 SQLite AUTOINCREMENT 按提交顺序分配，列名逐个写死。 */
import type { DatabaseSync } from 'node:sqlite'
import type { Actor, Fact, FactDraft, Seq } from '@workbench/kernel/core/types'

interface FactRow {
  seq: number
  type: string
  actor_json: string
  at: string
  cause: number | null
  hops: number | null
  payload: string
}

const toFact = (row: FactRow): Fact => ({
  seq: row.seq,
  type: row.type as Fact['type'],
  actor: JSON.parse(row.actor_json) as Actor,
  at: row.at,
  cause: row.cause ?? undefined,
  hops: row.hops ?? undefined,
  payload: JSON.parse(row.payload) as Fact['payload'],
})

const SELECT_COLUMNS = 'SELECT seq, type, actor_json, at, cause, hops, payload FROM facts'

export function lastSeq(db: DatabaseSync): Seq {
  const row = db.prepare('SELECT COALESCE(MAX(seq), 0) AS seq FROM facts').get() as unknown as {
    seq: number
  }
  return row.seq
}

/** 必须在调用方事务内与投影变更同批提交，返回顺序即 drafts 顺序。 */
export function appendFacts(db: DatabaseSync, drafts: readonly FactDraft[]): Fact[] {
  const insert = db.prepare(
    'INSERT INTO facts (type, actor_json, at, cause, hops, payload) VALUES (?, ?, ?, ?, ?, ?)',
  )
  return drafts.map((draft) => {
    const result = insert.run(
      draft.type,
      JSON.stringify(draft.actor),
      draft.at,
      draft.cause ?? null,
      draft.hops ?? null,
      JSON.stringify(draft.payload),
    )
    return { ...draft, seq: Number(result.lastInsertRowid) }
  })
}

export function allFacts(db: DatabaseSync): Fact[] {
  const rows = db.prepare(`${SELECT_COLUMNS} ORDER BY seq`).all() as unknown as FactRow[]
  return rows.map(toFact)
}

export function factsSince(db: DatabaseSync, seq: Seq): Fact[] {
  const rows = db
    .prepare(`${SELECT_COLUMNS} WHERE seq > ? ORDER BY seq`)
    .all(seq) as unknown as FactRow[]
  return rows.map(toFact)
}

export function factsBetween(db: DatabaseSync, firstSeq: Seq, count: number): Fact[] {
  if (count <= 0) return []
  const rows = db
    .prepare(`${SELECT_COLUMNS} WHERE seq >= ? AND seq < ? ORDER BY seq`)
    .all(firstSeq, firstSeq + count) as unknown as FactRow[]
  return rows.map(toFact)
}

export function factsCount(db: DatabaseSync): number {
  const row = db.prepare('SELECT COUNT(*) AS n FROM facts').get() as unknown as { n: number }
  return row.n
}
