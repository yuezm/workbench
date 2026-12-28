/**
 * 全局 MCP server 注册托管（写 ~/.claude.json 与 ~/.codex/config.toml）：
 * - 全局配置只声明启动命令与脚本路径，env 留空；runId/工具白名单经子进程环境变量下发，避免并发串单；
 * - 只改 workbench 这一个 key / section，其余字段、注释与顺序原样保留；
 * - 环境变量 WORKBENCH_GLOBAL_MCP=0 关闭写入；任何写失败只记日志不阻断服务启动。
 */
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { dirname, join } from 'node:path'
import { MCP_SERVER_NAME } from '@workbench/plugins-kit/mcp-tools'
import type { SdkReceiptTool } from '@workbench/capabilities/types'

export const GLOBAL_MCP_ENV_KEY = 'WORKBENCH_GLOBAL_MCP'

export interface GlobalMcpFs {
  exists(path: string): boolean
  read(path: string): string | null
  write(path: string, content: string): void
}

export const nodeGlobalMcpFs: GlobalMcpFs = {
  exists: (path) => existsSync(path),
  read: (path) => {
    try {
      return readFileSync(path, 'utf8')
    } catch {
      return null
    }
  },
  write: (path, content) => {
    mkdirSync(dirname(path), { recursive: true })
    const tmp = `${path}.${process.pid}.tmp`
    writeFileSync(tmp, content, 'utf8')
    renameSync(tmp, path)
  },
}

export interface GlobalMcpRegisterOptions {
  env?: NodeJS.ProcessEnv
  home?: string
  fs?: GlobalMcpFs
  log?: (line: string) => void
}

export interface GlobalMcpEntry {
  command: string
  args: string[]
}

const tomlString = (value: string): string => JSON.stringify(value)

const sectionEndRe = /^\s*\[/m

/** 找到 [mcp_servers.workbench] 段的 [start, end) 范围；找不到返回 null。 */
function findTomlSection(text: string, header: string): [number, number] | null {
  const escaped = header.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  const re = new RegExp(`^\\s*\\[\\s*${escaped}\\s*\\][^\\r\\n]*(?:\\r?\\n|$)`, 'm')
  const match = re.exec(text)
  if (match === null || match.index === undefined) return null
  const start = match.index
  const bodyStart = start + match[0].length
  const rest = text.slice(bodyStart)
  const next = sectionEndRe.exec(rest)
  const end = next !== null && next.index !== undefined ? bodyStart + next.index : text.length
  return [start, end]
}

/** 纯函数：把 workbench 段写进 Codex TOML 文本，保留其它所有内容与注释。 */
export function withCodexMcpServer(tomlText: string, entry: GlobalMcpEntry): string {
  const block = [
    '[mcp_servers.workbench]',
    `command = ${tomlString(entry.command)}`,
    `args = [${entry.args.map((arg) => tomlString(arg)).join(', ')}]`,
    '',
  ].join('\n')
  const span = findTomlSection(tomlText, 'mcp_servers.workbench')
  if (span !== null) {
    const [start, end] = span
    const before = tomlText.slice(0, start).replace(/\n{3,}$/, '\n\n')
    const after = tomlText.slice(end).replace(/^\n+/, before === '' ? '' : '\n')
    return before + block + (after === '' ? '' : after.startsWith('\n') ? after : `\n${after}`)
  }
  const base = tomlText.trimEnd()
  return (base === '' ? '' : `${base}\n\n`) + block
}

/** 纯函数：把 workbench server 合并进 ~/.claude.json 文本，不动其它 mcpServers 与字段。 */
export function withClaudeMcpServer(jsonText: string | null, entry: GlobalMcpEntry): string {
  let parsed: Record<string, unknown> = {}
  if (jsonText !== null && jsonText.trim() !== '') {
    try {
      const value = JSON.parse(jsonText) as Record<string, unknown> | null
      if (value !== null && typeof value === 'object' && !Array.isArray(value)) parsed = value
    } catch {
      // 非合法 JSON 时不覆盖用户文件（可能正在编辑），由调用方判断跳过写回。
      return jsonText
    }
  }
  const currentServers =
    typeof parsed.mcpServers === 'object' &&
    parsed.mcpServers !== null &&
    !Array.isArray(parsed.mcpServers)
      ? (parsed.mcpServers as Record<string, unknown>)
      : {}
  parsed.mcpServers = {
    ...currentServers,
    [MCP_SERVER_NAME]: {
      type: 'stdio',
      command: entry.command,
      args: entry.args,
    },
  }
  return `${JSON.stringify(parsed, null, 2)}\n`
}

export function ensureGlobalMcpServers(
  tool: Pick<SdkReceiptTool, 'command' | 'args'> | null,
  options: GlobalMcpRegisterOptions = {},
): void {
  const env = options.env ?? process.env
  if (env[GLOBAL_MCP_ENV_KEY] === '0') return
  if (tool === null || tool.args.length === 0) return
  const fs = options.fs ?? nodeGlobalMcpFs
  // 优先用调用方传入 env 的 home，避免测试/多实例传了自定义 env 却写到真实用户目录。
  const home = options.home ?? (env['USERPROFILE']?.trim() || env['HOME']?.trim() || homedir())
  const log = options.log ?? (() => undefined)
  const entry: GlobalMcpEntry = { command: tool.command, args: tool.args }

  const claudePath = join(home, '.claude.json')
  try {
    const existing = fs.exists(claudePath) ? fs.read(claudePath) : null
    const next = withClaudeMcpServer(existing, entry)
    if (next !== null && next !== existing) fs.write(claudePath, next)
  } catch (error) {
    log(`[mcp] 写 ~/.claude.json 失败：${error instanceof Error ? error.message : String(error)}`)
  }

  const codexDir = join(home, '.codex')
  const codexPath = join(codexDir, 'config.toml')
  try {
    const existing = fs.exists(codexPath) ? (fs.read(codexPath) ?? '') : ''
    const next = withCodexMcpServer(existing, entry)
    if (next !== existing) fs.write(codexPath, next)
  } catch (error) {
    log(
      `[mcp] 写 ~/.codex/config.toml 失败：${error instanceof Error ? error.message : String(error)}`,
    )
  }
}
