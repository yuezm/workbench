// @vitest-environment node
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import {
  createNodeMcpServerIO,
  defaultMcpFileOps,
  handleMcpMessage,
  readAndClearStagedReceipt,
} from '@workbench/host/mcp-server'
import type { McpServerIO } from '@workbench/host/mcp-server'

const tempDirs: string[] = []
afterEach(() => {
  for (const dir of tempDirs.splice(0)) rmSync(dir, { recursive: true, force: true })
})
const makeTempDir = (): string => {
  const dir = mkdtempSync(join(tmpdir(), 'wb-mcp-unit-'))
  tempDirs.push(dir)
  return dir
}

const fakeIo = (
  env: Record<string, string | undefined> = {},
  overrides: Partial<McpServerIO> = {},
) => {
  const files = new Map<string, string>()
  const io: McpServerIO = {
    env,
    writeLine: () => undefined,
    readText: (path) => files.get(path) ?? null,
    writeTextAtomic: (path, content) => {
      files.set(path, content)
    },
    ...overrides,
  }
  return { io, files }
}

const envOf = (tools: string): Record<string, string> => ({
  WORKBENCH_RUN_ID: 'run-1',
  WORKBENCH_MCP_STAGED_FILE: '/tmp/staged.json',
  WORKBENCH_MCP_TOOLS: tools,
})

const textOf = (res: Record<string, unknown> | null): string => {
  const result = res?.['result'] as { content?: Array<{ text: string }> } | undefined
  return result?.content?.[0]?.text ?? ''
}

describe('defaultMcpFileOps 与 createNodeMcpServerIO', () => {
  it('原子写自动建目录，readText 读取存在/不存在文件，removeFile 幂等删除', () => {
    const dir = makeTempDir()
    const file = join(dir, 'a', 'b', 'staged.json')
    expect(defaultMcpFileOps.readText(file)).toBeNull()
    defaultMcpFileOps.writeTextAtomic(file, '{"notices":["hi"]}')
    expect(defaultMcpFileOps.readText(file)).toBe('{"notices":["hi"]}')
    defaultMcpFileOps.writeTextAtomic(file, '{"notices":["again"]}')
    expect(defaultMcpFileOps.readText(file)).toBe('{"notices":["again"]}')
    defaultMcpFileOps.removeFile(file)
    expect(defaultMcpFileOps.readText(file)).toBeNull()
    expect(() => defaultMcpFileOps.removeFile(file)).not.toThrow()
  })

  it('createNodeMcpServerIO 透传 env/writeLine 与默认读写实现', () => {
    const lines: string[] = []
    const io = createNodeMcpServerIO({ A: '1' }, (line) => lines.push(line))
    expect(io.env).toEqual({ A: '1' })
    expect(io.readText).toBe(defaultMcpFileOps.readText)
    expect(io.writeTextAtomic).toBe(defaultMcpFileOps.writeTextAtomic)
    io.writeLine('x')
    expect(lines).toEqual(['x'])
  })
})

