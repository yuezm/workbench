/** 可执行文件可解析、--version 有 semver、--help 同时列出 --print 与 --output-format，才算可用；只读探测。 */
import type { RuntimeProbe } from '@workbench/protocol/entities'
import type { ExecutorContext } from '@workbench/capabilities/types'
import { tail, withStderr } from '@workbench/plugins-kit/text'
import {
  CLAUDE_PROTOCOL_VERSION,
  HELP_TIMEOUT_MS,
  OUTPUT_TAIL_LIMIT,
  VERSION_TIMEOUT_MS,
} from './constants'
import { claudeManifest } from './manifest'
import { collect, errMsg, readCliVersion, type ClaudeOptions } from './process'

const REQUIRED_FLAGS = ['--print', '--output-format'] as const

export async function probeClaudeRuntime(
  ctx: ExecutorContext,
  options: ClaudeOptions = {},
): Promise<RuntimeProbe> {
  const { sdk, runtime } = ctx
  const command = runtime.command
  const versionTimeout = options.timeouts?.version ?? VERSION_TIMEOUT_MS
  const helpTimeout = options.timeouts?.help ?? HELP_TIMEOUT_MS

  const started = sdk.now()
  const checkedAt = new Date(sdk.now()).toISOString()
  const elapsed = (): number => sdk.now() - started

  const resolved = sdk.process.resolve(command)
  if (!resolved.path) {
    return {
      state: 'unavailable',
      path: null,
      cliVersion: null,
      protocolVersion: null,
      pluginVersion: null,
      error: resolved.error ?? `找不到可执行文件：${command}`,
      output: '',
      elapsedMs: elapsed(),
      checkedAt,
    }
  }

  const cliVersion = await readCliVersion(sdk, command, versionTimeout)
  const collected = await collect(sdk, command, ['--help'], helpTimeout)
  const diagnostic = tail(collected.stderr.trim() || collected.stdout.trim(), OUTPUT_TAIL_LIMIT)

  const unavailable = (error: string): RuntimeProbe => ({
    state: 'unavailable',
    path: resolved.path,
    cliVersion,
    protocolVersion: null,
    pluginVersion: null,
    error,
    output: diagnostic,
    elapsedMs: elapsed(),
    checkedAt,
  })

  if (collected.spawnError) {
    return unavailable(
      withStderr(
        `启动探测失败：${errMsg(collected.spawnError)}`,
        collected.stderr,
        'claude stderr',
      ),
    )
  }
  if (collected.timedOut) {
    return unavailable(
      withStderr(`探测超时（${helpTimeout}ms）`, collected.stderr, 'claude stderr'),
    )
  }

  const missing = REQUIRED_FLAGS.filter((flag) => !collected.stdout.includes(flag))
  if (missing.length > 0) {
    return unavailable(
      withStderr(
        `claude --help 未列出必需参数：${missing.join(' ')}（CLI 过旧或不是 Claude Code？）`,
        collected.stderr,
        'claude stderr',
      ),
    )
  }

  return {
    state: 'ready',
    path: resolved.path,
    cliVersion,
    // Claude 的 stream-json 帧不带版本，使用插件自有兼容版本。
    protocolVersion: CLAUDE_PROTOCOL_VERSION,
    pluginVersion: claudeManifest.version,
    error: null,
    output: diagnostic,
    elapsedMs: elapsed(),
    checkedAt,
  }
}
