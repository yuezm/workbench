/** 有意不实现 models()：Claude 没有稳定模型目录，缺省空列表；依赖只经 sdk/protocol 注入。 */
import type { ExecutorPlugin } from '@workbench/capabilities/types'
import { detectClaude } from './detect'
import { probeClaudeRuntime } from './probe'
import { executeClaudeRun } from './run'

export { claudeManifest } from './manifest'

export const claudePlugin: ExecutorPlugin = {
  detect: (ctx) => detectClaude(ctx),
  probe: (ctx) => probeClaudeRuntime(ctx),
  run: (ctx, turn, io) => executeClaudeRun(ctx, turn, io),
}
