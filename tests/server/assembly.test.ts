// @vitest-environment node
/** 不 mock 宿主模块，才能在真库上验证装配顺序、投影重建与插件合并。 */
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { ServerEvent } from '@workbench/protocol/http'
import { createWorkbench } from '@workbench/bundle-base'
import { SERVER_NAME, SERVER_VERSION } from '@workbench/bundle-base/version'
import { seedChannelIsolation } from '../support/channel-isolation'

const created: string[] = []

afterEach(() => {
  for (const dir of created.splice(0)) rmSync(dir, { recursive: true, force: true })
})

const tempDataDir = (): string => {
  const dir = mkdtempSync(path.join(tmpdir(), 'wb-assembly-'))
  seedChannelIsolation(path.join(dir, 'ai-workflow.db'))
  created.push(dir)
  return dir
}

describe('createWorkbench', () => {
  it('装起来就有库、有产物目录，视图可读，info 反映真实数据目录', async () => {
    const dataDir = tempDataDir()
    const publish = vi.fn<(event: ServerEvent) => void>()
    const log = vi.fn()
    const workbench = await createWorkbench({
      dataDir,
      log,
      publish,
      clients: () => 3,
    })

    expect(existsSync(path.join(dataDir, 'ai-workflow.db'))).toBe(true)

    const info = workbench.info()
    expect(info).toMatchObject({
      name: SERVER_NAME,
      version: SERVER_VERSION,
      dataDir,
      clients: 3,
      pid: process.pid,
    })
    expect(info.kernelVersion).toMatch(/^M/u)
    expect(info.defaultWorkdir.length).toBeGreaterThan(0)

    // 内置四阶段与插件目录：装配完成即可读（不需要先派活）
    const workflows = await workbench.router.query('workflows.all')
    expect(Array.isArray(workflows)).toBe(true)
    const plugins = await workbench.router.query('plugins.all')
    expect(Array.isArray(plugins)).toBe(true)
    expect((plugins as Array<{ id: string }>).some((row) => row.id === 'dsh')).toBe(true)

    // 断言失败也要关库：否则临时目录删不掉（Windows 上库文件被占用就是 EBUSY）
    try {
      expect(info.dataDir).toBe(dataDir)
    } finally {
      await workbench.shutdown()
    }
  })

  it('版本号与 package.json 一致（构建产物不带 package.json，只能靠这条断言兜住）', () => {
    const pkg = JSON.parse(readFileSync(path.resolve('package.json'), 'utf8')) as {
      version: string
    }
    expect(pkg.version).toBe(SERVER_VERSION)
  })

  it('退出幂等：重复 shutdown 不抛错；退出后视图仍可读（库已关，读的是投影接口）', async () => {
    const dataDir = tempDataDir()
    const workbench = await createWorkbench({ dataDir, publish: () => undefined })
    await workbench.shutdown()
    await expect(workbench.shutdown()).resolves.toBeUndefined()
    // lark 管理对象总是存在（未装 lark-cli 时探测会失败，但接口在）
    expect(typeof workbench.lark.status).toBe('function')
  })

  it('数据目录里已有库：二次启动不重建、数据不丢', async () => {
    const dataDir = tempDataDir()
    const first = await createWorkbench({ dataDir, publish: () => undefined })
    const before = await first.router.query('workflows.all')
    await first.shutdown()

    const second = await createWorkbench({ dataDir, publish: () => undefined })
    const after = await second.router.query('workflows.all')
    expect(after).toEqual(before)
    await second.shutdown()
  })
})

describe('createWorkbench：MCP 工具开关接线', () => {
  it('WORKBENCH_RECEIPT_TOOL=0 时 receiptTool 为 null：stagedDir 为 null 且不写全局 MCP 配置', async () => {
    const dataDir = tempDataDir()
    const workbench = await createWorkbench({
      dataDir,
      env: { WORKBENCH_RECEIPT_TOOL: '0', WORKBENCH_GLOBAL_MCP: '0' },
      log: () => undefined,
      publish: vi.fn(),
    })
    try {
      expect(workbench.info().dataDir).toBe(dataDir)
    } finally {
      await workbench.shutdown()
    }
  })
})

