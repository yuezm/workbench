/** 宿主解析好回执工具启动配置，这里只拼注入形状：ACP 用 type+env 数组，dsh 必须用 transport+env 对象；工具不可用退回文本通道。 */
import type { SdkReceiptTool } from '@workbench/capabilities/types'
import { RECEIPT_TOOL_SERVER } from './receipt-tool'

export const acpReceiptServer = (tool: SdkReceiptTool): Record<string, unknown> => ({
  type: 'stdio',
  name: RECEIPT_TOOL_SERVER,
  command: tool.command,
  args: tool.args,
  env: tool.env,
})

export const dshReceiptServer = (tool: SdkReceiptTool): Record<string, unknown> => ({
  transport: 'stdio',
  name: RECEIPT_TOOL_SERVER,
  command: tool.command,
  args: tool.args,
  env: Object.fromEntries(tool.env.map((entry) => [entry.name, entry.value])),
})

export const receiptMcpServers = (tool?: SdkReceiptTool | null): Record<string, unknown>[] =>
  tool === undefined || tool === null ? [] : [acpReceiptServer(tool)]

export const dshReceiptMcpServers = (tool?: SdkReceiptTool | null): Record<string, unknown>[] =>
  tool === undefined || tool === null ? [] : [dshReceiptServer(tool)]