describe('handleMcpMessage 协议分支（单元）', () => {
  it('非对象消息与通知（id 缺省 / null）一律不回包', () => {
    const { io } = fakeIo()
    expect(handleMcpMessage(null, io)).toBeNull()
    expect(handleMcpMessage('str', io)).toBeNull()
    expect(handleMcpMessage([], io)).toBeNull()
    for (const method of ['initialize', 'ping', 'tools/list', 'tools/call', 'other/method']) {
      expect(handleMcpMessage({ method }, io)).toBeNull()
      expect(handleMcpMessage({ method, id: null }, io)).toBeNull()
    }
    expect(handleMcpMessage({ method: 'notifications/initialized' }, io)).toBeNull()
  })

  it('initialize：指定协议版本原样回，未指定或 params 非对象用默认版本，method 非字符串走未知方法', () => {
    const { io } = fakeIo()
    const r1 = handleMcpMessage(
      { id: 'a', method: 'initialize', params: { protocolVersion: '2025-03-26' } },
      io,
    ) as unknown as { id: string; result: { protocolVersion: string } }
    expect(r1.result.protocolVersion).toBe('2025-03-26')
    expect(r1['id']).toBe('a')
    const r2 = handleMcpMessage({ id: 2, method: 'initialize', params: 'bad' }, io) as {
      result: { protocolVersion: string }
    }
    expect(r2.result.protocolVersion).toBe('2024-11-05')
    const r3 = handleMcpMessage({ id: 3, method: 'initialize' }, io) as {
      result: { protocolVersion: string }
    }
    expect(r3.result.protocolVersion).toBe('2024-11-05')
    const unknown = handleMcpMessage({ id: 4, method: 123 }, io) as {
      error: { code: number; message: string }
    }
    expect(unknown.error.code).toBe(-32601)
    expect(unknown.error.message).toContain('未实现的方法')
  })

  it('tools/list：runId 或 stagedFile 任一空白即空列表，否则按白名单给工具', () => {
    const runOnly = fakeIo({ WORKBENCH_RUN_ID: 'r' }).io
    const fileOnly = fakeIo({ WORKBENCH_MCP_STAGED_FILE: '/x' }).io
    const wsOnly = fakeIo({ WORKBENCH_RUN_ID: '  ', WORKBENCH_MCP_STAGED_FILE: '/x' }).io
    for (const io of [runOnly, fileOnly, wsOnly, fakeIo().io]) {
      const res = handleMcpMessage({ id: 1, method: 'tools/list' }, io) as {
        result: { tools: unknown[] }
      }
      expect(res.result.tools).toEqual([])
    }
    const full = handleMcpMessage(
      { id: 2, method: 'tools/list' },
      fakeIo(envOf('ask_user,emit_event')).io,
    ) as { result: { tools: Array<{ name: string }> } }
    expect(full.result.tools.map((t) => t.name)).toEqual(['ask_user', 'emit_event'])
  })

  it('tools/call 错误分支：未托管、未授权、params 非对象、name 非字符串、参数非对象、业务校验失败', () => {
    const noRun = handleMcpMessage(
      { id: 1, method: 'tools/call', params: { name: 'ask_user', arguments: {} } },
      fakeIo({ WORKBENCH_MCP_STAGED_FILE: '/x', WORKBENCH_RUN_ID: ' ' }).io,
    )
    expect(noRun?.['result']).toMatchObject({ isError: true })

    const base = envOf('ask_user')
    const call = (params?: unknown, env = base): Record<string, unknown> | null =>
      handleMcpMessage({ id: 9, method: 'tools/call', params }, fakeIo(env).io)

    expect(textOf(call({ name: 'create_notice', arguments: { text: 'a' } }))).toContain(
      '不在本轮可用工具列表',
    )
    expect(textOf(call(undefined))).toContain('不在本轮可用工具列表')
    expect(textOf(call({ name: 42 }))).toContain('不在本轮可用工具列表')
    expect(textOf(call({ name: 'ask_user', arguments: [1] }))).toContain('参数必须是 JSON 对象')
    expect(textOf(call({ name: 'ask_user', arguments: { title: 'q' } }))).toContain(
      '参数未通过校验',
    )
    expect(textOf(call({ name: 'ask_user', arguments: { title: '', options: [] } }))).toContain(
      'ask',
    )
  })

  it('tools/call 暂存合并：已有合法文件叠加、已有损坏 JSON 或空文件或非法块时重置为 {}', () => {
    const { io, files } = fakeIo(envOf('create_notice'))
    const res1 = handleMcpMessage(
      { id: 1, method: 'tools/call', params: { name: 'create_notice', arguments: { text: '一' } } },
      io,
    )
    expect(res1?.['result']).toMatchObject({ isError: false })
    handleMcpMessage(
      { id: 2, method: 'tools/call', params: { name: 'create_notice', arguments: { text: '二' } } },
      io,
    )
    expect(JSON.parse(files.get('/tmp/staged.json') ?? '{}')['notices']).toEqual(['一', '二'])

    files.set('/tmp/staged.json', '')
    handleMcpMessage(
      { id: 3, method: 'tools/call', params: { name: 'create_notice', arguments: { text: '三' } } },
      io,
    )
    expect(JSON.parse(files.get('/tmp/staged.json') ?? '{}')['notices']).toEqual(['三'])

    files.set('/tmp/staged.json', '{broken')
    handleMcpMessage(
      { id: 4, method: 'tools/call', params: { name: 'create_notice', arguments: { text: '四' } } },
      io,
    )
    expect(JSON.parse(files.get('/tmp/staged.json') ?? '{}')['notices']).toEqual(['四'])

    files.set('/tmp/staged.json', JSON.stringify({ notices: [123] }))
    handleMcpMessage(
      { id: 5, method: 'tools/call', params: { name: 'create_notice', arguments: { text: '五' } } },
      io,
    )
    expect(JSON.parse(files.get('/tmp/staged.json') ?? '{}')['notices']).toEqual(['五'])
  })

  it('tools/call 写盘抛错：Error 实例与非 Error 都回 isError 含原因', () => {
    for (const err of [new Error('磁盘满'), 'string-fail']) {
      const io = fakeIo(envOf('create_notice'), {
        writeTextAtomic: () => {
          throw err
        },
      }).io
      const res = handleMcpMessage(
        {
          id: 1,
          method: 'tools/call',
          params: { name: 'create_notice', arguments: { text: 'x' } },
        },
        io,
      )
      expect(res?.['result']).toMatchObject({ isError: true })
      expect(textOf(res)).toContain('暂存回执写入失败')
    }
  })
})

