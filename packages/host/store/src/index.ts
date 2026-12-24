/** 每次写入在同一事务内追加事实、应用投影并更新元信息；只依赖内核契约，重建是唯一例外。 */
import { randomUUID } from 'node:crypto'
import { rmSync } from 'node:fs'
import path from 'node:path'
import type { DatabaseSync } from 'node:sqlite'
import type { Input } from '@workbench/protocol/inputs'
import type { ViewId, ViewParams, ViewResult } from '@workbench/protocol/views'
import type {
  Environment,
  Fact,
  Id,
  IdKind,
  Iso,
  KernelPort,
  Limits,
  Seq,
} from '@workbench/kernel/core/types'
import { validateInput } from '@workbench/protocol/validate'
import type { ReviewReport } from '@workbench/protocol/review'
import { findReportForExport } from '@workbench/kernel/scopes/review'
import { withTx } from './schema'
import { lastSeq, appendFacts, factsBetween, factsCount, factsSince } from './facts'
import { createProjectionWriter, type ProjectionWrite } from './projection-apply'
import { backfillBuiltinStages, type BuiltinBackfillResult } from './builtin-stages'
import {
  currentProjectionFormat,
  ensureProjection,
  rebuildProjection,
  writeProjectionMeta,
} from './projection'
import { SeqConflictError, StoreError } from './errors'
import { loadView, queryView } from './views'

export { StoreError } from './errors'
export type { StoreErrorCode } from './errors'

/** 默认限制的唯一来源是 `kernel/core/limits`；此处 re-export 保持消费方入口不变。 */
import { DEFAULT_LIMITS } from '@workbench/kernel/core/limits'

export { DEFAULT_LIMITS }

export interface StoreOptions {
  db: DatabaseSync
  kernel: KernelPort
  now?: () => Iso
  newId?: () => Id
  timezone?: string
  limits?: Limits
  artifactsRoot?: string | null
}

export interface DispatchResult {
  facts: Fact[]
}

export interface EnsureProjectionResult {
  rebuilt: boolean
}

export interface Store {
  dispatch(input: unknown): DispatchResult
  query<T extends ViewId>(view: T, params?: ViewParams<T>): ViewResult<T>
  findExportReport(taskId: Id, reportId?: string): ReviewReport | undefined
  ensureProjection(): EnsureProjectionResult
  ensureBuiltinStages(): BuiltinBackfillResult
  rebuild(): void
  factsSince(seq: Seq): Fact[]
  factsCount(): number
  commandFacts(commandId: string): Fact[] | null
  rememberCommand(commandId: string, facts: readonly Fact[]): void
  nextWakeAt(now: Iso): Iso | null
}

const systemTimezone = (): string => Intl.DateTimeFormat().resolvedOptions().timeZone

/**
 * 装配 store：`db` 必须已建好 schema（`openDatabase` + `SCHEMA_SQL`）。
 *
 * 启动对账是调用方的事：装配根在开始 dispatch 前先调用一次 `ensureProjection()`
 * （SPEC-host 启动顺序：校验投影指纹 → 重建 → 再接收命令）。dispatch 自己不对账，
 * 只保证「追加事实 + 应用变更 + 写元信息」这一段的原子性。
 */
