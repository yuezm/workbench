/** 仅做 Claude 的 argv 绑定；子进程骨架复用 executor-kit，环境基线由宿主注入。 */
import type { Sdk } from '@workbench/capabilities/types'
import {
  collect as collectOnce,
  readCliVersion as readVersionOnce,
  type Collected,
} from '@workbench/plugins-kit/executor-kit'
import { OUTPUT_TAIL_LIMIT, VERSION_TIMEOUT_MS } from './constants'

export { errMsg, startProcess } from '@workbench/plugins-kit/executor-kit'
export type { Collected, Started } from '@workbench/plugins-kit/executor-kit'

/** 仅测试覆盖超时/宽限；生产使用 constants.ts 缺省。 */
export interface ClaudeOptions {
  timeouts?: { version?: number; help?: number; run?: number }
  grace?: { kill?: number }
}

export const collect = (
  sdk: Sdk,
  command: string,
  extraArgs: string[],
  timeoutMs: number,
): Promise<Collected> =>
  collectOnce(sdk, command, extraArgs, { timeoutMs, tailLimit: OUTPUT_TAIL_LIMIT })

export const readCliVersion = (
  sdk: Sdk,
  command: string,
  timeoutMs = VERSION_TIMEOUT_MS,
): Promise<string | null> =>
  readVersionOnce(sdk, command, ['--version'], { timeoutMs, tailLimit: OUTPUT_TAIL_LIMIT })
