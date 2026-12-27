/** 插件不能读文件系统，宿主解析 MCP 回执工具启动配置；缺少脚本或显式 =0 时退回纯文本。 */
import { existsSync } from 'node:fs'
import { join } from 'node:path'
import type { SdkReceiptTool } from '@workbench/capabilities/types'

/** 仅显式 =0 时关闭 MCP 工具注入与全局注册，其余值都启用。 */
export const RECEIPT_TOOL_ENV_KEY = 'WORKBENCH_RECEIPT_TOOL'
/** 产物未与脚本同目录时可直接指定 server 脚本。 */
export const RECEIPT_TOOL_SERVER_ENV_KEY = 'WORKBENCH_RECEIPT_TOOL_SERVER'

export interface ResolveReceiptToolOptions {
  env?: NodeJS.ProcessEnv
  mainDir?: string
  exists?: (path: string) => boolean
  command?: string
}

export const resolveReceiptTool = (
  options: ResolveReceiptToolOptions = {},
): SdkReceiptTool | null => {
  const env = options.env ?? process.env
  if (env[RECEIPT_TOOL_ENV_KEY] === '0') return null
  const exists = options.exists ?? existsSync
  const candidates = [
    env[RECEIPT_TOOL_SERVER_ENV_KEY],
    options.mainDir === undefined ? undefined : join(options.mainDir, 'workbench-mcp-server.cjs'),
  ].filter((path): path is string => typeof path === 'string' && path !== '')
  const script = candidates.find((path) => exists(path))
  if (script === undefined) return null
  return {
    command: options.command ?? process.execPath,
    args: [script],
    env: [],
  }
}
