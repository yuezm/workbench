/** 有意不实现 detect，避免与 dsh 抢同名命令；probe 是 runtime.create 的前置条件。 */
import type { ExecutorPlugin } from '@workbench/capabilities/types'
import { probeCommandRuntime } from './probe'
import { executeCommandRun } from './run'

export { commandManifest } from './manifest'

export const commandPlugin: ExecutorPlugin = {
  probe: (ctx) => probeCommandRuntime(ctx),
  run: (ctx, turn, io) => executeCommandRun(ctx, turn, io),
}
