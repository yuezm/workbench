// @vitest-environment node
import { execFile } from 'node:child_process'
import {
  cpSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { describe, expect, it } from 'vitest'
import { STAGES } from '../../scripts/gate/stages.mjs'

const ROOT = resolve(import.meta.dirname, '../..')
const SCRIPT = resolve(ROOT, 'scripts/gate/run.mjs')

interface RunResult {
  code: number
  stdout: string
  stderr: string
}

function fixture(
  stages: Record<string, string[]>,
  files: Record<string, string> = {},
  args: readonly string[] = ['test'],
) {
  const dir = mkdtempSync(join(tmpdir(), 'gate-runner-'))
  mkdirSync(join(dir, 'scripts/gate'), { recursive: true })
  cpSync(SCRIPT, join(dir, 'scripts/gate/run.mjs'))
  writeFileSync(
    join(dir, 'scripts/gate/stages.mjs'),
    `export const STAGES = ${JSON.stringify(stages)}\n`,
  )
  for (const [name, content] of Object.entries(files)) {
    writeFileSync(join(dir, name), content)
  }
  const run = (extraArgs: readonly string[] = args): Promise<RunResult> =>
    new Promise((done) => {
      execFile(
        process.execPath,
        [join(dir, 'scripts/gate/run.mjs'), ...extraArgs],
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

describe('scripts/gate/run.mjs', () => {
  it('并行执行阶段定义的全部步骤，通过时只打摘要', async () => {
    const { dir, run } = fixture(
      { test: ['node a.mjs', 'node b.mjs'] },
      {
        'a.mjs': waitForPeer('a.started', 'b.started'),
        'b.mjs': waitForPeer('b.started', 'a.started'),
      },
    )
    try {
      const result = await run()
      expect(result.code, result.stderr).toBe(0)
      expect(result.stdout).toContain('✓ node a.mjs')
      expect(result.stdout).toContain('✓ node b.mjs')
      expect(result.stdout).toContain('全部闸门通过')
      expect(result.stderr).toBe('')
      const runs = readdirSync(join(dir, '.scratch', 'checks'))
      expect(runs).toHaveLength(1)
      expect(readdirSync(join(dir, '.scratch', 'checks', runs[0]))).toHaveLength(2)
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  }, 60_000)

  it('某一步失败时等其它步骤结束，只输出失败步骤的重跑命令与关键输出', async () => {
    const { dir, run } = fixture(
      { test: ['node a.mjs', 'node b.mjs'] },
      {
        'a.mjs':
          "console.log('boom-from-a'); console.error('error TS2322: err-from-a'); process.exit(3)",
        'b.mjs':
          "import { writeFileSync } from 'node:fs'\nwriteFileSync('b.ran', '')\nconsole.log('ok-b')",
      },
    )
    try {
      const result = await run()
      expect(result.code).toBe(1)
      expect(result.stdout).toContain('✗ node a.mjs')
      expect(result.stdout).toContain('✓ node b.mjs')
      expect(result.stderr).toContain('node a.mjs 失败（退出码 3，')
      expect(result.stderr).toContain('单步重跑：node a.mjs')
      expect(result.stderr).toContain('完整日志：.scratch/checks/')
      expect(result.stderr).toContain('boom-from-a')
      expect(result.stderr).toContain('error TS2322: err-from-a')
      expect(result.stderr).not.toContain('ok-b')
      const runsDir = join(dir, '.scratch', 'checks')
      const runDir = join(runsDir, readdirSync(runsDir)[0])
      expect(readdirSync(runDir)).toHaveLength(2)
      expect(readFileSync(join(runDir, readdirSync(runDir)[0]), 'utf8')).toContain('boom-from-a')
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  }, 60_000)

  it('长输出只保留关键行，并指向完整日志', async () => {
    const noisy = [
      "console.log('(node:1) ExperimentalWarning: SQLite is an experimental feature and might change at any time')",
      "for (let i = 0; i < 100; i += 1) console.log('progress-' + i)",
      "console.log('src/a.ts(3,5): error TS2322: bad type')",
      'process.exit(1)',
    ].join('\n')
    const { dir, run } = fixture({ test: ['node noisy.mjs'] }, { 'noisy.mjs': noisy })
    try {
      const result = await run()
      expect(result.code).toBe(1)
      expect(result.stderr).toContain('src/a.ts(3,5): error TS2322: bad type')
      expect(result.stderr).not.toContain('progress-0')
      expect(result.stderr).not.toContain('ExperimentalWarning')
      expect(result.stderr).toContain('非关键输出省略')
      const runs = readdirSync(join(dir, '.scratch', 'checks'))
      const log = readFileSync(
        join(
          dir,
          '.scratch',
          'checks',
          runs[0],
          readdirSync(join(dir, '.scratch', 'checks', runs[0]))[0],
        ),
        'utf8',
      )
      expect(log).toContain('progress-0')
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  }, 60_000)

  it('缺少或未知阶段时报错退出', async () => {
    const empty = fixture({})
    try {
      const missing = await empty.run([])
      expect(missing.code).toBe(1)
      expect(missing.stderr).toContain('缺少阶段名')
      const unknown = await empty.run(['nope'])
      expect(unknown.code).toBe(1)
      expect(unknown.stderr).toContain('未知阶段：nope')
    } finally {
      rmSync(empty.dir, { recursive: true, force: true })
    }
  }, 60_000)

  it('--list 打印阶段组成', async () => {
    const { dir, run } = fixture({ test: ['node a.mjs'] }, {}, ['test', '--list'])
    try {
      const result = await run()
      expect(result.code).toBe(0)
      expect(result.stdout).toContain('gate:test')
      expect(result.stdout).toContain('node a.mjs')
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  }, 60_000)

  it('真实阶段表与 package.json 脚本对齐，旧 check:fast / check:all 已移除', () => {
    const pkg = JSON.parse(readFileSync(join(ROOT, 'package.json'), 'utf8')) as {
      scripts: Record<string, string>
    }
    for (const [stage, steps] of Object.entries(STAGES)) {
      expect(pkg.scripts[`gate:${stage}`], `gate:${stage}`).toBeDefined()
      for (const step of steps) {
        const match = /^pnpm run ([\w:-]+)$/.exec(step)
        if (match !== null) expect(pkg.scripts[match[1]], match[1]).toBeDefined()
      }
    }
    expect(STAGES['pre-push']).toEqual(STAGES.edit)
    expect(pkg.scripts['check:fast']).toBeUndefined()
    expect(pkg.scripts['check:all']).toBeUndefined()
    expect(pkg.scripts['check:all:steps']).toBeUndefined()
  })
})
