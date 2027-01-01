// @vitest-environment node
import { execFile } from 'node:child_process'
import { cpSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'

const ROOT = resolve(import.meta.dirname, '../..')
const SCRIPT = join(ROOT, 'scripts/check/test-isolation.mjs')

const dirs: string[] = []
afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true })
})

interface RunResult {
  code: number
  stdout: string
  stderr: string
}

/** 夹具源码里不出现守卫要扫的完整调用形态，免得本测试文件自己被扫中。 */
const call = (name: string, args = ''): string => `${name}(${args})`

function fixture(files: Record<string, string>): { dir: string; run: () => Promise<RunResult> } {
  const dir = mkdtempSync(join(tmpdir(), 'check-test-isolation-'))
  dirs.push(dir)
  cpSync(SCRIPT, join(dir, 'scripts/check/test-isolation.mjs'))
  for (const [path, content] of Object.entries(files)) {
    const target = join(dir, path)
    mkdirSync(dirname(target), { recursive: true })
    writeFileSync(target, content)
  }
  const run = (): Promise<RunResult> =>
    new Promise((done) => {
      execFile(
        process.execPath,
        [join(dir, 'scripts/check/test-isolation.mjs')],
        { cwd: dir },
        (error, stdout, stderr) => {
          const code = error === null ? 0 : typeof error.code === 'number' ? error.code : 1
          done({ code, stdout, stderr })
        },
      )
    })
  return { dir, run }
}

const channelManifest = (id: string, capabilities: string[]): string =>
  `export const manifest = {\n  id: '${id}',\n  kind: 'channel',\n  capabilities: [${capabilities
    .map((c) => `'${c}'`)
    .join(', ')}],\n}\n`

const isolationFile = (ids: string[]): string =>
  `export const ISOLATED_CHANNEL_IDS = [${ids.map((id) => `'${id}'`).join(', ')}] as const\n`

/** 合法骨架：真实宿主测试都写了隔离；内建 in-app/desktop 不需要登记；假装配服务测试不要求隔离。 */
const healthyTree: Record<string, string> = {
  'tests/support/channel-isolation.ts': isolationFile(['feishu']),
  'packages/plugins/channel-in-app/src/manifest.ts': channelManifest('in-app', []),
  'packages/plugins/channel-desktop/src/manifest.ts': channelManifest('desktop', ['notify']),
  'packages/plugins/channel-feishu/src/manifest.ts': channelManifest('feishu', ['spawn']),
  'tests/server/assembly.test.ts': `import { seedChannelIsolation } from '../support/channel-isolation'\nconst wb = ${call('createWorkbench', '{ dataDir }')}\n${call('seedChannelIsolation', 'dbPath')}\n`,
  'tests/e2e/helpers/launch.ts': `import { seedChannelIsolation } from '../../support/channel-isolation'\nconst child = ${call('spawn', "process.execPath, ['out/server/index.js']")}\n${call('seedChannelIsolation', 'db')}\n`,
  'tests/server/lifecycle-wiring.test.ts': `const server = ${call('startWorkbenchServer', '{ config, assemble: async () => fakeWorkbench() }')}\n`,
  'tests/server/lifecycle.test.ts': `import { seedChannelIsolation } from '../support/channel-isolation'\nconst server = ${call('startWorkbenchServer', '{ config, log }')}\n${call('seedChannelIsolation', 'db')}\n`,
  'tests/host/git-clean.test.ts': `import { cleanEnv } from '../support/process'\nconst out = ${call('execFileSync', "'git', ['init'], { env: cleanEnv() }")}\n`,
}

describe('scripts/check/test-isolation.mjs', () => {
  it('健康夹具通过', async () => {
    const { run } = fixture(healthyTree)
    const result = await run()
    expect(result.stderr).toBe('')
    expect(result.code).toBe(0)
    expect(result.stdout).toContain('clean')
  })

  it('createWorkbench 测试未写隔离 → 失败', async () => {
    const { run } = fixture({
      ...healthyTree,
      'tests/server/assembly.test.ts': `const wb = ${call('createWorkbench', '{ dataDir }')}\n`,
    })
    const result = await run()
    expect(result.code).toBe(1)
    expect(result.stderr).toContain('[unseeded-real-host] tests/server/assembly.test.ts')
  })

  it('未注入 assemble 的 startWorkbenchServer 未写隔离 → 失败；注入假 assemble 的不要求', async () => {
    const { run } = fixture({
      ...healthyTree,
      'tests/server/lifecycle.test.ts': `const server = ${call('startWorkbenchServer', '{ config, log }')}\n`,
    })
    const result = await run()
    expect(result.code).toBe(1)
    expect(result.stderr).toContain('[unseeded-real-host] tests/server/lifecycle.test.ts')
    expect(result.stderr).not.toContain('lifecycle-wiring')
  })

  it('spawn out/server/index.js 的测试未写隔离 → 失败', async () => {
    const { run } = fixture({
      ...healthyTree,
      'tests/e2e/api-only.spec.ts': `const child = ${call('spawn', "process.execPath, ['out/server/index.js']")}\n`,
    })
    const result = await run()
    expect(result.code).toBe(1)
    expect(result.stderr).toContain('[unseeded-real-host] tests/e2e/api-only.spec.ts')
  })

  it('声明 net / spawn 的通道未登记进 ISOLATED_CHANNEL_IDS → 失败', async () => {
    const { run } = fixture({
      ...healthyTree,
      'packages/plugins/channel-webhook/src/manifest.ts': channelManifest('webhook-channel', [
        'net',
      ]),
    })
    const result = await run()
    expect(result.code).toBe(1)
    expect(result.stderr).toContain(
      '[channel-not-isolated] packages/plugins/channel-webhook/src/manifest.ts',
    )
    expect(result.stderr).toContain('webhook-channel')
  })

  it('ISOLATED_CHANNEL_IDS 里有不存在的通道 → 失败', async () => {
    const { run } = fixture({
      ...healthyTree,
      'tests/support/channel-isolation.ts': isolationFile(['feishu', 'feishu-typo']),
    })
    const result = await run()
    expect(result.code).toBe(1)
    expect(result.stderr).toContain('[unknown-isolated-channel]')
    expect(result.stderr).toContain('feishu-typo')
  })

  it('测试直接起 git 子进程但未清洗 GIT_* → 失败', async () => {
    const { run } = fixture({
      ...healthyTree,
      'tests/host/git-dirty.test.ts': `export const x = ${call('execFileSync', "'git', ['commit']")}\n`,
    })
    const result = await run()
    expect(result.code).toBe(1)
    expect(result.stderr).toContain('[unclean-git-env] tests/host/git-dirty.test.ts')
  })

  it('真实仓库通过', async () => {
    const result = await new Promise<RunResult>((done) => {
      execFile(process.execPath, [SCRIPT], { cwd: ROOT }, (error, stdout, stderr) => {
        const code = error === null ? 0 : typeof error.code === 'number' ? error.code : 1
        done({ code, stdout, stderr })
      })
    })
    expect(result.stderr).toBe('')
    expect(result.code).toBe(0)
  })
})
