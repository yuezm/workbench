/** 库只存引用，正文写入数据目录供直接查看；路径只依赖 id，落盘失败不阻断运行。 */
import { createHash } from 'node:crypto'
import {
  existsSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  renameSync,
  rmSync,
  writeFileSync,
} from 'node:fs'
import path from 'node:path'
import type { RunEvent, RunRow } from '@workbench/protocol/entities'
import type { Receipt } from '@workbench/protocol/inputs'
import type { ReviewArtifact } from '@workbench/protocol/review'

export function reviewArtifactPath(root: string, threadId: string, runId: string): string {
  return path.join(root, 'threads', threadId, 'runs', runId, 'review.md')
}

export function runOutputPath(root: string, threadId: string, runId: string): string {
  return path.join(root, 'threads', threadId, 'runs', runId, 'output.md')
}

function writeAtomic(target: string, text: string): boolean {
  const temp = `${target}.tmp`
  try {
    mkdirSync(path.dirname(target), { recursive: true })
    writeFileSync(temp, text, 'utf8')
    renameSync(temp, target)
    return true
  } catch {
    try {
      rmSync(temp, { force: true })
    } catch {
      // 清理失败也不影响运行（文件本来就不存在或已被移走）
    }
    return false
  }
}

export function writeReviewArtifact(
  root: string,
  threadId: string,
  runId: string,
  text: string,
): ReviewArtifact | null {
  const target = reviewArtifactPath(root, threadId, runId)
  if (!writeAtomic(target, text)) return null
  return {
    path: target,
    sha256: createHash('sha256').update(text, 'utf8').digest('hex'),
    bytes: Buffer.byteLength(text, 'utf8'),
  }
}

/** 失败不抛错：索引仍给出路径，读取方按「未落盘」处理。 */
export function writeRunOutput(
  root: string,
  threadId: string,
  runId: string,
  text: string,
): boolean {
  return writeAtomic(runOutputPath(root, threadId, runId), text)
}

/**
 * 把一份文档写进项目的 `docs/`（「提升为文档」出口）。
 *
 * 与 `writeReviewArtifact` 的区别：这里失败**必须抛错**——这是用户显式点的动作，
 * 悄悄失败比报错更糟。目标目录不存在时递归创建；同样走临时文件 + rename。
 */
export function writeProjectDoc(dir: string, fileName: string, text: string): string {
  const target = path.join(dir, fileName)
  const temp = `${target}.tmp`
  try {
    mkdirSync(dir, { recursive: true })
    writeFileSync(temp, text, 'utf8')
    renameSync(temp, target)
    return target
  } catch (error) {
    try {
      rmSync(temp, { force: true })
    } catch {
      // 清理失败不影响错误上抛
    }
    throw error
  }
}

export function withReviewArtifact(
  root: string | undefined,
  run: Pick<RunRow, 'id' | 'threadId'>,
  receipt: Receipt,
): Receipt {
  if (root === undefined || run.threadId === null) return receipt
  const hasFindings = (receipt.findings?.length ?? 0) > 0
  if (!hasFindings && receipt.verdict === undefined) return receipt
  const artifact = writeReviewArtifact(root, run.threadId, run.id, receipt.output ?? '')
  return artifact === null ? receipt : { ...receipt, artifact }
}

/** 必须在 run.receipt 前调用：索引只列终态 run，文件要与终态同批可见。 */
export function withRunArtifacts(
  root: string | undefined,
  run: Pick<RunRow, 'id' | 'threadId' | 'purpose'>,
  receipt: Receipt,
): Receipt {
  if (root === undefined || run.threadId === null) return receipt
  if (run.purpose === 'stage') {
    const output = (receipt.output ?? '').trim()
    // 无错误正文时退到 errorCode，避免任务索引里的 output.md 成为死链接。
    const reason = (receipt.error ?? '').trim() !== '' ? receipt.error : receipt.errorCode
    const body =
      output !== ''
        ? (receipt.output as string)
        : reason === undefined || reason === null || reason.trim() === ''
          ? ''
          : `# 错误\n\n${reason}\n`
    if (body !== '') writeRunOutput(root, run.threadId, run.id, body)
  }
  return withReviewArtifact(root, run, receipt)
}

