// @vitest-environment node
import { join } from 'node:path'
import { describe, expect, it, vi } from 'vitest'

/** 无法稳定构造不可读目录的真实状态，故用 fs 替身覆盖三条降级路径。 */

const { readdirMock, readFileMock, statMock } = vi.hoisted(() => ({
  readdirMock: vi.fn(),
  readFileMock: vi.fn(),
  statMock: vi.fn(),
}))

vi.mock('node:fs/promises', () => ({
  readdir: readdirMock,
  readFile: readFileMock,
  stat: statMock,
}))

const { discoverExternalPlugins } = await import('@workbench/host/plugins/discover')

/** 目录项形状（discover 只用 name 与 isDirectory）。 */
const dirEntry = (name: string): { name: string; isDirectory: () => boolean } => ({
  name,
  isDirectory: () => true,
})

const permissionError = (path: string): Error => {
  const error = new Error(`EACCES: permission denied, scandir '${path}'`)
  ;(error as NodeJS.ErrnoException).code = 'EACCES'
  return error
}

describe('discoverExternalPlugins 目录不可读', () => {
  it('根目录存在但不可读：返回一条 manifest_invalid 拒绝原因（不静默当成没装插件）', async () => {
    statMock.mockResolvedValue({ isDirectory: () => true })
    readdirMock.mockRejectedValue(permissionError('/plugins'))

    const result = await discoverExternalPlugins({ pluginsRoot: '/plugins' })

    expect(result.missingRoot).toBe(false)
    expect(result.entries).toEqual([])
    expect(result.rejections).toEqual([
      {
        path: '',
        kind: null,
        id: null,
        reason: 'manifest_invalid',
        detail: expect.stringContaining('插件目录不可读'),
      },
    ])
    expect(String(result.rejections[0].detail)).toContain('EACCES')
  })

  it('已知类别目录不可读：只拒绝该类别，继续扫描其它类别', async () => {
    statMock.mockImplementation(async (target: string) =>
      target.endsWith('plugin.mjs') ? { isFile: () => true } : { isDirectory: () => true },
    )
    readdirMock.mockImplementation(async (dir: string) => {
      if (dir === '/plugins') return [dirEntry('source'), dirEntry('channel')]
      if (dir === join('/plugins', 'source')) throw permissionError(dir)
      return [dirEntry('ok-channel')]
    })
    readFileMock.mockResolvedValue(
      JSON.stringify({
        id: 'ok-channel',
        kind: 'channel',
        name: 'OK',
        version: '1.0.0',
        capabilities: [],
      }),
    )

    const result = await discoverExternalPlugins({ pluginsRoot: '/plugins' })

    expect(result.entries.map((entry) => entry.id)).toEqual(['ok-channel'])
    expect(result.rejections).toEqual([
      {
        path: 'source',
        kind: 'source',
        id: null,
        reason: 'manifest_invalid',
        detail: expect.stringContaining('插件类别目录不可读'),
      },
    ])
  })

  it('未知类别目录不可读：拒绝项 kind 为 null（类别本身也不在 M7 范围）', async () => {
    statMock.mockResolvedValue({ isDirectory: () => true })
    readdirMock.mockImplementation(async (dir: string) => {
      if (dir === '/plugins') return [dirEntry('executors')]
      throw permissionError(dir)
    })

    const result = await discoverExternalPlugins({ pluginsRoot: '/plugins' })

    expect(result.entries).toEqual([])
    expect(result.rejections).toEqual([
      {
        path: 'executors',
        kind: null,
        id: null,
        reason: 'manifest_invalid',
        detail: expect.stringContaining('插件类别目录不可读'),
      },
    ])
  })
})
