/**
 * MCP server 启动配置拼装（纯函数）：
 * - 全局配置 / dsh 帧 / ACP / Claude --mcp-config 四种入口统一用 MCP_SERVER_NAME；
 * - 只把本轮回执上下文变量（WORKBENCH_RUN_ID / LEASE_ID / MCP_TOOLS / MCP_STAGED_FILE）透给 MCP 子进程。
 */
import type { SdkReceiptTool } from '@workbench/capabilities/types'
import {
  MCP_ENV_LEASE_ID,
  MCP_ENV_RUN_ID,
  MCP_ENV_STAGED_FILE,
  MCP_ENV_TOOLS,
  MCP_SERVER_NAME,
} from './mcp-tools'

const CONTEXT_ENV_KEYS = [
  MCP_ENV_RUN_ID,
  MCP_ENV_LEASE_ID,
  MCP_ENV_TOOLS,
  MCP_ENV_STAGED_FILE,
] as const

/** 从执行器收到的 turn.env 提取本轮上下文（白名单过滤，不把其它业务 env 透给 MCP server）。 */
export function mcpContextEnv(turnEnv: Record<string, string> | undefined): Record<string, string> {
  const out: Record<string, string> = {}
  if (turnEnv === undefined) return out
  for (const key of CONTEXT_ENV_KEYS) {
    const value = turnEnv[key]
    if (typeof value === 'string' && value !== '') out[key] = value
  }
  return out
}

export const acpReceiptServer = (
  tool: SdkReceiptTool,
  turnEnv?: Record<string, string>,
): Record<string, unknown> => {
  const extra = Object.entries(mcpContextEnv(turnEnv)).map(([name, value]) => ({ name, value }))
  return {
    type: 'stdio',
    name: MCP_SERVER_NAME,
    command: tool.command,
    args: tool.args,
    env: [...tool.env, ...extra],
  }
}

export const dshReceiptServer = (
  tool: SdkReceiptTool,
  turnEnv?: Record<string, string>,
): Record<string, unknown> => ({
  transport: 'stdio',
  name: MCP_SERVER_NAME,
  command: tool.command,
  args: tool.args,
  env: {
    ...Object.fromEntries(tool.env.map((entry) => [entry.name, entry.value])),
    ...mcpContextEnv(turnEnv),
  },
})

export const receiptMcpServers = (
  tool?: SdkReceiptTool | null,
  turnEnv?: Record<string, string>,
): Record<string, unknown>[] =>
  tool === undefined || tool === null ? [] : [acpReceiptServer(tool, turnEnv)]

export const dshReceiptMcpServers = (
  tool?: SdkReceiptTool | null,
  turnEnv?: Record<string, string>,
): Record<string, unknown>[] =>
  tool === undefined || tool === null ? [] : [dshReceiptServer(tool, turnEnv)]

/** Claude Code --mcp-config 参数值：直接传 JSON 字符串，不落临时文件；上下文 env 写在 server.env。 */
export const claudeMcpConfigJson = (
  tool: SdkReceiptTool,
  mcpEnv?: Record<string, string>,
): string => {
  const env = mcpContextEnv(mcpEnv)
  return JSON.stringify({
    mcpServers: {
      [MCP_SERVER_NAME]: {
        type: 'stdio',
        command: tool.command,
        args: tool.args,
        ...(Object.keys(env).length > 0 ? { env } : {}),
      },
    },
  })
}
