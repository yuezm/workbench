// @vitest-environment node
/** 用假 socket 模拟连接静默超时，验证探测不会吊死 dev 启动。 */
import { EventEmitter } from 'node:events'
import { describe, expect, it, vi } from 'vitest'

const { createConnectionMock } = vi.hoisted(() => ({ createConnectionMock: vi.fn() }))

vi.mock('node:net', () => ({ createConnection: createConnectionMock }))

const { portInUse } = await import('../../scripts/dev/dev-port.mjs')

/** 假 socket：记录 setTimeout 回调与 destroy 调用，事件手动触发。 */
class FakeSocket extends EventEmitter {
  destroyed = false
  timeoutMs: number | null = null
  timeoutCallback: (() => void) | null = null

  destroy(): void {
    this.destroyed = true
  }

  setTimeout(ms: number, callback: () => void): this {
    this.timeoutMs = ms
    this.timeoutCallback = callback
    return this
  }
}

describe('scripts/dev-port：连接静默时的降级', () => {
  it('既没 connect 也没 error：1.5 s 到点回 false，并断开 socket', async () => {
    const socket = new FakeSocket()
    createConnectionMock.mockReturnValue(socket)

    const pending = portInUse(7788, '10.255.255.1')
    expect(socket.timeoutMs).toBe(1_500)
    expect(createConnectionMock).toHaveBeenCalledWith({ host: '10.255.255.1', port: 7788 })

    socket.timeoutCallback?.()
    await expect(pending).resolves.toBe(false)
    expect(socket.destroyed).toBe(true)
  })

  it('connect 先到：true，且只结算一次（后续 timeout 不再改结果）', async () => {
    const socket = new FakeSocket()
    createConnectionMock.mockReturnValue(socket)

    const pending = portInUse(7788)
    socket.emit('connect')
    await expect(pending).resolves.toBe(true)

    // 结算后再触发超时：Promise 已经有值，destroy 已执行
    socket.timeoutCallback?.()
    expect(socket.destroyed).toBe(true)
  })
})
