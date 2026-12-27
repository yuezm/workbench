// @vitest-environment node
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import {
  RECEIPT_TOOL_ENV_KEY,
  RECEIPT_TOOL_SERVER_ENV_KEY,
  resolveReceiptTool,
} from '@workbench/host/receipt-tool'

const ENABLED = { [RECEIPT_TOOL_ENV_KEY]: '1' }

describe('resolveReceiptTool', () => {
  it('默认开：环境变量没写也注入（脚本在就给）', () => {
    const tool = resolveReceiptTool({
      env: {},
      mainDir: '/app/out/server',
      exists: () => true,
      command: '/usr/bin/node',
    })
    expect(tool?.command).toBe('/usr/bin/node')
    expect(tool?.args).toEqual([join('/app/out/server', 'workbench-mcp-server.cjs')])
    expect(tool?.env).toEqual([])
  })

  it('显式 =0 才关：即便脚本就在那也不给', () => {
    expect(
      resolveReceiptTool({
        env: { [RECEIPT_TOOL_ENV_KEY]: '0' },
        mainDir: '/app/out/server',
        exists: () => true,
      }),
    ).toBeNull()
  })

  it('脚本找不到：null（构建漏文件时自动退回文本通道）', () => {
    expect(
      resolveReceiptTool({ env: ENABLED, mainDir: '/app/out/server', exists: () => false }),
    ).toBeNull()
  })

  it('产物目录：脚本与服务端入口同级', () => {
    const tool = resolveReceiptTool({
      env: ENABLED,
      mainDir: '/app/out/server',
      exists: (path) => path === join('/app/out/server', 'workbench-mcp-server.cjs'),
      command: '/usr/bin/node',
    })
    expect(tool).toEqual({
      command: '/usr/bin/node',
      args: [join('/app/out/server', 'workbench-mcp-server.cjs')],
      env: [],
    })
  })

  it('没给 mainDir / command：只按环境变量找脚本，命令退回 process.execPath', () => {
    const tool = resolveReceiptTool({
      env: { ...ENABLED, [RECEIPT_TOOL_SERVER_ENV_KEY]: '/custom/server.cjs' },
      exists: () => true,
    })
    expect(tool?.args).toEqual(['/custom/server.cjs'])
    expect(tool?.command).toBe(process.execPath)
  })

  it('环境变量指定的路径优先于默认候选', () => {
    const tool = resolveReceiptTool({
      env: { ...ENABLED, [RECEIPT_TOOL_SERVER_ENV_KEY]: '/custom/server.cjs' },
      mainDir: '/app/out/server',
      exists: () => true,
      command: '/usr/bin/node',
    })
    expect(tool?.args).toEqual(['/custom/server.cjs'])
  })

  it('不给 env：按宿主 process.env 判定（默认开，脚本在就注入）', () => {
    const tool = resolveReceiptTool({
      mainDir: '/app/out/server',
      exists: () => true,
      command: '/usr/bin/node',
    })
    expect(tool?.args).toEqual([join('/app/out/server', 'workbench-mcp-server.cjs')])
  })

  it('不给 exists：默认用真 fs 判断，脚本不存在就退回文本通道', () => {
    // 不注入存在性判断：默认的 existsSync 对不存在的路径返回 false（默认闭包也被走到）
    expect(
      resolveReceiptTool({
        env: { [RECEIPT_TOOL_SERVER_ENV_KEY]: join(process.cwd(), '.scratch', 'no-receipt.cjs') },
      }),
    ).toBeNull()
  })

  it('默认路径候选为空（不给 mainDir 也不给环境变量）：直接退回文本通道', () => {
    expect(resolveReceiptTool({ env: ENABLED, exists: () => true })).toBeNull()
  })
})
