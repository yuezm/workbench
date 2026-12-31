// @vitest-environment node
/** 注入桩才能看到 startWebServer 收到的已归一化 notify 入参，真实 HTTP 路径覆盖不到。 */
import { describe, expect, it, vi } from 'vitest'
import type { ApiDeps, WebServer } from '@workbench/api-http/http'
import type { LarkAdmin } from '@workbench/host/lark-admin'
import type { Workbench } from '@workbench/bundle-base'
import type { ServerConfig } from '@workbench/server/config'
import { startWorkbenchServer } from '@workbench/server/lifecycle'

const { captured } = vi.hoisted(() => ({ captured: { deps: null as unknown } }))

vi.mock('@workbench/api-http/http', () => ({
  startWebServer: async (deps: ApiDeps): Promise<WebServer> => {
    captured.deps = deps
    return { port: 4321, server: {} as WebServer['server'], close: async () => undefined }
  },
}))

const config: ServerConfig = {
  host: '127.0.0.1',
  port: 0,
  dataDir: '/data',
  webDir: '/app/out/web',
  ui: 'auto',
  token: null,
  tokenSource: null,
}

function fakeWorkbench(): Workbench {
  return {
    router: {
      dispatch: async () => ({ facts: [], value: null }),
      query: async () => [],
    } as unknown as Workbench['router'],
    store: {} as Workbench['store'],
    lark: {} as LarkAdmin,
    info: () => ({
      name: 'workbench',
      version: '2.0.0',
      kernelVersion: 'M47.0.0',
      dataDir: '/data',
      defaultWorkdir: '/work',
      startedAt: 't',
      clients: 0,
      pid: 1,
    }),
    shutdown: async () => undefined,
  }
}

/** 起一次服务、收下交给 HTTP 层的 deps，然后立刻收尾 */
async function depsOf(logs: string[]): Promise<ApiDeps> {
  captured.deps = null
  const server = await startWorkbenchServer({
    config,
    assemble: async () => fakeWorkbench(),
    log: (line) => logs.push(line),
  })
  await server.stop()
  const deps = captured.deps
  expect(deps).not.toBeNull()
  return deps as ApiDeps
}

describe('startWorkbenchServer：交给 HTTP 层的回调', () => {
  it('带正文的知会照常拼接；info 与目录浏览读的也是装配层那一份', async () => {
    const logs: string[] = []
    const deps = await depsOf(logs)
    deps.notify({ title: '跑完了', body: '甲任务' })
    expect(logs.filter((line) => line.includes('[notify] 跑完了'))).toHaveLength(1)
    expect(deps.info()).toMatchObject({ name: 'workbench', pid: 1 })
    expect(deps.listDirs()).toMatchObject({ entries: expect.any(Array) as unknown })
    // 越界的目录按可读错误抛出（HTTP 层翻译成信封，不在这一层吞掉）
    expect(() => deps.listDirs('/definitely-not-a-dir')).toThrow(/目录不存在/u)
  })
})

describe('startWorkbenchServer：连接器装配', () => {
  it('把 workbench.connector 交给 HTTP 层，监听后回填连接器地址', async () => {
    const connector = { handle: async () => ({ status: 200, body: { ok: true, value: null } }) }
    const urls: string[] = []
    const workbench: Workbench = {
      ...fakeWorkbench(),
      connector: connector as unknown as Workbench['connector'],
      setConnectorUrl: (url) => urls.push(url),
    }
    const server = await startWorkbenchServer({
      config,
      assemble: async () => workbench,
      log: () => undefined,
    })
    try {
      const deps = captured.deps as ApiDeps
      expect(deps.connector).toBe(connector)
      expect(urls).toEqual([server.url])
    } finally {
      await server.stop()
    }
  })
})
