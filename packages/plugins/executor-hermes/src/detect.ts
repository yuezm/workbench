/** 只经 sdk.process 扫描本机候选，保持零副作用；executorKey/supported 由注册表汇总填写。 */
import type { DetectedRuntime } from '@workbench/protocol/entities'
import type { DetectContext } from '@workbench/capabilities/types'
import { CLI_CANDIDATES } from '@workbench/plugins-kit/cli-catalog'

/** 清单缺席时按此命令名回退，保持插件可独立测试。 */
const HERMES_COMMAND = 'hermes'
const HERMES_LABEL = 'Hermes Agent'

export function detectHermes(ctx: DetectContext): DetectedRuntime[] {
  const candidate = CLI_CANDIDATES.find((item) => item.command === HERMES_COMMAND) ?? {
    command: HERMES_COMMAND,
    label: HERMES_LABEL,
  }
  const dirs = ctx.sdk.process.scanDirs()
  const path = ctx.sdk.process.findInDirs(candidate.command, dirs)
  if (path === null) return []
  return [
    {
      command: candidate.command,
      label: candidate.label,
      path,
      // executorKey/supported 由注册表回填，插件只报检测到的命令。
      executorKey: '',
      supported: false,
    },
  ]
}
