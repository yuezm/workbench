import type { ExecutorPlugin } from '@workbench/capabilities/types'
import { detectDsh } from './detect'
import { listDshModels } from './models'
import { probeDshRuntime } from './probe'
import { executeDshRun } from './run'

export { dshManifest } from './manifest'

export const dshPlugin: ExecutorPlugin = {
  detect: (ctx) => detectDsh(ctx),
  probe: (ctx) => probeDshRuntime(ctx),
  models: (ctx) => listDshModels(ctx),
  run: (ctx, turn, io) => executeDshRun(ctx, turn, io),
}
