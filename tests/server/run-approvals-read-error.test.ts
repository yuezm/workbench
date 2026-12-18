// @vitest-environment node
/** 审计日志读取或解压失败不得拖垮任务详情。 */
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'

vi.mock('node:fs/promises', async (importOriginal) => {
  const actual = await importOriginal<typeof import('node:fs/promises')>()
  return {
    ...actual,
    readFile: vi.fn(() => {
      throw new Error('read EIO')
    }),
  }
})

import { readRunApprovals } from '@workbench/api-http/run-approvals'

describe('main/run-approvals · 读取失败降级', () => {
  const dirs: string[] = []
  afterEach(() => {
    for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true })
  })

  it('日志文件存在但读取抛错：返回空数组（降级，不抛）', async () => {
    const root = mkdtempSync(path.join(tmpdir(), 'wb-approvals-readerr-'))
    dirs.push(root)
    const dir = path.join(root, '--D-Codes-workbench--', 'sess-1')
    mkdirSync(dir, { recursive: true })
    writeFileSync(path.join(dir, 'session.v4.jsonl.zstd'), 'anything')

    expect(await readRunApprovals(root, 'sess-1')).toEqual([])
  })
})
