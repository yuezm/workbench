// @vitest-environment node
import { execFile } from 'node:child_process'
import { existsSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { describe, expect, it } from 'vitest'

const ROOT = resolve(import.meta.dirname, '../..')
const SCRIPT = resolve(ROOT, 'scripts/git/pre-push.mjs')

interface RunResult {
  code: number
  stdout: string
  stderr: string
}

function fixture(scripts: Record<string, string>, files: Record<string, string> = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'pre-push-'))
  writeFileSync(join(dir, 'package.json'), JSON.stringify({ scripts }))
  for (const [name, content] of Object.entries(files)) {
    writeFileSync(join(dir, name), content)
  }
  const run = (): Promise<RunResult> =>
    new Promise((done) => {
      execFile(
        process.execPath,
        [SCRIPT],
        { cwd: dir, timeout: 30_000, windowsHide: true },
        (error, stdout, stderr) => {
          const code = error === null ? 0 : typeof error.code === 'number' ? error.code : 1
          done({ code, stdout, stderr })
        },
      )
    })
  return { dir, run }
}

/** 两个脚本互等对方的启动标记：串行执行时第一个必然等不到。 */
const waitForPeer = (own: string, peer: string): string =>
  [
    "import { existsSync, writeFileSync } from 'node:fs'",
    `writeFileSync(${JSON.stringify(own)}, '')`,
    'const deadline = Date.now() + 3000',
    'while (Date.now() < deadline) {',
    `  if (existsSync(${JSON.stringify(peer)})) process.exit(0)`,
    '  await new Promise((resolve) => setTimeout(resolve, 20))',
    '}',
    'console.error("peer-timeout")',
    'process.exit(1)',
  ].join('\n')

describe('scripts/git/pre-push.mjs', () => {
  it('并行执行 check:fast 的全部步骤', async () => {
    const { dir, run } = fixture(
      { 'check:fast': 'node a.mjs && node b.mjs' },
      {
        'a.mjs': waitForPeer('a.started', 'b.started'),
        'b.mjs': waitForPeer('b.started', 'a.started'),
      },
    )
    try {
      const result = await run()
      expect(result.code, result.stderr).toBe(0)
      expect(result.stdout).toContain('node a.mjs')
      expect(result.stdout).toContain('node b.mjs')
      expect(result.stdout).toContain('全部闸门通过')
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  }, 60_000)

  it('某一步失败时等其它步骤结束并带输出失败', async () => {
    const { dir, run } = fixture(
      { 'check:fast': 'node a.mjs && node b.mjs' },
      {
        'a.mjs': "console.log('boom-from-a'); console.error('err-from-a'); process.exit(3)",
        'b.mjs':
          "import { writeFileSync } from 'node:fs'\nwriteFileSync('b.ran', '')\nconsole.log('ok-b')",
      },
    )
    try {
      const result = await run()
      expect(result.code).toBe(1)
      expect(result.stdout).toContain('✗ node a.mjs')
      expect(result.stdout).toContain('✓ node b.mjs')
      expect(result.stderr).toContain('node a.mjs 失败（退出码 3）')
      expect(result.stderr).toContain('boom-from-a')
      expect(result.stderr).toContain('err-from-a')
      expect(existsSync(join(dir, 'b.ran'))).toBe(true)
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  }, 60_000)

  it('缺少 check:fast 时报错退出', async () => {
    const { dir, run } = fixture({})
    try {
      const result = await run()
      expect(result.code).toBe(1)
      expect(result.stderr).toContain('缺少 check:fast')
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  }, 60_000)
})
