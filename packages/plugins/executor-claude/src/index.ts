/** 依赖只经 sdk/protocol 注入；模型目录为内置官方别名，不调 CLI。 */
import type { ExecutorPlugin } from '@workbench/capabilities/types'
import { detectClaude } from './detect'
import { listClaudeModels } from './models'
import { probeClaudeRuntime } from './probe'
import { executeClaudeRun } from './run'

export { claudeManifest } from './manifest'

export const claudePlugin: ExecutorPlugin = {
  detect: (ctx) => detectClaude(ctx),
  probe: (ctx) => probeClaudeRuntime(ctx),
  models: () => Promise.resolve(listClaudeModels()),
  run: (ctx, turn, io) => executeClaudeRun(ctx, turn, io),
}
