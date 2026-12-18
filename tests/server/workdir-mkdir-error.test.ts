// @vitest-environment node
import { describe, expect, it, vi } from 'vitest'

vi.mock('node:fs', async (importOriginal) => {
  const actual = await importOriginal<typeof import('node:fs')>()
  return {
    ...actual,
    mkdirSync: vi.fn(() => {
      throw 'disk-full'
    }),
  }
})

import { resolveWorkdir, WORKDIR_ENV } from '@workbench/bundle-base/workdir'

describe('main/workdir · 建目录失败（非 Error）', () => {
  it('未注入 log：走默认回调且不抛，退回 fallback', () => {
    const fallback = 'C:/fallback-dir'
    const resolved = resolveWorkdir({
      env: { [WORKDIR_ENV]: 'C:/wanted' },
      home: 'C:/home',
      fallback,
    })
    expect(resolved).toBe(fallback)
  })

  it('注入 log：mkdirSync 抛非 Error 时文案按 String 归一，含原始信息', () => {
    const logs: string[] = []
    const fallback = 'C:/fallback-dir'
    const resolved = resolveWorkdir(
      { env: { [WORKDIR_ENV]: 'C:/wanted' }, home: 'C:/home', fallback },
      (line) => logs.push(line),
    )
    expect(resolved).toBe(fallback)
    expect(logs.join('\n')).toContain('默认工作目录不可用')
    expect(logs.join('\n')).toContain('disk-full')
  })
})