/** 名称只影响可读性，缺失留 null，不影响落盘。 */
export interface RunArchiveLabels {
  taskId: string | null
  taskTitle: string | null
  stageId: string | null
  stageName: string | null
  agentId: string | null
  agentName: string | null
}

export type ArchiveRun = Pick<
  RunRow,
  | 'id'
  | 'threadId'
  | 'taskId'
  | 'stageId'
  | 'agentId'
  | 'purpose'
  | 'turn'
  | 'status'
  | 'executorKey'
  | 'startedAt'
  | 'endedAt'
  | 'createdAt'
  | 'durationMs'
  | 'exitCode'
  | 'errorCode'
  | 'error'
  | 'sessionId'
  | 'usage'
>

export interface RunArchiveMeta extends RunArchiveLabels {
  schemaVersion: number
  runId: string
  threadId: string
  purpose: string
  turn: number
  status: string
  executorKey: string
  createdAt: string
  startedAt: string | null
  endedAt: string | null
  durationMs: number | null
  exitCode: number | null
  errorCode: string | null
  error: string | null
  sessionId: string | null
  usage: unknown
  frames: { total: number; thinking: number; text: number; toolCall: number; toolResult: number }
  files: string[]
}

export const RUN_ARCHIVE_SCHEMA_VERSION = 1

export function runDirPath(root: string, threadId: string, runId: string): string {
  return path.join(root, 'threads', threadId, 'runs', runId)
}

export function runPromptPath(root: string, threadId: string, runId: string): string {
  return path.join(runDirPath(root, threadId, runId), 'prompt.md')
}

export function runTranscriptPath(root: string, threadId: string, runId: string): string {
  return path.join(runDirPath(root, threadId, runId), 'transcript.jsonl')
}

export function runMetaPath(root: string, threadId: string, runId: string): string {
  return path.join(runDirPath(root, threadId, runId), 'meta.json')
}

export function threadIndexPath(root: string, threadId: string): string {
  return path.join(root, 'threads', threadId, 'index.md')
}

/** 表头只给人看，不参与执行；模型读的是后面的原文。 */
function renderPromptDoc(
  run: Pick<ArchiveRun, 'id' | 'turn'>,
  labels: RunArchiveLabels,
  prompt: string,
  at: string,
): string {
  const head = [
    '<!-- 本轮派发信息（宿主写入，修改不影响执行）',
    `runId: ${run.id}`,
    `turn: ${run.turn}`,
    `任务: ${labels.taskTitle ?? '-'} <${labels.taskId ?? '-'}>`,
    `阶段: ${labels.stageName ?? '-'} <${labels.stageId ?? '-'}>`,
    `智能体: ${labels.agentName ?? '-'} <${labels.agentId ?? '-'}>`,
    `派发时间: ${at}`,
    '-->',
    '',
  ].join('\n')
  return head + (prompt.endsWith('\n') ? prompt : `${prompt}\n`)
}

/** 只归档挂线程的 stage run：这份提示词是排障时最先要看的输入。 */
export function writeRunPrompt(
  root: string | undefined,
  run: Pick<ArchiveRun, 'id' | 'threadId' | 'purpose' | 'turn'>,
  labels: RunArchiveLabels,
  prompt: string,
  at: string,
): boolean {
  if (root === undefined || run.threadId === null || run.purpose !== 'stage') return false
  if (prompt.trim() === '') return false
  return writeAtomic(
    runPromptPath(root, run.threadId, run.id),
    renderPromptDoc(run, labels, prompt, at),
  )
}

export function renderTranscript(frames: readonly RunEvent[]): string {
  if (frames.length === 0) return ''
  return `${frames.map((frame) => JSON.stringify(frame)).join('\n')}\n`
}

