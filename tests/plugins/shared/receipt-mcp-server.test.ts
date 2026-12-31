// @vitest-environment node
/** 打包后的独立 MCP server：真 Vite 子构建 + 真 stdio 子进程对话，防内联源码与协议契约漂移。 */
import { spawn } from 'node:child_process'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createInterface } from 'node:readline'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import {
  MCP_ENV_LEASE_ID,
  MCP_ENV_RUN_ID,
  MCP_ENV_STAGED_FILE,
  MCP_ENV_TOOLS,
  MCP_TOOL_NAMES,
  MCP_SERVER_NAME,
} from '@workbench/plugins-kit/mcp-tools'
import { REVIEW_SEVERITIES } from '@workbench/protocol/review'
import { build } from 'vite'
import { workspaceAliases } from '../../../scripts/build/workspace-aliases.mjs'

interface RpcResult {
  jsonrpc?: string
  id?: number | null
  result?: Record<string, unknown>
  error?: { code: number; message: string }
}

const dir = mkdtempSync(join(tmpdir(), 'wb-mcp-bundle-'))
const serverPath = join(dir, 'workbench-mcp-server.cjs')
const stagedPath = join(dir, 'nested', 'staged.json')

beforeAll(async () => {
  await build({
    configFile: false,
    logLevel: 'silent',
    resolve: { alias: [...workspaceAliases] },
    build: {
      ssr: join(process.cwd(), 'scripts/build/mcp-server-entry.mjs'),
      outDir: dir,
      emptyOutDir: false,
      target: 'node22',
      sourcemap: false,
      minify: false,
      rollupOptions: {
        external: (id) => id.startsWith('node:'),
        output: { format: 'cjs', entryFileNames: 'workbench-mcp-server.cjs' },
      },
    },
  })
}, 60_000)

afterAll(() => {
  rmSync(dir, { recursive: true, force: true })
})

/** 起打包后的 server 子进程，逐行发送 JSON-RPC，关闭 stdin 后收齐所有响应。 */
const conversation = async (
  requests: readonly unknown[],
  env: Record<string, string | undefined> = {},
  rawLines: readonly string[] = [],
): Promise<RpcResult[]> => {
  const mergedEnv: Record<string, string | undefined> = { ...process.env }
  // 子进程默认不继承宿主/测试运行器注入的托管会话变量，避免「非托管环境」用例被父进程环境污染。
  for (const key of [MCP_ENV_RUN_ID, MCP_ENV_LEASE_ID, MCP_ENV_TOOLS, MCP_ENV_STAGED_FILE]) {
    delete mergedEnv[key]
  }
  delete mergedEnv['WORKBENCH_MCP_TOOLS_OVERRIDE_FOR_TEST']
  for (const [key, value] of Object.entries(env)) {
    if (value === undefined) delete mergedEnv[key]
    else mergedEnv[key] = value
  }
  const child = spawn(process.execPath, [serverPath], {
    stdio: ['pipe', 'pipe', 'pipe'],
    env: mergedEnv,
  })
  const replies: RpcResult[] = []
  const reader = createInterface({ input: child.stdout })
  const done = new Promise<void>((resolve) => {
    reader.on('line', (line) => {
      replies.push(JSON.parse(line) as RpcResult)
    })
    child.on('close', () => resolve())
  })
  for (const line of rawLines) child.stdin.write(line + '\n')
  for (const request of requests) child.stdin.write(JSON.stringify(request) + '\n')
  child.stdin.end()
  await done
  return replies
}

const request = (id: number, method: string, params?: unknown): Record<string, unknown> => ({
  jsonrpc: '2.0',
  id,
  method,
  ...(params === undefined ? {} : { params }),
})

const managedEnv = (tools: readonly string[]): Record<string, string> => ({
  WORKBENCH_RUN_ID: 'run-1',
  WORKBENCH_LEASE_ID: 'run-1:1',
  WORKBENCH_MCP_TOOLS: tools.join(','),
  WORKBENCH_MCP_STAGED_FILE: stagedPath,
})

const textOf = (reply: RpcResult | undefined): string => {
  const content = reply?.result?.['content'] as Array<{ text: string }> | undefined
  return content?.[0]?.text ?? ''
}

