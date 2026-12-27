/** Claude Code 没有列模型的子命令：内置官方别名目录；其它模型（网关 / 固定版本）在界面手填 provider/model。 */
import type { RuntimeModelOption } from '@workbench/protocol/entities'

/** 官方 model-config 文档：当前别名解析到的模型支持五档思考强度，模型缺省 effort 为 medium。 */
const THINKING_LEVELS = ['low', 'medium', 'high', 'xhigh', 'max']

/** `default` 由智能体的「默认」空项承担，`best` 等同 `opus`；`[1m]` 别名带方括号，会被模型 id 归一当显示后缀剥掉，不列出。 */
const ALIASES: ReadonlyArray<{ alias: string; label: string }> = [
  { alias: 'opus', label: 'Opus（推荐）' },
  { alias: 'sonnet', label: 'Sonnet（轻量任务）' },
  { alias: 'haiku', label: 'Haiku（快速）' },
  { alias: 'fable', label: 'Fable（最强，长任务）' },
  { alias: 'opusplan', label: 'OpusPlan（计划 Opus / 执行 Sonnet）' },
]

export function listClaudeModels(): RuntimeModelOption[] {
  return ALIASES.map(({ alias, label }) => ({
    id: `anthropic/${alias}`,
    label,
    provider: 'anthropic',
    default: false,
    thinkingLevels: [...THINKING_LEVELS],
    defaultThinkingLevel: 'medium',
  }))
}