export function summarizeFrames(frames: readonly RunEvent[]): RunArchiveMeta['frames'] {
  const summary = { total: frames.length, thinking: 0, text: 0, toolCall: 0, toolResult: 0 }
  for (const frame of frames) {
    if (frame.type === 'thinking') summary.thinking += 1
    else if (frame.type === 'text') summary.text += 1
    else if (frame.type === 'tool_call') summary.toolCall += 1
    else if (frame.type === 'tool_result') summary.toolResult += 1
  }
  return summary
}

/** 状态以回执为准：投影行可能尚未被终态事实刷新。 */
export function buildRunMeta(
  run: ArchiveRun,
  labels: RunArchiveLabels,
  frames: readonly RunEvent[],
  receipt: Pick<
    Receipt,
    'status' | 'sessionId' | 'usage' | 'exitCode' | 'errorCode' | 'error' | 'durationMs'
  >,
  at: string,
  files: readonly string[],
): RunArchiveMeta {
  return {
    schemaVersion: RUN_ARCHIVE_SCHEMA_VERSION,
    runId: run.id,
    threadId: run.threadId ?? '',
    ...labels,
    purpose: run.purpose,
    turn: run.turn,
    status: receipt.status,
    executorKey: run.executorKey,
    createdAt: run.createdAt,
    startedAt: run.startedAt,
    endedAt: run.endedAt ?? at,
    durationMs: receipt.durationMs ?? run.durationMs,
    exitCode: receipt.exitCode ?? run.exitCode,
    errorCode: receipt.errorCode ?? run.errorCode,
    error: receipt.error ?? run.error,
    sessionId: receipt.sessionId ?? run.sessionId,
    usage: receipt.usage ?? run.usage,
    frames: summarizeFrames(frames),
    files: [...files],
  }
}

/** 进程在终态归档前被杀时只剩 prompt.md；回填最小元信息，避免索引漏轮。 */
export function recoverRunMeta(threadId: string, dir: string): RunArchiveMeta | undefined {
  let head: string
  try {
    head = readFileSync(path.join(dir, 'prompt.md'), 'utf8').slice(0, 2_000)
  } catch {
    return undefined
  }
  const field = (name: string): string | null => {
    const match = new RegExp(`^${name}: (.*)$`, 'm').exec(head)
    return match === null ? null : match[1].trim()
  }
  const tagged = (value: string | null): { name: string | null; id: string | null } => {
    if (value === null) return { name: null, id: null }
    const match = /^(.*?)\s*<([^<>]*)>$/.exec(value)
    const name = (match === null ? value : match[1]).trim()
    const id = (match === null ? '' : match[2]).trim()
    return {
      name: name === '' || name === '-' ? null : name,
      id: id === '' || id === '-' ? null : id,
    }
  }
  const runId = field('runId')
  if (runId === null) return undefined
  const turn = Number(field('turn') ?? '')
  const task = tagged(field('任务'))
  const stage = tagged(field('阶段'))
  const agent = tagged(field('智能体'))
  const files = RUN_ARCHIVE_FILES.filter((file) => existsSync(path.join(dir, file)))
  return {
    schemaVersion: RUN_ARCHIVE_SCHEMA_VERSION,
    runId,
    threadId,
    taskId: task.id,
    taskTitle: task.name,
    stageId: stage.id,
    stageName: stage.name,
    agentId: agent.id,
    agentName: agent.name,
    purpose: 'stage',
    turn: Number.isFinite(turn) && turn > 0 ? turn : 0,
    status: 'unknown',
    executorKey: 'unknown',
    createdAt: field('派发时间') ?? '',
    startedAt: null,
    endedAt: null,
    durationMs: null,
    exitCode: null,
    errorCode: null,
    error: null,
    sessionId: null,
    usage: null,
    frames: { total: 0, thinking: 0, text: 0, toolCall: 0, toolResult: 0 },
    files,
  }
}

