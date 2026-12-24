// @vitest-environment node
import { execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'

const SCRIPT = resolve(import.meta.dirname, '../../scripts/check-skills-sync.mjs')
const tempDirs: string[] = []

function runSync(root: string) {
  try {
    const stdout = execFileSync(process.execPath, [SCRIPT, root], {
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'pipe'],
    })
    return { code: 0, out: stdout }
  } catch (err) {
    const e = err as { status?: number; stdout?: string; stderr?: string }
    return { code: e.status ?? 1, out: `${e.stdout ?? ''}${e.stderr ?? ''}` }
  }
}

function makeRoot() {
  const dir = mkdtempSync(join(tmpdir(), 'skills-sync-'))
  tempDirs.push(dir)
  return dir
}

function put(root: string, side: '.agents' | '.claude', rel: string, content: string) {
  const p = join(root, side, 'skills', rel)
  mkdirSync(dirname(p), { recursive: true })
  writeFileSync(p, content)
}

afterEach(() => {
  while (tempDirs.length > 0) rmSync(tempDirs.pop()!, { recursive: true, force: true })
})

describe('scripts/check-skills-sync.mjs', () => {
  it('两目录都不存在时跳过；完全一致时通过', () => {
    const empty = makeRoot()
    expect(runSync(empty).code).toBe(0)

    const same = makeRoot()
    put(same, '.agents', 'demo/SKILL.md', 'hello')
    put(same, '.claude', 'demo/SKILL.md', 'hello')
    const ok = runSync(same)
    expect(ok.code).toBe(0)
    expect(ok.out).toContain('一致（1 个文件）')
  })

  it('内容不一致、单边缺失都报错并给出同步提示', () => {
    const root = makeRoot()
    put(root, '.agents', 'demo/SKILL.md', 'new content')
    put(root, '.claude', 'demo/SKILL.md', 'old content')
    put(root, '.agents', 'only-a.md', 'a')
    put(root, '.claude', 'only-b.md', 'b')
    const res = runSync(root)
    expect(res.code).toBe(1)
    expect(res.out).toContain('内容不一致：demo/SKILL.md')
    expect(res.out).toContain('只在 .agents/skills：only-a.md')
    expect(res.out).toContain('只在 .claude/skills：only-b.md')
  })
})
