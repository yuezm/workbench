/** 只读 dsh 会话日志里的 approval 事件供审计：自动放行不写库、不进事件流；任何读取/解析失败降级为空数组，不影响任务详情。 */
import { readdirSync, statSync } from 'node:fs'
import { readFile } from 'node:fs/promises'
import path from 'node:path'
import { zstdDecompressSync } from 'node:zlib'
import type { RunApproval } from '@workbench/protocol/views'

const LOG_FILE = 'session.v4.jsonl.zstd'
const ZSTD_MAGIC = [0x28, 0xb5, 0x2f, 0xfd] as const
/** 文件过大就放弃：审计视图不值得为超大日志占内存。 */
const MAX_FILE_BYTES = 32 * 1024 * 1024
/** 解压上限防止坏帧或异常输入拖垮宿主内存。 */
const MAX_DECODED_BYTES = 64 * 1024 * 1024
export const MAX_APPROVALS = 50
/** 理由是模型自由文本，展示只取前 500 字。 */
const MAX_REASON_CHARS = 500

/** 必须按 zstd 帧边界逐帧解：魔数可能是压缩数据巧合，且 Node 22/24 对尾部多帧解压语义不同，会退化成 O(n²)。坏帧即停保留已解帧。 */
function frameLengths(raw: Buffer): number[] {
  const lengths: number[] = []
  let pos = 0
  while (pos + 4 <= raw.length) {
    if (
      raw[pos] !== ZSTD_MAGIC[0] ||
      raw[pos + 1] !== ZSTD_MAGIC[1] ||
      raw[pos + 2] !== ZSTD_MAGIC[2] ||
      raw[pos + 3] !== ZSTD_MAGIC[3]
    ) {
      break
    }
    let p = pos + 4
    if (p >= raw.length) break
    const descriptor = raw[p]
    p += 1
    const fcsFlag = descriptor >> 6
    const singleSegment = (descriptor >> 5) & 1
    const hasChecksum = (descriptor >> 2) & 1
    const dictIdFlag = descriptor & 3
    if (!singleSegment) p += 1 // window descriptor
    p += [0, 1, 2, 4][dictIdFlag] // dictionary id
    const fcsSize = fcsFlag === 0 ? (singleSegment ? 1 : 0) : [0, 2, 4, 8][fcsFlag]
    p += fcsSize
    if (p > raw.length) break
    let ok = true
    for (;;) {
      if (p + 3 > raw.length) {
        ok = false
        break
      }
      const header = raw[p] | (raw[p + 1] << 8) | (raw[p + 2] << 16)
      p += 3
      const lastBlock = header & 1
      const blockType = (header >> 1) & 3
      const blockSize = header >> 3
      if (blockType === 3) {
        ok = false // reserved：不是合法帧
        break
      }
      p += blockType === 1 ? 1 : blockSize // RLE 固定 1 字节，其余按 blockSize
      if (p > raw.length) {
        ok = false
        break
      }
      if (lastBlock) break
    }
    if (!ok) break
    if (hasChecksum) p += 4
    if (p > raw.length) break
    lengths.push(p - pos)
    pos = p
  }
  return lengths
}

/** 逐帧单解以跨 Node 版本一致；坏帧跳过，解压总量超过 MAX_DECODED_BYTES 时提前停止并返回已解部分。 */
export function decodeSessionLog(raw: Buffer): string {
  if (raw.length === 0) return ''
  const chunks: Buffer[] = []
  let decoded = 0
  let offset = 0
  for (const length of frameLengths(raw)) {
    try {
      const out = zstdDecompressSync(raw.subarray(offset, offset + length))
      decoded += out.length
      if (decoded > MAX_DECODED_BYTES) break
      chunks.push(out)
    } catch {
      // 单个坏帧跳过，不影响其它完整帧。
    }
    offset += length
  }
  return Buffer.concat(chunks).toString('utf8')
}

interface RawApprovalRecord {
  type?: unknown
  time?: unknown
  data?: unknown
}

const text = (value: unknown): string => (typeof value === 'string' ? value : '')

/** asked 建条目、decided 补结果；只有 decided 没有 asked 的记录缺工具与理由，直接跳过。 */
export function parseApprovals(text_: string): RunApproval[] {
  const byId = new Map<string, RunApproval>()
  for (const line of text_.split('\n')) {
    if (!line.includes('"approval/')) continue
    let record: RawApprovalRecord
    try {
      record = JSON.parse(line) as RawApprovalRecord
    } catch {
      continue
    }
    if (typeof record !== 'object' || record === null) continue
    const data = record.data as Record<string, unknown> | undefined
    if (typeof data !== 'object' || data === null) continue
    const id = text(data.id)
    if (id === '') continue
    if (record.type === 'approval/asked') {
      const time =
        typeof record.time === 'number' && Number.isFinite(record.time) ? record.time : null
      byId.set(id, {
        id,
        at: time === null ? '' : new Date(time).toISOString(),
        tool: text(data.toolName),
        callId: text(data.callId) === '' ? null : text(data.callId),
        reason: text(data.reason).trim().slice(0, MAX_REASON_CHARS),
        outcome: null,
      })
      continue
    }
    if (record.type === 'approval/decided') {
      const asked = byId.get(id)
      if (asked === undefined) continue
      byId.set(id, { ...asked, outcome: text(data.outcome) === '' ? null : text(data.outcome) })
    }
  }
  return [...byId.values()]
    .sort((a, b) => a.at.localeCompare(b.at) || a.id.localeCompare(b.id))
    .slice(0, MAX_APPROVALS)
}

export function locateSessionLog(root: string, sessionId: string): string | null {
  if (sessionId === '') return null
  let entries: string[]
  try {
    entries = readdirSync(root, { withFileTypes: true })
      .filter((entry) => entry.isDirectory())
      .map((entry) => entry.name)
  } catch {
    return null
  }
  for (const slot of entries) {
    const candidate = path.join(root, slot, sessionId, LOG_FILE)
    try {
      if (statSync(candidate).isFile()) return candidate
    } catch {
      // 该槽没有这个会话：继续找下一个。
    }
  }
  return null
}

/** 无会话或读取失败返回空数组；读盘解压保持异步，因为每个 run. 事实到来时都会重取，同步会卡住 IPC。 */
export async function readRunApprovals(
  root: string,
  sessionId: string | null,
): Promise<RunApproval[]> {
  if (sessionId === null) return []
  const file = locateSessionLog(root, sessionId)
  if (file === null) return []
  try {
    if (statSync(file).size > MAX_FILE_BYTES) return []
    return parseApprovals(decodeSessionLog(await readFile(file)))
  } catch {
    return []
  }
}
