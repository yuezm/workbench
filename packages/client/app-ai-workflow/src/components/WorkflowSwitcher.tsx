import type { ReactElement } from 'react'
import { PlusIcon } from 'lucide-react'
import type { WorkflowWithStages } from '@workbench/protocol/entities'
import { Button } from '@workbench/client-ui-primitives/button'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@workbench/client-ui-primitives/select'
import { EditIcon, WorkflowIcon } from './icons'

interface WorkflowSwitcherProps {
  workflows: WorkflowWithStages[]
  activeId: string | undefined
  onSelect: (id: string) => void
  onNew?: () => void
  onEdit?: () => void
}

export function WorkflowSwitcher({
  workflows,
  activeId,
  onSelect,
  onNew,
  onEdit,
}: WorkflowSwitcherProps): ReactElement {
  const active = workflows.find((w) => w.id === activeId)
  const hasActive = active !== undefined
  return (
    <div className="flex items-center gap-2">
      <Select value={active?.id ?? ''} onValueChange={onSelect}>
        <SelectTrigger
          aria-label="选择工作流"
          className="w-full min-w-0 flex-1 rounded-xl border-border bg-card px-2.5 text-sm font-medium text-foreground transition-colors duration-150 hover:border-input dark:bg-card"
        >
          <WorkflowIcon className="size-3.5 shrink-0 translate-y-px text-faint-foreground" />
          <span className="min-w-0 flex-1 truncate">
            <SelectValue placeholder="未选择" />
          </span>
          {active && (
            <span className="shrink-0 text-xs font-normal whitespace-nowrap text-faint-foreground tabular-nums">
              {active.stages.length} 阶段
            </span>
          )}
        </SelectTrigger>
        <SelectContent
          position="popper"
          align="start"
          className="w-(--radix-select-trigger-width) rounded-lg"
        >
          {workflows.map((w, index) => (
            <SelectItem
              key={`${w.id}-${index}`}
              value={w.id}
              className="[&>span:last-child]:min-w-0 [&>span:last-child]:flex-1"
            >
              <span className="block truncate">{w.name}</span>
            </SelectItem>
          ))}
        </SelectContent>
      </Select>

      {onNew && (
        <Button variant="default" size="icon-sm" aria-label="新建工作流" onClick={onNew}>
          <PlusIcon className="size-4" />
        </Button>
      )}
      {onEdit && (
        <Button
          variant="ghost"
          size="icon-sm"
          aria-label="编辑"
          disabled={!hasActive}
          onClick={onEdit}
        >
          <EditIcon className="size-3.5" />
        </Button>
      )}
    </div>
  )
}
