#!/usr/bin/env node
/**
 * Workbench stdio MCP server 进程入口（由 vite.server.config.mts 打包成 out/server/workbench-mcp-server.cjs）。
 * 所有业务逻辑在 @workbench/host/mcp-server，随源码打包内联，无手抄 schema 镜像。
 */
import readline from 'node:readline'
import { createNodeMcpServerIO, handleMcpMessage } from '../../packages/host/host/src/mcp-server.ts'

const io = createNodeMcpServerIO(process.env, (line) => {
  process.stdout.write(`${line}\n`)
})

const rl = readline.createInterface({ input: process.stdin })
rl.on('line', (line) => {
  const text = line.trim()
  if (text === '') return
  let message
  try {
    message = JSON.parse(text)
  } catch {
    return
  }
  try {
    const reply = handleMcpMessage(message, io)
    if (reply !== null) io.writeLine(JSON.stringify(reply))
  } catch (error) {
    if (message && message.id !== undefined && message.id !== null) {
      io.writeLine(
        JSON.stringify({
          jsonrpc: '2.0',
          id: message.id,
          error: { code: -32603, message: error instanceof Error ? error.message : '内部错误' },
        }),
      )
    }
  }
})
rl.on('close', () => process.exit(0))
