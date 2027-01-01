// @vitest-environment node
/** 阶段子进程继承宿主环境，但平台凭据键必须被剔除（命令执行器与智能体执行器都走真实 spawn）。 */
import { chmodSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { Runtime } from '@workbench/protocol/entities'
import type { Turn } from '@workbench/protocol/executor'
import { createSdkHost } from '@workbench/host/sdk-host'
import { createExecutorRegistry, type ExecutorPluginEntry } from '@workbench/host/executor-registry'
import { executors } from '@workbench/plugins-registry'
import { PLATFORM_CREDENTIAL_ENV_KEYS } from '@workbench/plugins-kit/executor-env'

const tempDirs: string[] = []

function tempDir(): string {
  const dir = mkdtempSync(path.join(tmpdir(), 'executor-env-'))
  tempDirs.push(dir)
  return dir
}

afterEach(() => {
  vi.unstubAllEnvs()
  for (const dir of tempDirs.splice(0)) rmSync(dir, { recursive: true, force: true })
})

const runtime = (over: Partial<Runtime>): Runtime => ({
  id: 'rt-1',
  name: '本机',
  executorKey: 'command',
  command: 'node',
  profile: '',
  argsTemplate: '',
  enabled: true,
  createdAt: '2026-01-01T00:00:00.000Z',
  lastProbe: null,
  ...over,
})

const turnOf = (cwd: string, env: Record<string, string>): Turn => ({
  runId: 'run-1',
  leaseId: 'run-1:1',
  turn: 1,
  purpose: 'stage',
  prompt: '',
  cwd,
  access: 'edit',
  timeoutMs: 20_000,
  signal: new AbortController().signal,
  env,
  envUnset: PLATFORM_CREDENTIAL_ENV_KEYS,
})

const dumpScript = (dir: string): string => {
  const script = path.join(dir, 'dump-env.mjs')
  writeFileSync(
    script,
    [
      'import { writeFileSync } from "node:fs"',
      'writeFileSync(process.argv[2], JSON.stringify({',
      '  keys: Object.keys(process.env),',
      '  inherited: process.env.WORKBENCH_TEST_INHERITED ?? null,',
      '  dumpFile: process.env.ENV_DUMP_FILE ?? null,',
      '}), "utf8")',
      '',
    ].join('\n'),
  )
  return script
}

/** 假 Claude CLI：读尽 stdin 后把子进程环境落盘，再回 init + result 两帧。 */
const fakeClaude = (dir: string): string => {
  const script = path.join(dir, 'fake-claude.mjs')
  writeFileSync(
    script,
    [
      'import { writeFileSync } from "node:fs"',
      'let input = ""',
      'process.stdin.setEncoding("utf8")',
      'process.stdin.on("data", (chunk) => { input += chunk })',
      'process.stdin.on("end", () => {',
      '  writeFileSync(process.env.ENV_DUMP_FILE, JSON.stringify({',
      '    keys: Object.keys(process.env),',
      '    inherited: process.env.WORKBENCH_TEST_INHERITED ?? null,',
      '    dumpFile: process.env.ENV_DUMP_FILE ?? null,',
      '  }), "utf8")',
      '  process.stdout.write(JSON.stringify({ type: "system", subtype: "init", session_id: "s-1", claude_code_version: "2.1.318" }) + "\\n")',
      '  process.stdout.write(JSON.stringify({ type: "result", subtype: "success", result: "ok" }) + "\\n")',
      '  process.exit(0)',
      '})',
      '',
    ].join('\n'),
  )
  if (process.platform === 'win32') {
    const launcher = path.join(dir, 'fake-claude.cmd')
    writeFileSync(launcher, ['@echo off', `"${process.execPath}" "${script}" %*`, ''].join('\r\n'))
    return launcher
  }
  const launcher = path.join(dir, 'fake-claude')
  writeFileSync(
    launcher,
    ['#!/bin/sh', `exec "${process.execPath}" "${script}" "$@"`, ''].join('\n'),
  )
  chmodSync(launcher, 0o755)
  return launcher
}

const entries = (keys: readonly string[]): ExecutorPluginEntry[] =>
  executors.filter((entry) => keys.includes(entry.key))

const makeRegistry = (cwd: string) =>
  createExecutorRegistry(
    entries(['command', 'claude']),
    createSdkHost({ cwd, log: () => undefined }),
  )

describe('阶段子进程环境：平台凭据不随宿主环境继承', () => {
  it('命令执行器：真实 spawn 的子进程拿不到 GITHUB_TOKEN/GH_TOKEN/GITLAB_TOKEN，其余宿主环境仍继承', async () => {
    vi.stubEnv('GH_TOKEN', 'gh-secret')
    vi.stubEnv('GITHUB_TOKEN', 'github-secret')
    vi.stubEnv('GITLAB_TOKEN', 'gitlab-secret')
    vi.stubEnv('WORKBENCH_TEST_INHERITED', 'yes')
    const dir = tempDir()
    const outFile = path.join(dir, 'env.json')
    const registry = makeRegistry(dir)
    const port = registry.forRuntime(
      runtime({
        executorKey: 'command',
        command: process.execPath,
        argsTemplate: JSON.stringify([dumpScript(dir), outFile]),
      }),
    )
    if (port === null) throw new Error('命令执行器未注册')
    const receipt = await port.run(turnOf(dir, { ENV_DUMP_FILE: outFile }), {
      emit: () => undefined,
    })
    expect(receipt.status).toBe('succeeded')
    const dumped = JSON.parse(readFileSync(outFile, 'utf8')) as {
      keys: string[]
      inherited: string | null
      dumpFile: string | null
    }
    expect(dumped.keys).not.toContain('GH_TOKEN')
    expect(dumped.keys).not.toContain('GITHUB_TOKEN')
    expect(dumped.keys).not.toContain('GITLAB_TOKEN')
    expect(dumped.inherited).toBe('yes')
    expect(dumped.dumpFile).toBe(outFile)
  })

  it('Claude 执行器：真实 spawn 的子进程拿不到平台凭据，其余宿主环境仍继承', async () => {
    vi.stubEnv('GH_TOKEN', 'gh-secret')
    vi.stubEnv('GITHUB_TOKEN', 'github-secret')
    vi.stubEnv('GITLAB_TOKEN', 'gitlab-secret')
    vi.stubEnv('WORKBENCH_TEST_INHERITED', 'yes')
    const dir = tempDir()
    const outFile = path.join(dir, 'env.json')
    const registry = makeRegistry(dir)
    const port = registry.forRuntime(runtime({ executorKey: 'claude', command: fakeClaude(dir) }))
    if (port === null) throw new Error('Claude 执行器未注册')
    const receipt = await port.run(turnOf(dir, { ENV_DUMP_FILE: outFile }), {
      emit: () => undefined,
    })
    expect(receipt.status).toBe('succeeded')
    const dumped = JSON.parse(readFileSync(outFile, 'utf8')) as {
      keys: string[]
      inherited: string | null
      dumpFile: string | null
    }
    expect(dumped.keys).not.toContain('GH_TOKEN')
    expect(dumped.keys).not.toContain('GITHUB_TOKEN')
    expect(dumped.keys).not.toContain('GITLAB_TOKEN')
    expect(dumped.inherited).toBe('yes')
    expect(dumped.dumpFile).toBe(outFile)
  })
})
