// @vitest-environment node
/** 两个 dev 实例会共写数据与产物，启动前需探端口避免旧实例卡住。 */
import { createServer, type Server } from 'node:net'
import { describe, expect, it, vi } from 'vitest'
import { portInUse } from '../../scripts/dev/dev-port.mjs'

const listen = (): Promise<{ server: Server; port: number }> =>
  new Promise((resolve) => {
    const server = createServer()
    server.listen(0, '127.0.0.1', () => {
      const address = server.address()
      const port = typeof address === 'object' && address !== null ? address.port : 0
      resolve({ server, port })
    })
  })

const close = (server: Server): Promise<void> =>
  new Promise((resolve) => {
    server.close(() => resolve())
  })

describe('scripts/dev-port：端口占用探测', () => {
  it('有进程在监听：true', async () => {
    const { server, port } = await listen()
    try {
      expect(await portInUse(port)).toBe(true)
    } finally {
      await close(server)
    }
  })

  it('没人监听：false', async () => {
    const { server, port } = await listen()
    await close(server)
    // 部分平台在 close 回调后内核还会短暂接受连接，轮询到监听真正释放
    await vi.waitFor(async () => {
      expect(await portInUse(port)).toBe(false)
    })
  })

  it('端口非法（0 / 负数 / 非整数）：false（端口 0 是系统分配，不能当占用）', async () => {
    expect(await portInUse(0)).toBe(false)
    expect(await portInUse(-1)).toBe(false)
    expect(await portInUse(1.5)).toBe(false)
  })
})
