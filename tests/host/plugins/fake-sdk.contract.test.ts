// @vitest-environment node
import { describe, expect, it, vi } from 'vitest'
import { fakeNet, fakeSdk } from '../../plugins/support/fake-sdk'

/** 默认 net 缺省文案须与宿主一致，避免把能力不可用误当可用。 */

describe('fakeSdk 缺省 net', () => {
  it('fetch / listen 以 capability_unavailable 失败，verifyHmacSha256 抛同一错误', async () => {
    const sdk = fakeSdk()
    await expect(sdk.net.fetch('http://127.0.0.1:1/x')).rejects.toThrow(
      'capability_unavailable: net',
    )
    await expect(sdk.net.listen(0, async () => ({ status: 200 }))).rejects.toThrow(
      'capability_unavailable: net',
    )
    expect(() => sdk.net.verifyHmacSha256('secret', 'message', '0'.repeat(64))).toThrow(
      'capability_unavailable: net',
    )
  })

  it('fakeNet 只覆盖显式注入的项，其余仍不可用', async () => {
    const listen = vi.fn(async () => ({ port: 47_615, close: async () => undefined }))
    const net = fakeNet({ listen })
    await expect(net.listen(47_615, async () => ({ status: 200 }))).resolves.toMatchObject({
      port: 47_615,
    })
    await expect(net.fetch('http://127.0.0.1:1/x')).rejects.toThrow('capability_unavailable: net')
  })
})
