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
export interface DshOptions {
  timeouts?: { probe?: number; version?: number; models?: number; run?: number }
  grace?: { cancel?: number; kill?: number }
}

/** 智能体变量先铺开，权限与会话根后覆盖，防止配置放宽权限；返回值是增量，必须由宿主补齐 PATH/PATHEXT。 */
export function dshEnv(
  permissionMode: string,
  sessionRoot: string | null,
  extra: Record<string, string> = {},
): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = { ...extra, DSH_PERMISSION_MODE: permissionMode }
  // 会话根由宿主判定：有值覆盖，未配置则删掉智能体写入的同名键。
  if (sessionRoot) env.MULTICA_DSH_SESSION_ROOT = sessionRoot
  else delete env.MULTICA_DSH_SESSION_ROOT
  return env
}

/** 每条一次性命令都带 --profile <profile>，其余参数原样追加。 */
export const collect = (
  sdk: Sdk,
  command: string,
  profile: string,
  extraArgs: string[],
  timeoutMs: number,
): Promise<Collected> =>
  collectOnce(sdk, command, ['--profile', profile, ...extraArgs], {
    timeoutMs,
    tailLimit: OUTPUT_TAIL_LIMIT,
  })

export const readCliVersion = (
  sdk: Sdk,
  command: string,
  profile: string,
  timeoutMs = VERSION_TIMEOUT_MS,
): Promise<string | null> =>
  readVersionOnce(sdk, command, ['--profile', profile, '--version'], {
    timeoutMs,
    tailLimit: OUTPUT_TAIL_LIMIT,
  })