describe('workbench-mcp-server 打包产物（stdio 集成）', () => {
  it('打包出单文件 CJS 且不残留拆包 chunk', () => {
    const code = readFileSync(serverPath, 'utf8')
    expect(code.length).toBeGreaterThan(10_000)
    expect(code).toContain('workbench-mcp-server')
    expect(code).not.toContain("from '@workbench/")
  })

  it('非托管环境（缺 WORKBENCH_RUN_ID / STAGED_FILE）：tools/list 为空、tools/call 回不可用', async () => {
    const replies = await conversation([
      request(1, 'initialize', { protocolVersion: '2025-06-18' }),
      request(2, 'tools/list'),
      request(3, 'tools/call', { name: 'create_notice', arguments: { text: 'x' } }),
      { jsonrpc: '2.0', method: 'notifications/initialized' },
    ])
    expect(replies).toHaveLength(3)
    expect(replies[0]?.result).toMatchObject({
      protocolVersion: '2025-06-18',
      serverInfo: { name: `${MCP_SERVER_NAME}-tools` },
    })
    expect(replies[1]?.result).toEqual({ tools: [] })
    expect(replies[2]?.result).toMatchObject({ isError: true })
    expect(textOf(replies[2])).toContain('不在工作台托管运行内')
  })

  it('托管环境：tools/list 只给本轮白名单内的工具，顺序固定且 description 非空', async () => {
    const replies = await conversation(
      [request(1, 'tools/list', {})],
      managedEnv(['create_notice', 'ask_user', 'not_a_tool', 'ask_user']),
    )
    const tools = (
      replies[0]?.result as {
        tools: Array<{
          name: string
          description: string
          annotations: { readOnlyHint: boolean; destructiveHint: boolean }
        }>
      }
    ).tools
    expect(tools.map((t) => t.name)).toEqual(['ask_user', 'create_notice'])
    expect(tools.every((t) => t.description.length > 10)).toBe(true)
    expect(tools.every((t) => t.annotations.readOnlyHint && !t.annotations.destructiveHint)).toBe(
      true,
    )
    expect(MCP_TOOL_NAMES.length).toBe(12)
  })

  it('tools/call 合法调用落暂存文件、跨进程读合并；非法调用回 isError 且不覆盖暂存', async () => {
    const replies = await conversation(
      [
        request(1, 'tools/call', { name: 'create_notice', arguments: { text: '第一条知会' } }),
        request(2, 'tools/call', { name: 'create_notice', arguments: { text: '' } }),
        request(3, 'tools/call', { name: 'spawn_tasks', arguments: { tasks: [{ subject: 'a' }] } }),
        request(4, 'tools/call', {
          name: 'pass_gate',
          arguments: { checks: [{ cmd: 'x', exitCode: 1 }] },
        }),
        request(5, 'tools/call', { name: 'pass_gate', arguments: { checks: [] } }),
        request(6, 'tools/call', { name: 'not_allowed', arguments: {} }),
        request(7, 'tools/call', { name: 'create_notice', arguments: 'not-an-object' }),
        request(8, 'tools/call', { name: 'create_notice' }),
        request(9, 'unknown/method', {}),
        request(10, 'ping'),
      ],
      managedEnv(['create_notice', 'spawn_tasks', 'pass_gate']),
    )
    expect(replies).toHaveLength(10)
    expect(replies[0]?.result).toMatchObject({ isError: false })
    expect(textOf(replies[0])).toContain('已暂存')
    expect(replies[1]?.result).toMatchObject({ isError: true })
    expect(textOf(replies[1])).toContain('notices')
    expect(replies[2]?.result).toMatchObject({ isError: false })
    expect(replies[3]?.result).toMatchObject({ isError: true })
    expect(textOf(replies[3])).toContain('exitCode')
    expect(replies[4]?.result).toMatchObject({ isError: true })
    expect(replies[5]?.result).toMatchObject({ isError: true })
    expect(textOf(replies[5])).toContain('不在本轮可用工具列表')
    expect(replies[6]?.result).toMatchObject({ isError: true })
    expect(textOf(replies[6])).toContain('JSON 对象')
    expect(replies[7]?.result).toMatchObject({ isError: true })
    expect(replies[8]?.error?.code).toBe(-32601)
    expect(replies[9]?.result).toEqual({})

    const staged = JSON.parse(readFileSync(stagedPath, 'utf8')) as Record<string, unknown>
    expect(staged['notices']).toEqual(['第一条知会'])
    expect(staged['spawn']).toEqual([{ subject: 'a' }])
    expect(staged['verdict']).toBeUndefined()
  })

  it('已有暂存损坏时不崩溃，回 isError 不写坏文件', async () => {
    const replies = await conversation(
      [request(1, 'tools/call', { name: 'create_notice', arguments: { text: 'ok' } })],
      { ...managedEnv(['create_notice']), WORKBENCH_MCP_STAGED_FILE: dir },
    )
    expect(replies[0]?.result).toMatchObject({ isError: true })
    expect(textOf(replies[0])).toContain('写入失败')
  })

  it('tools/list 中 findings.severity 枚举与 REVIEW_SEVERITIES 同源', async () => {
    const replies = await conversation([request(1, 'tools/list')], managedEnv([...MCP_TOOL_NAMES]))
    const tools = (
      replies[0]?.result as { tools: Array<{ name: string; inputSchema: Record<string, unknown> }> }
    ).tools
    expect(tools.map((t) => t.name)).toEqual([...MCP_TOOL_NAMES])
    const reportFindings = tools.find((t) => t.name === 'report_findings')
    expect(JSON.stringify(reportFindings?.inputSchema)).toContain('"severity"')
    const schemaText = JSON.stringify(reportFindings?.inputSchema)
    for (const sev of REVIEW_SEVERITIES) expect(schemaText).toContain(sev)
  })

  it('空行、非 JSON 行与非对象 JSON 行不产生响应也不崩溃；stdin 结束后退出码 0', async () => {
    const replies = await conversation([request(7, 'ping'), '123', 'null'], {}, [
      '',
      '   ',
      '{bad json',
    ])
    expect(replies).toEqual([{ jsonrpc: '2.0', id: 7, result: {} }])
  })
})