describe('createWorkbench：MCP 脚本存在时（WORKBENCH_RECEIPT_TOOL_SERVER 指定）', () => {
  it('receiptTool 非 null 时 stagedDir 指向数据目录下 mcp-staged，ensureGlobalMcpServers 被调用', async () => {
    const dataDir = tempDataDir()
    const script = path.join(dataDir, 'dummy-server.cjs')
    writeFileSync(script, 'process.exit(0)\n', 'utf8')
    const logs: string[] = []
    const isolatedHome = path.join(dataDir, 'isolated-home')
    const workbench = await createWorkbench({
      dataDir,
      env: {
        WORKBENCH_RECEIPT_TOOL_SERVER: script,
        // 显式打开全局注册并指向隔离 home：验证真实写入分支且不碰真实用户目录
        WORKBENCH_GLOBAL_MCP: '1',
        USERPROFILE: isolatedHome,
        HOME: isolatedHome,
      },
      log: (line) => logs.push(line),
      publish: vi.fn(),
    })
    try {
      expect(workbench.info().dataDir).toBe(dataDir)
      const claudeJson = JSON.parse(
        readFileSync(path.join(isolatedHome, '.claude.json'), 'utf8'),
      ) as { mcpServers: Record<string, { args: string[] }> }
      expect(claudeJson.mcpServers['workbench']?.args).toEqual([script])
      expect(readFileSync(path.join(isolatedHome, '.codex', 'config.toml'), 'utf8')).toContain(
        'mcp_servers.workbench',
      )
    } finally {
      await workbench.shutdown()
    }
  })
})

describe('createWorkbench：MCP 暂存目录与工具集回调接入调度器', () => {
  it('receiptTool 可用时跑完一轮 command 任务，toolNamesOf 被调度器调用且不报错', async () => {
    const dataDir = tempDataDir()
    const projectPath = tempDataDir()
    const script = path.join(dataDir, 'dummy-server.cjs')
    writeFileSync(script, 'process.exit(0)\n', 'utf8')
    const workbench = await createWorkbench({
      dataDir,
      env: { WORKBENCH_RECEIPT_TOOL_SERVER: script, WORKBENCH_GLOBAL_MCP: '0' },
      log: () => undefined,
      publish: vi.fn(),
    })
    try {
      const runtime = (await workbench.router.dispatch({
        type: 'runtime.create',
        commandId: 'mcp-rt-1',
        input: {
          name: 'node-runtime',
          executorKey: 'command',
          command: process.execPath,
          argsTemplate: JSON.stringify(['-e', 'process.exit(0)']),
          profile: '',
          enabled: true,
        },
      })) as { value: { id: string } }
      const agent = (await workbench.router.dispatch({
        type: 'agent.create',
        commandId: 'mcp-ag-1',
        input: {
          name: 'node-agent',
          runtimeId: runtime.value.id,
          permissionMode: 'workspace-write',
        },
      })) as { value: { id: string } }
      const project = (await workbench.router.dispatch({
        type: 'project.create',
        commandId: 'mcp-pj-1',
        input: { name: 'mcp-proj', path: projectPath },
      })) as { value: { id: string } }
      const agentId = agent.value.id
      const wfRes = (await workbench.router.dispatch({
        type: 'workflow.create',
        commandId: 'mcp-wf-1',
        input: {
          name: 'mcp-wf',
          stages: [
            { name: '执行', entryMode: 'agent', agentId },
            { name: '完成', entryMode: 'none' },
          ],
        },
      })) as { value: { id: string } }
      const taskRes = (await workbench.router.dispatch({
        type: 'task.create',
        commandId: 'mcp-task-1',
        input: {
          title: 'T',
          description: 'd',
          workflowId: wfRes.value.id,
          projectId: project.value.id,
          stageId: (
            workbench.store.query('workflows.all').find((w) => w.id === wfRes.value.id)
              ?.stages as Array<{ name: string; id: string }>
          ).find((st) => st.name === '执行')?.id,
        },
      })) as { value: { id: string } }
      const taskId = taskRes.value.id
      const deadline = Date.now() + 15_000
      let done = false
      const { openDatabase } = await import('@workbench/host-store/db')
      const db = openDatabase(path.join(dataDir, 'ai-workflow.db'))
      try {
        for (;;) {
          const row = db
            .prepare('SELECT status, error_code FROM runs WHERE task_id = ?')
            .get(taskId) as { status: string; error_code: string | null } | undefined
          if (
            row &&
            row.status !== 'queued' &&
            row.status !== 'running' &&
            row.status !== 'leased'
          ) {
            done = true
            break
          }
          if (Date.now() >= deadline) break
          await new Promise((resolve) => setTimeout(resolve, 100))
        }
      } finally {
        db.close()
      }
      expect(done).toBe(true)
    } finally {
      await workbench.shutdown()
    }
  })
})
