import { useEffect, useId, useState, type KeyboardEvent, type ReactElement } from 'react'
import { SearchIcon, SearchXIcon } from 'lucide-react'
import { cn } from '@workbench/client-ui-kit/cn'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogTitle,
} from '@workbench/client-ui-primitives/dialog'
import { Input } from '@workbench/client-ui-primitives/input'
import {
  filterPaletteCommands,
  groupPaletteCommands,
  movePaletteIndex,
  type PaletteCommand,
} from '../model/palette'

interface CommandPaletteProps {
  commands: readonly PaletteCommand[]
  onClose: () => void
}

/** 命令面板：搜索、分组列出、↑↓ 选择、Enter 执行、Esc 关闭（由 Radix Dialog 承接） */
export function CommandPalette({ commands, onClose }: CommandPaletteProps): ReactElement {
  const [query, setQuery] = useState('')
  const [currentIndex, setCurrentIndex] = useState(0)
  const listId = useId()
  const optionId = (id: string): string => `${listId}-option-${id}`
  const sections = groupPaletteCommands(filterPaletteCommands(commands, query))
  const flat = sections.flatMap((section) => section.commands)
  /** 过滤后结果变少时把下标收回到末项，保证 active 始终命中可见项 */
  const activeIndex = Math.min(currentIndex, flat.length - 1)
  const active = flat.at(activeIndex)
  const activeId = active === undefined ? undefined : optionId(active.id)

  const runCommand = (command: PaletteCommand): void => {
    onClose()
    command.run()
  }

  const move = (delta: 1 | -1): void => {
    if (flat.length === 0) return
    setCurrentIndex(movePaletteIndex(activeIndex, delta, flat.length))
  }

  const onInputKeyDown = (event: KeyboardEvent<HTMLInputElement>): void => {
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault()
      move(event.key === 'ArrowDown' ? 1 : -1)
      return
    }
    if (event.key === 'Enter' && active !== undefined) {
      event.preventDefault()
      runCommand(active)
    }
  }

  useEffect(() => {
    if (active === undefined) return
    document.getElementById(`${listId}-option-${active.id}`)?.scrollIntoView?.({ block: 'nearest' })
  }, [active, listId])

  return (
    <Dialog open onOpenChange={onClose}>
      <DialogContent
        showCloseButton={false}
        className="flex max-h-[70vh] flex-col gap-0 overflow-hidden p-0 sm:max-w-xl"
      >
        <DialogTitle className="sr-only">命令面板</DialogTitle>
        <DialogDescription className="sr-only">
          搜索并执行操作、跳转页面或切换工作区、工作流与任务
        </DialogDescription>

        <div className="border-b border-border p-2">
          <div className="relative">
            <SearchIcon
              aria-hidden="true"
              className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted-foreground"
            />
            <Input
              autoFocus
              role="combobox"
              aria-label="搜索命令"
              aria-expanded="true"
              aria-controls={listId}
              aria-autocomplete="list"
              aria-activedescendant={activeId}
              placeholder="搜索命令、工作区、工作流或任务…"
              className="pl-9"
              value={query}
              onChange={(event) => {
                setQuery(event.target.value)
                setCurrentIndex(0)
              }}
              onKeyDown={onInputKeyDown}
            />
          </div>
        </div>

        <div
          id={listId}
          role="listbox"
          aria-label="命令结果"
          className="min-h-0 flex-1 overflow-y-auto overscroll-contain p-2"
        >
          {sections.length === 0 ? (
            <div className="flex flex-col items-center gap-1 px-4 py-8 text-center">
              <SearchXIcon aria-hidden="true" className="size-5 text-faint-foreground" />
              <p className="text-sm font-medium text-foreground">没有匹配的命令</p>
              <p className="text-xs text-muted-foreground">换个关键词试试，或按 Esc 关闭</p>
            </div>
          ) : (
            sections.map((section) => (
              <div
                key={section.group}
                role="group"
                aria-label={section.group}
                className="pb-1 last:pb-0"
              >
                <div
                  aria-hidden="true"
                  className="px-2 py-1 text-xs font-medium text-muted-foreground"
                >
                  {section.group}
                </div>
                {section.commands.map((command) => {
                  const selected = command.id === active?.id
                  return (
                    <button
                      key={command.id}
                      id={optionId(command.id)}
                      type="button"
                      role="option"
                      tabIndex={-1}
                      aria-selected={selected}
                      className={cn(
                        'flex w-full items-center gap-2 rounded-md px-2 py-2 text-left transition-colors duration-150 outline-none',
                        selected
                          ? 'bg-accent text-accent-foreground'
                          : 'text-foreground hover:bg-accent',
                      )}
                      onMouseEnter={() => setCurrentIndex(flat.indexOf(command))}
                      onClick={() => runCommand(command)}
                    >
                      <span className="min-w-0 flex-1">
                        <span className="block truncate text-sm font-medium">{command.label}</span>
                        {command.description !== undefined && (
                          <span className="block truncate text-xs text-muted-foreground">
                            {command.description}
                          </span>
                        )}
                      </span>
                      {command.shortcut !== undefined && (
                        <kbd className="shrink-0 rounded-sm border border-border bg-muted px-1.5 py-0.5 text-xs text-muted-foreground">
                          {command.shortcut}
                        </kbd>
                      )}
                    </button>
                  )
                })}
              </div>
            ))
          )}
        </div>

        <div className="flex items-center gap-3 border-t border-border px-4 py-2 text-xs text-muted-foreground">
          <span>↑↓ 选择</span>
          <span>Enter 执行</span>
          <span>Esc 关闭</span>
        </div>
      </DialogContent>
    </Dialog>
  )
}
