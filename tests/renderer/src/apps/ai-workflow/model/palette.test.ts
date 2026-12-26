import { describe, expect, it } from 'vitest'
import {
  filterPaletteCommands,
  groupPaletteCommands,
  movePaletteIndex,
  type PaletteCommand,
} from '@workbench/client-app-ai-workflow/model/palette'

const noop = (): void => {}

const commands: PaletteCommand[] = [
  {
    id: 'new-task',
    group: '操作',
    label: '新建任务',
    description: '在当前工作区创建任务',
    shortcut: 'C',
    run: noop,
  },
  { id: 'board', group: '导航', label: '打开看板', description: '回到当前工作流看板', run: noop },
  { id: 'rules', group: '导航', label: '设置：规则', description: '打开设置栏目', run: noop },
  { id: 'task-a', group: '任务', label: '打开任务：任务A', run: noop },
]

describe('filterPaletteCommands', () => {
  it('空查询返回全部命令的副本，不共享原数组', () => {
    const all = filterPaletteCommands(commands, '')
    expect(all).toEqual(commands)
    expect(all).not.toBe(commands)
    expect(filterPaletteCommands(commands, '   ')).toEqual(commands)
  })

  it('查询忽略大小写与首尾空白，匹配组名、标题与说明', () => {
    expect(filterPaletteCommands(commands, ' 规则 ').map((command) => command.id)).toEqual([
      'rules',
    ])
    expect(filterPaletteCommands(commands, '打开设置').map((command) => command.id)).toEqual([
      'rules',
    ])
    expect(filterPaletteCommands(commands, '操作').map((command) => command.id)).toEqual([
      'new-task',
    ])
    expect(filterPaletteCommands(commands, '任务').map((command) => command.id)).toEqual([
      'new-task',
      'task-a',
    ])
  })

  it('没有说明的命令不因说明匹配，大小写不敏感', () => {
    const upper: PaletteCommand[] = [{ id: 'k', group: '任务', label: 'Open ABC', run: noop }]
    expect(filterPaletteCommands(upper, 'abc').map((command) => command.id)).toEqual(['k'])
    expect(filterPaletteCommands(commands, '不存在的关键词')).toEqual([])
  })
})

describe('groupPaletteCommands', () => {
  it('相邻同组合并成一段，换组另起一段', () => {
    expect(groupPaletteCommands(commands).map((section) => section.group)).toEqual([
      '操作',
      '导航',
      '任务',
    ])
    const sections = groupPaletteCommands(commands)
    expect(sections[1].commands.map((command) => command.id)).toEqual(['board', 'rules'])
  })

  it('非相邻的同名组各自成段，空列表返回空段', () => {
    const interleaved: PaletteCommand[] = [
      { id: 'a', group: '任务', label: 'A', run: noop },
      { id: 'b', group: '导航', label: 'B', run: noop },
      { id: 'c', group: '任务', label: 'C', run: noop },
    ]
    expect(groupPaletteCommands(interleaved).map((section) => section.commands.length)).toEqual([
      1, 1, 1,
    ])
    expect(groupPaletteCommands([])).toEqual([])
  })
})

describe('movePaletteIndex', () => {
  it('上下移动并首尾环绕，空列表固定为 0', () => {
    expect(movePaletteIndex(0, 1, 3)).toBe(1)
    expect(movePaletteIndex(2, 1, 3)).toBe(0)
    expect(movePaletteIndex(0, -1, 3)).toBe(2)
    expect(movePaletteIndex(1, -1, 3)).toBe(0)
    expect(movePaletteIndex(0, 1, 0)).toBe(0)
    expect(movePaletteIndex(4, -1, 0)).toBe(0)
  })
})
