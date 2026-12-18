import type { ExecutorPlugin } from '@workbench/capabilities/types'
import { detectHermes } from './detect'
import { listHermesModels } from './models'
import { probeHermesRuntime } from './probe'
import { executeHermesRun } from './run'

export { hermesManifest } from './manifest'

export const hermesPlugin: ExecutorPlugin = {
  detect: (ctx) => detectHermes(ctx),
  probe: (ctx) => probeHermesRuntime(ctx),
  models: (ctx) => listHermesModels(ctx),
  run: (ctx, turn, io) => executeHermesRun(ctx, turn, io),
}
