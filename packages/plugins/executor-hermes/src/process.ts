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
export interface HermesOptions {
  timeouts?: {
    probe?: number
    version?: number
    models?: number
    run?: number
    request?: number
  }
  grace?: { cancel?: number; kill?: number }
}

export const collect = (
  sdk: Sdk,
  command: string,
  extraArgs: string[],
  timeoutMs: number,
): Promise<Collected> =>
  collectOnce(sdk, command, extraArgs, { timeoutMs, tailLimit: OUTPUT_TAIL_LIMIT })

/** 只取输出中第一段 semver；括号里的日期也形似版本号，不能误取。 */
export const readCliVersion = (
  sdk: Sdk,
  command: string,
  timeoutMs = VERSION_TIMEOUT_MS,
): Promise<string | null> =>
  readVersionOnce(sdk, command, ['--version'], { timeoutMs, tailLimit: OUTPUT_TAIL_LIMIT })
