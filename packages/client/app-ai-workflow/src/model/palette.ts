/** 命令面板的纯逻辑：过滤、按组归并、键盘环绕；组件只管渲染与执行 */
export type PaletteGroup = '操作' | '导航' | '工作区' | '工作流' | '任务'

export interface PaletteCommand {
  id: string
  group: PaletteGroup
  label: string
  description?: string
  shortcut?: string
  run: () => void
}

export interface PaletteSection {
  group: PaletteGroup
  commands: PaletteCommand[]
}

export function filterPaletteCommands(
  commands: readonly PaletteCommand[],
  query: string,
): PaletteCommand[] {
  const needle = query.trim().toLowerCase()
  if (needle === '') return [...commands]
  return commands.filter((command) =>
    [command.group, command.label, command.description].some(
      (text) => text !== undefined && text.toLowerCase().includes(needle),
    ),
  )
}

/** 相邻同组合并成一段，保持命令原有顺序 */
export function groupPaletteCommands(commands: readonly PaletteCommand[]): PaletteSection[] {
  const sections: PaletteSection[] = []
  for (const command of commands) {
    const last = sections.at(-1)
    if (last !== undefined && last.group === command.group) {
      last.commands.push(command)
    } else {
      sections.push({ group: command.group, commands: [command] })
    }
  }
  return sections
}

/** 上下键环绕移动；空列表回到 0 */
export function movePaletteIndex(current: number, delta: number, total: number): number {
  if (total === 0) return 0
  return (current + delta + total) % total
}