/** 坏文件与缺失都回落到 prompt.md，索引不能因归档失败漏轮。 */
export function readRunMetas(root: string, threadId: string): RunArchiveMeta[] {
  const dir = path.join(root, 'threads', threadId, 'runs')
  let entries: string[]
  try {
    entries = readdirSync(dir)
  } catch {
    return []
  }
  const metas: RunArchiveMeta[] = []
  for (const entry of entries) {
    const file = path.join(dir, entry, 'meta.json')
    const archived = existsSync(file) ? readRunMeta(file) : undefined
    const meta = archived ?? recoverRunMeta(threadId, path.join(dir, entry))
    if (meta !== undefined) metas.push(meta)
  }
  return metas.sort((left, right) =>
    (left.startedAt ?? left.createdAt).localeCompare(right.startedAt ?? right.createdAt),
  )
}

/** 表格单元格：竖线与换行会破坏 Markdown 表格，统一转义。 */
function cell(value: string | null | undefined): string {
  const text = value === null || value === undefined || value.trim() === '' ? '-' : value.trim()
  return text.replace(/\|/g, '\\|').replace(/\r?\n/g, ' ')
}

function stamp(value: string | null): string {
  if (value === null || value.length < 16) return '-'
  return `${value.slice(5, 10)} ${value.slice(11, 16)}`
}

function elapsed(ms: number | null): string {
  if (ms === null || !Number.isFinite(ms) || ms < 0) return '-'
  if (ms < 1000) return `${Math.round(ms)}ms`
  if (ms < 60_000) return `${(ms / 1000).toFixed(1)}s`
  return `${Math.floor(ms / 60_000)}m${String(Math.floor((ms % 60_000) / 1000)).padStart(2, '0')}s`
}

export function renderThreadIndex(threadId: string, metas: readonly RunArchiveMeta[]): string {
  const lines = [
    `# 线程执行索引`,
    '',
    `- 线程：\`${threadId}\``,
    `- 每个 run 一个目录：\`runs/<runId>/\`，内含 \`prompt.md\`（派发提示词）、`,
    '  `transcript.jsonl`（全帧流水，含 thinking 帧）、`output.md`（本轮正文）、`review.md`（评审报告，若有）、`meta.json`（元数据）。',
    '- 表里只链 `output.md`；其余文件按 `runId` 进目录看。`·review` = 该轮落过评审报告。',
    '- 本表由宿主在每次 run 终态时重建；时间列为 UTC。',
    '',
    '| # | 时间 | 阶段 | 任务 | 轮次 | 状态 | 用时 | runId | 产出 |',
    '| - | ---- | ---- | ---- | ---- | ---- | ---- | ----- | ---- |',
  ]
  metas.forEach((meta, index) => {
    const links = meta.files
      .filter((file) => INDEX_LINKED_FILES.includes(file))
      .map((file) => `[\`${file}\`](runs/${meta.runId}/${file})`)
    const review = meta.files.includes('review.md') ? '·review' : ''
    const body = [...links, review].filter((part) => part !== '').join(' ') || '-'
    lines.push(
      `| ${index + 1} | ${stamp(meta.startedAt ?? meta.createdAt)} | ${cell(meta.stageName)} | ${cell(meta.taskTitle)} | ` +
        `${meta.turn} | ${meta.status} | ${elapsed(meta.durationMs)} | \`${meta.runId}\` | ${body} |`,
    )
  })
  if (metas.length === 0) lines.push('| - | - | 还没有终态 run | - | - | - | - | - | - |')
  return `${lines.join('\n')}\n`
}

export function writeThreadIndex(root: string, threadId: string): boolean {
  return writeAtomic(
    threadIndexPath(root, threadId),
    renderThreadIndex(threadId, readRunMetas(root, threadId)),
  )
}

const RUN_ARCHIVE_FILES = ['prompt.md', 'transcript.jsonl', 'output.md', 'review.md'] as const

const INDEX_LINKED_FILES: readonly string[] = ['output.md']

function readTextOrNull(target: string): string | null {
  try {
    return readFileSync(target, 'utf8')
  } catch {
    return null
  }
}

function readRunMeta(target: string): RunArchiveMeta | undefined {
  try {
    const parsed = JSON.parse(readFileSync(target, 'utf8')) as RunArchiveMeta
    return typeof parsed?.runId === 'string' ? parsed : undefined
  } catch {
    return undefined
  }
}