export function createStore(options: StoreOptions): Store {
  const { db, kernel } = options
  const now = options.now ?? (() => new Date().toISOString())
  const newId = options.newId ?? (() => randomUUID())
  const timezone = options.timezone ?? systemTimezone()
  const limits = options.limits ?? DEFAULT_LIMITS
  const artifactsRoot = options.artifactsRoot ?? null

  const environment = (): Environment => ({
    timezone,
    limits,
    nextId: (_kind: IdKind) => newId(),
  })

  /** 只有命令带 commandId；宿主内部输入靠租约/回执哈希保持幂等。 */
  const commandIdOf = (input: Input): string | null => {
    const value = (input as { commandId?: unknown }).commandId
    return typeof value === 'string' && value !== '' ? value : null
  }

  /** 区间不连续（编排命令混多次提交）时只按零事实回放。 */
  const readCommandFacts = (commandId: string): Fact[] | null => {
    const row = db
      .prepare('SELECT first_seq, fact_count FROM commands WHERE command_id = ?')
      .get(commandId) as unknown as { first_seq: number; fact_count: number } | undefined
    return row === undefined ? null : factsBetween(db, row.first_seq, row.fact_count)
  }

  /** 仅连续事实可按 seq 回放；不连续只记已处理，首次记录优先。 */
  const writeCommand = (commandId: string, facts: readonly Fact[], at: Iso): void => {
    const first = facts[0]?.seq
    const contiguous =
      first !== undefined && facts.every((fact, index) => fact.seq === first + index)
    db.prepare(
      'INSERT OR IGNORE INTO commands (command_id, first_seq, fact_count, at) VALUES (?, ?, ?, ?)',
    ).run(commandId, contiguous ? first : 0, contiguous ? facts.length : 0, at)
  }

  const attemptDispatch = (command: Input, commandId: string | null): DispatchResult => {
    const view = loadView(db, kernel.viewSpec(command), artifactsRoot)
    const decision = kernel.decide(view, command, now(), environment())
    if (decision.reject) throw new StoreError(decision.reject.code, decision.reject.message)
    if (decision.facts.length === 0) {
      // 零事实命令也要记幂等（重复提交仍返回空事实，不重复决策）
      if (commandId !== null) withTx(db, () => writeCommand(commandId, [], now()))
      return { facts: [] }
    }

    const writer = createProjectionWriter(db)
    return withTx(db, () => {
      // 阶段行有自引用外键：同批可能先写指向后插入行，延到 COMMIT 再校验。
      db.exec('PRAGMA defer_foreign_keys = ON')
      // 视图装载之后、事务开始之前可能有别的写者提交了事实：seq 不等就放弃本次尝试。
      if (lastSeq(db) !== view.seq) throw new SeqConflictError()
      const facts = appendFacts(db, decision.facts)
      const writes: ProjectionWrite[] = []
      for (const fact of facts) {
        for (const change of kernel.project(fact)) writes.push({ change, at: fact.at })
      }
      writer.applyAll(writes)
      writeProjectionMeta(db, currentProjectionFormat(), facts[facts.length - 1].seq)
      if (commandId !== null) writeCommand(commandId, facts, facts[facts.length - 1].at)
      return { facts }
    })
  }

  /** 线程删除后清掉磁盘归档，否则留下无主的记录；清理失败不改变命令结果。 */
  const dropThreadArtifacts = (facts: readonly Fact[]): void => {
    if (artifactsRoot === null) return
    for (const fact of facts) {
      if (fact.type !== 'thread.removed') continue
      const threadId = (fact.payload as { thread: { id: string } }).thread.id
      try {
        rmSync(path.join(artifactsRoot, 'threads', threadId), { recursive: true, force: true })
      } catch {
        // 目录不存在或被占用：删除结果不受影响
      }
    }
  }

  const dispatch = (input: unknown): DispatchResult => {
    const validated = validateInput(input)
    if (!validated.ok) throw new StoreError('invalid_input', validated.message)
    const commandId = commandIdOf(validated.input)
    if (commandId !== null) {
      const replay = readCommandFacts(commandId)
      if (replay !== null) {
        dropThreadArtifacts(replay)
        return { facts: replay }
      }
    }
    try {
      const result = attemptDispatch(validated.input, commandId)
      dropThreadArtifacts(result.facts)
      return result
    } catch (error) {
      if (!(error instanceof SeqConflictError)) throw error
      try {
        const result = attemptDispatch(validated.input, commandId)
        dropThreadArtifacts(result.facts)
        return result
      } catch (retryError) {
        if (retryError instanceof SeqConflictError) {
          throw new StoreError('conflict', '事实日志序号冲突，请重试')
        }
        throw retryError
      }
    }
  }

  const query = <T extends ViewId>(view: T, params?: ViewParams<T>): ViewResult<T> =>
    queryView(db, view, params) as ViewResult<T>

  return {
    dispatch,
    query,
    findExportReport: (taskId, reportId) =>
      findReportForExport(
        loadView(
          db,
          kernel.viewSpec({ type: 'review.export', commandId: '', taskId }),
          artifactsRoot,
        ),
        taskId,
        reportId,
      ),
    ensureProjection: () => ensureProjection(db, kernel),
    ensureBuiltinStages: () => backfillBuiltinStages(db, kernel, newId, now),
    rebuild: () => rebuildProjection(db, kernel),
    factsSince: (seq) => factsSince(db, seq),
    factsCount: () => factsCount(db),
    commandFacts: (commandId) => readCommandFacts(commandId),
    rememberCommand: (commandId, facts) => {
      withTx(db, () => writeCommand(commandId, facts, now()))
    },
    nextWakeAt: (at) => {
      if (!kernel.nextWakeAt) return null
      const view = loadView(db, kernel.viewSpec({ type: 'clock.tick' }), artifactsRoot)
      return kernel.nextWakeAt(view, at, environment())
    },
  }
}
