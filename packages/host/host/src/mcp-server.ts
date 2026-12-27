/**
 * Workbench MCP server 核心（由打包器打成独立 stdio 单文件，不在执行器插件内运行）：
 * - 只暴露本轮环境变量允许的工具；非 workbench 托管进程（缺 runId / stagedFile）暴露空列表；
 * - 参数先按本轮白名单放行，再交 stagedToolInput 做完整业务校验；失败回 isError 供模型当场修正；
 * - 校验通过后合并写入本轮暂存文件（原子写），不直接调用内核、不改事实日志；
 * - 读取逻辑（宿主在 run 正常结束时读）也在此提供，供 Vite 一并打进服务端产物。
 */
import { mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { dirname } from 'node:path'
import {
  MCP_ENV_RUN_ID,
  MCP_ENV_STAGED_FILE,
  MCP_ENV_TOOLS,
  MCP_SERVER_NAME,
  STAGED_RECEIPT_NOTE,
  listMcpToolDefinitions,
  mergeToolReceiptBlock,
  parseMcpToolNames,
  parseStagedBlock,
  stagedToolInput,
} from '@workbench/plugins-kit/mcp-tools'
import type { ReceiptBlock } from '@workbench/plugins-kit/receipt-fields'

const DEFAULT_PROTOCOL_VERSION = '2024-11-05'

export interface McpServerIO {
  env: Record<string, string | undefined>
  writeLine(line: string): void
  readText(path: string): string | null
  writeTextAtomic(path: string, content: string): void
}

/** 生产环境的默认 node:fs 适配。 */
export const defaultMcpFileOps = {
  readText(path: string): string | null {
    try {
      return readFileSync(path, 'utf8')
    } catch {
      return null
    }
  },
  writeTextAtomic(path: string, content: string): void {
    mkdirSync(dirname(path), { recursive: true })
    const tmp = `${path}.${process.pid}.tmp`
    writeFileSync(tmp, content, 'utf8')
    renameSync(tmp, path)
  },
  removeFile(path: string): void {
    rmSync(path, { force: true })
  },
}

export const createNodeMcpServerIO = (
  env: Record<string, string | undefined>,
  writeLine: (line: string) => void,
): McpServerIO => ({
  env,
  writeLine,
  readText: defaultMcpFileOps.readText,
  writeTextAtomic: defaultMcpFileOps.writeTextAtomic,
})

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value)

const toolTextResult = (text: string, isError: boolean): Record<string, unknown> => ({
  content: [{ type: 'text', text }],
  isError,
})

/** 单次请求处理（纯函数 + 经 io 读写暂存文件，返回需要回写的 JSON-RPC 消息或 null）。 */
export function handleMcpMessage(
  message: unknown,
  io: McpServerIO,
): Record<string, unknown> | null {
  if (!isRecord(message)) return null
  const id = message.id
  const isNotification = id === undefined || id === null
  const method = typeof message.method === 'string' ? message.method : ''

  switch (method) {
    case 'initialize': {
      if (isNotification) return null
      const params = isRecord(message.params) ? message.params : {}
      const version =
        typeof params.protocolVersion === 'string'
          ? params.protocolVersion
          : DEFAULT_PROTOCOL_VERSION
      return {
        jsonrpc: '2.0',
        id,
        result: {
          protocolVersion: version,
          capabilities: { tools: {} },
          serverInfo: { name: `${MCP_SERVER_NAME}-tools`, version: '1.0.0' },
        },
      }
    }
    case 'ping':
      return isNotification ? null : { jsonrpc: '2.0', id, result: {} }
    case 'tools/list': {
      if (isNotification) return null
      const runId = (io.env[MCP_ENV_RUN_ID] ?? '').trim()
      const stagedFile = (io.env[MCP_ENV_STAGED_FILE] ?? '').trim()
      const tools =
        runId === '' || stagedFile === ''
          ? []
          : listMcpToolDefinitions(parseMcpToolNames(io.env[MCP_ENV_TOOLS]))
      return { jsonrpc: '2.0', id, result: { tools } }
    }
    case 'tools/call': {
      if (isNotification) return null
      const runId = (io.env[MCP_ENV_RUN_ID] ?? '').trim()
      const stagedFile = (io.env[MCP_ENV_STAGED_FILE] ?? '').trim()
      const params = isRecord(message.params) ? message.params : {}
      const name = typeof params.name === 'string' ? params.name : ''
      if (runId === '' || stagedFile === '') {
        return {
          jsonrpc: '2.0',
          id,
          result: toolTextResult('当前会话不在工作台托管运行内，工具不可用。', true),
        }
      }
      const allowed = parseMcpToolNames(io.env[MCP_ENV_TOOLS])
      if (!allowed.includes(name as (typeof allowed)[number])) {
        return {
          jsonrpc: '2.0',
          id,
          result: toolTextResult(`工具 ${name} 不在本轮可用工具列表中。`, true),
        }
      }
      const args = params.arguments === undefined ? {} : params.arguments
      if (!isRecord(args)) {
        return {
          jsonrpc: '2.0',
          id,
          result: toolTextResult('参数必须是 JSON 对象。', true),
        }
      }
      const parsed = stagedToolInput(name, args)
      if (parsed.block === null || parsed.dropped.length > 0) {
        const reasons = parsed.dropped.map((drop) => drop.reason).join('\n- ')
        const text = '参数未通过校验，本次未写入，请修正后重调：\n- ' + reasons
        return { jsonrpc: '2.0', id, result: toolTextResult(text, true) }
      }

      const existingText = io.readText(stagedFile)
      let existing: ReceiptBlock = {}
      if (existingText !== null && existingText.trim() !== '') {
        try {
          existing = parseStagedBlock(JSON.parse(existingText)) ?? {}
        } catch {
          existing = {}
        }
      }
      const merged = mergeToolReceiptBlock(existing, name as (typeof allowed)[number], parsed.block)
      try {
        io.writeTextAtomic(stagedFile, JSON.stringify(merged))
      } catch (error) {
        const detail = error instanceof Error ? error.message : String(error)
        return {
          jsonrpc: '2.0',
          id,
          result: toolTextResult(`暂存回执写入失败：${detail}。请稍后重试本调用。`, true),
        }
      }
      return {
        jsonrpc: '2.0',
        id,
        result: toolTextResult(`${STAGED_RECEIPT_NOTE}（工具：${name}）`, false),
      }
    }
    default:
      return isNotification
        ? null
        : {
            jsonrpc: '2.0',
            id,
            error: { code: -32601, message: `未实现的方法：${method}` },
          }
  }
}

/** 宿主侧在 run 正常结束时读取并清理本轮暂存回执；文件不存在或损坏返回 null。 */
export function readAndClearStagedReceipt(
  path: string,
  removeFile: (path: string) => void = defaultMcpFileOps.removeFile,
  readFile: (path: string) => string | null = defaultMcpFileOps.readText,
): ReceiptBlock | null {
  const text = readFile(path)
  if (text === null) return null
  removeFile(path)
  if (text.trim() === '') return null
  try {
    return parseStagedBlock(JSON.parse(text))
  } catch {
    return null
  }
}