/** 只拼 text 帧；坏行只跳过该行，不能让一行损坏废掉整轮正文。 */
function textFromTranscript(target: string): string {
  let raw: string
  try {
    raw = readFileSync(target, 'utf8')
  } catch {
    return ''
  }
  const parts: string[] = []
  for (const line of raw.split('\n')) {
    const trimmed = line.trim()
    if (trimmed === '') continue
    try {
      const frame = JSON.parse(trimmed) as { type?: unknown; text?: unknown }
      if (frame.type === 'text' && typeof frame.text === 'string') parts.push(frame.text)
    } catch {
      // 坏行跳过
    }
  }
  return parts.join('')
}

export function backfillRunOutputs(root: string | undefined): number {
  if (root === undefined) return 0
  const threadsDir = path.join(root, 'threads')
  let threads: string[]
  try {
    threads = readdirSync(threadsDir)
  } catch {
    return 0
  }
  let filled = 0
  for (const threadId of threads) {
    let runIds: string[]
    try {
      runIds = readdirSync(path.join(threadsDir, threadId, 'runs'))
    } catch {
      continue
    }
    let indexDirty = false
    for (const runId of runIds) {
      const dir = runDirPath(root, threadId, runId)
      const meta = readRunMeta(runMetaPath(root, threadId, runId))
      let touched = false
      if (!existsSync(runOutputPath(root, threadId, runId))) {
        const text = textFromTranscript(runTranscriptPath(root, threadId, runId))
        const reason = (meta?.error ?? '').trim() !== '' ? meta?.error : meta?.errorCode
        const body =
          text.trim() !== ''
            ? text
            : reason === undefined || reason === null || reason.trim() === ''
              ? ''
              : `# 错误\n\n${reason}\n`
        if (body !== '' && writeRunOutput(root, threadId, runId, body)) {
          filled += 1
          touched = true
        }
      }
      if (meta !== undefined) {
        const actual = RUN_ARCHIVE_FILES.filter((file) => existsSync(path.join(dir, file)))
        if (actual.join(',') !== meta.files.join(',')) {
          meta.files = actual
          writeAtomic(runMetaPath(root, threadId, runId), `${JSON.stringify(meta, null, 2)}\n`)
          touched = true
        }
      }
      if (touched) indexDirty = true
    }
    const rendered = renderThreadIndex(threadId, readRunMetas(root, threadId))
    if (indexDirty || readTextOrNull(threadIndexPath(root, threadId)) !== rendered) {
      writeThreadIndex(root, threadId)
    }
  }
  return filled
}

export interface RunArchiveInput {
  run: ArchiveRun
  labels: RunArchiveLabels
  frames: readonly RunEvent[]
  receipt: Receipt
  /** 终态落盘时刻（ISO）；`runs.endedAt` 还没被投影刷到时用它兜底 */
  at: string
}

/** 必须先写 output/review 再归档：files 只列已存在文件，顺序反了会漏报。 */
export function archiveRunTerminal(root: string | undefined, input: RunArchiveInput): void {
  const { run, labels, frames, receipt, at } = input
  if (root === undefined || run.threadId === null || run.purpose !== 'stage') return
  const threadId = run.threadId
  const files: string[] = []
  if (existsSync(runPromptPath(root, threadId, run.id))) files.push('prompt.md')
  const transcript = renderTranscript(frames)
  if (transcript !== '' && writeAtomic(runTranscriptPath(root, threadId, run.id), transcript))
    files.push('transcript.jsonl')
  if (existsSync(runOutputPath(root, threadId, run.id))) files.push('output.md')
  if (existsSync(reviewArtifactPath(root, threadId, run.id))) files.push('review.md')
  const meta = buildRunMeta(run, labels, frames, receipt, at, files)
  writeAtomic(runMetaPath(root, threadId, run.id), `${JSON.stringify(meta, null, 2)}\n`)
  writeThreadIndex(root, threadId)
}