describe('readAndClearStagedReceipt', () => {
  it('读到非空文本：先删文件再解析，合法回块、损坏回 null；空文件也删除；不存在不调用 remove', () => {
    const dir = makeTempDir()
    const file = join(dir, 's.json')

    writeFileSync(file, '{"notices":["ok"]}', 'utf8')
    expect(readAndClearStagedReceipt(file)).toEqual({ notices: ['ok'] })
    expect(defaultMcpFileOps.readText(file)).toBeNull()

    defaultMcpFileOps.writeTextAtomic(file, '{bad')
    expect(readAndClearStagedReceipt(file)).toBeNull()
    expect(defaultMcpFileOps.readText(file)).toBeNull()

    defaultMcpFileOps.writeTextAtomic(file, '   ')
    expect(readAndClearStagedReceipt(file)).toBeNull()
    expect(defaultMcpFileOps.readText(file)).toBeNull()

    // 缺省 removeFile 参数分支：不传第二参、只传第三参验证 readFile 注入 + 默认删除
    defaultMcpFileOps.writeTextAtomic(file, '{"notices":["keep"]}')
    expect(readAndClearStagedReceipt(file, undefined)).toEqual({ notices: ['keep'] })

    // 不存在的文件（默认 remove 不执行）：只注入 readFile 返回 null
    let removed = 0
    const res = readAndClearStagedReceipt(
      file,
      () => {
        removed += 1
      },
      () => null,
    )
    expect(res).toBeNull()
    expect(removed).toBe(0)
  })
})

describe('handleMcpMessage 补充空值分支', () => {
  it('带 id 的 ping 回 {}', () => {
    const res = handleMcpMessage({ id: 77, method: 'ping' }, fakeIo().io)
    expect(res).toEqual({ jsonrpc: '2.0', id: 77, result: {} })
  })

  it('env 键为 undefined 时 tools/list 返回空，tools/call 返回不可用', () => {
    const { io } = fakeIo({ WORKBENCH_RUN_ID: undefined, WORKBENCH_MCP_STAGED_FILE: undefined })
    const list = handleMcpMessage({ id: 1, method: 'tools/list' }, io) as {
      result: { tools: unknown[] }
    }
    expect(list.result.tools).toEqual([])
    const call = handleMcpMessage(
      { id: 2, method: 'tools/call', params: { name: 'ask_user' } },
      io,
    ) as { result: { isError: boolean } }
    expect(call.result.isError).toBe(true)
  })

  it('tools/call 显式传 arguments: undefined 时按空对象 {} 处理并走业务校验', () => {
    const res = handleMcpMessage(
      { id: 3, method: 'tools/call', params: { name: 'ask_user', arguments: undefined } },
      fakeIo(envOf('ask_user')).io,
    )
    expect(textOf(res)).toContain('参数未通过校验')
  })
})
