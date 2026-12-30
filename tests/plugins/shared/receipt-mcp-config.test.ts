// @vitest-environment node
import { describe, expect, it } from 'vitest'
import {
  acpReceiptServer,
  dshReceiptMcpServers,
  dshReceiptServer,
  receiptMcpServers,
} from '@workbench/plugins-kit/receipt-mcp-config'
import type { SdkReceiptTool } from '@workbench/capabilities/types'

const TOOL: SdkReceiptTool = {
  command: '/electron',
  args: ['/fake/server.cjs'],
  env: [{ name: 'ELECTRON_RUN_AS_NODE', value: '1' }],
}

describe('注入形状', () => {
  it('ACP：type=stdio、名字 workbench、命令与 env 原样带上', () => {
    expect(acpReceiptServer(TOOL)).toEqual({
      type: 'stdio',
      name: 'workbench',
      command: '/electron',
      args: ['/fake/server.cjs'],
      env: [{ name: 'ELECTRON_RUN_AS_NODE', value: '1' }],
    })
  })

  it('dsh：transport + env 对象（真机实测形状，写错整帧被拒）', () => {
    expect(dshReceiptServer(TOOL)).toEqual({
      transport: 'stdio',
      name: 'workbench',
      command: '/electron',
      args: ['/fake/server.cjs'],
      env: { ELECTRON_RUN_AS_NODE: '1' },
    })
  })

  it('宿主没给（开关关 / 脚本缺失）：空数组，保持纯文本通道', () => {
    expect(receiptMcpServers(null)).toEqual([])
    expect(receiptMcpServers(undefined)).toEqual([])
  })

  it('宿主给了：ACP 一条、dsh 一条（两种形状各走各的）', () => {
    expect(receiptMcpServers(TOOL)).toEqual([acpReceiptServer(TOOL)])
    expect(dshReceiptMcpServers(TOOL)).toEqual([dshReceiptServer(TOOL)])
    expect(dshReceiptMcpServers(null)).toEqual([])
  })
})

import {
  claudeMcpConfigJson,
  dshReceiptServer as dshServer,
  mcpContextEnv,
} from '@workbench/plugins-kit/receipt-mcp-config'

describe('上下文环境变量透传与 Claude 配置', () => {
  it('mcpContextEnv：undefined 回 {}，只挑非空字符串的 4 个 WORKBENCH_* 键', () => {
    expect(mcpContextEnv(undefined)).toEqual({})
    const turnEnv: Record<string, unknown> = {
      WORKBENCH_RUN_ID: 'run-9',
      WORKBENCH_LEASE_ID: 'run-9:1',
      WORKBENCH_MCP_TOOLS: '',
      WORKBENCH_MCP_STAGED_FILE: '/tmp/s.json',
      HTTP_PROXY: 'http://proxy',
    }
    expect(mcpContextEnv(turnEnv as Record<string, string>)).toEqual({
      WORKBENCH_RUN_ID: 'run-9',
      WORKBENCH_LEASE_ID: 'run-9:1',
      WORKBENCH_MCP_STAGED_FILE: '/tmp/s.json',
    })
  })

  it('acpReceiptServer 合并 tool.env 与上下文 env；不传 turnEnv 时只有 tool.env', () => {
    const acp = acpReceiptServer(TOOL, {
      WORKBENCH_RUN_ID: 'run-9',
      WORKBENCH_LEASE_ID: 'l1',
      WORKBENCH_MCP_STAGED_FILE: '/tmp/s.json',
      HTTP_PROXY: 'http://proxy',
    }) as { env: Array<{ name: string; value: string }> }
    expect(acp.env.map((e) => e.name)).toEqual([
      'ELECTRON_RUN_AS_NODE',
      'WORKBENCH_RUN_ID',
      'WORKBENCH_LEASE_ID',
      'WORKBENCH_MCP_STAGED_FILE',
    ])
    const bare = acpReceiptServer(TOOL) as { env: Array<{ name: string; value: string }> }
    expect(bare.env).toEqual(TOOL.env)
  })

  it('dshReceiptServer 合并 tool.env 与上下文 env，上下文覆盖同名键；不传 turnEnv 时用 tool.env', () => {
    const s = dshServer(
      { ...TOOL, env: [{ name: 'WORKBENCH_RUN_ID', value: 'fake' }] },
      { WORKBENCH_RUN_ID: 'real' },
    ) as { env: Record<string, string> }
    expect(s.env).toEqual({ WORKBENCH_RUN_ID: 'real' })
    const plain = dshServer(TOOL) as { env: Record<string, string> }
    expect(plain.env).toEqual({ ELECTRON_RUN_AS_NODE: '1' })
    expect(dshReceiptMcpServers(TOOL, { WORKBENCH_LEASE_ID: 'l1' })).toHaveLength(1)
    expect(receiptMcpServers(TOOL, undefined)).toHaveLength(1)
  })

  it('claudeMcpConfigJson 输出 --mcp-config JSON；无上下文 env 时不带 env，有则写进 server.env', () => {
    const parsed = JSON.parse(claudeMcpConfigJson(TOOL))
    expect(parsed).toEqual({
      mcpServers: { workbench: { type: 'stdio', command: TOOL.command, args: TOOL.args } },
    })
    const withEnv = JSON.parse(
      claudeMcpConfigJson(TOOL, {
        WORKBENCH_RUN_ID: 'run-9',
        WORKBENCH_LEASE_ID: 'run-9:1',
        WORKBENCH_MCP_STAGED_FILE: '/tmp/s.json',
        WORKBENCH_MCP_TOOLS: 'ask_user',
        HTTP_PROXY: 'http://proxy',
      }),
    )
    expect(withEnv).toEqual({
      mcpServers: {
        workbench: {
          type: 'stdio',
          command: TOOL.command,
          args: TOOL.args,
          env: {
            WORKBENCH_RUN_ID: 'run-9',
            WORKBENCH_LEASE_ID: 'run-9:1',
            WORKBENCH_MCP_STAGED_FILE: '/tmp/s.json',
            WORKBENCH_MCP_TOOLS: 'ask_user',
          },
        },
      },
    })
  })
})
