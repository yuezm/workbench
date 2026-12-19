import type { ReactElement } from 'react'
import { PencilIcon, PlusIcon, WorkflowIcon } from 'lucide-react'
import type { WorkflowWithStages } from '@workbench/protocol/entities'
import { Button } from '@workbench/client-ui-primitives/button'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@workbench/client-ui-primitives/select'

interface WorkflowSwitcherProps {
  workflows: WorkflowWithStages[]
  activeId: string | undefined
  onSelect: (id: string) => void
  onNew?: () => void
  onEdit?: () => void
}

function StageRail({ workflow }: { workflow: WorkflowWithStages }): ReactElement {
  return (
    <div
      className="mt-2 flex items-center gap-1 px-0.5"
      aria-hidden="true"
      title={workflow.stages.map((stage) => stage.name).join(' → ')}
    >
      {workflow.stages.map((stage, index) => (
        <span key={`${stage.id}-${index}`} className="flex min-w-0 flex-1 items-center gap-1">
          {index > 0 && <span className="h-px flex-1 bg-border" />}
          <span className="size-1.5 shrink-0 rounded-full bg-muted-foreground" />
        </span>
      ))}
    </div>
  )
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
      <div className="min-w-0 flex-1 rounded-xl border border-border bg-card px-2.5 py-2">
        <div className="flex items-center gap-2">
          <WorkflowIcon className="size-4 shrink-0 text-faint-foreground" aria-hidden="true" />
          <Select value={active?.id ?? ''} onValueChange={onSelect}>
            <SelectTrigger
              aria-label="选择工作流"
              size="sm"
              className="h-6 w-auto min-w-0 flex-1 border-0 bg-transparent px-0 text-sm font-medium hover:border-0 focus:bg-transparent"
            >
              <SelectValue placeholder="未选择" />
            </SelectTrigger>
            <SelectContent>
              {workflows.map((w, index) => (
                <SelectItem key={`${w.id}-${index}`} value={w.id}>
                  {w.name}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
          {active && (
            <span className="shrink-0 text-xs whitespace-nowrap text-faint-foreground tabular-nums">
              {active.stages.length} 阶段
            </span>
          )}
        </div>
        {active && <StageRail workflow={active} />}
      </div>

      {onNew && (
        <Button
          variant="default"
          size="icon-sm"
          aria-label="新建工作流"
          title="新建工作流"
          onClick={onNew}
        >
          <PlusIcon className="size-4" />
        </Button>
      )}
      {onEdit && (
        <Button
          variant="secondary"
          size="icon-sm"
          aria-label="编辑"
          title="编辑"
          disabled={!hasActive}
          onClick={onEdit}
        >
          <PencilIcon className="size-4" />
        </Button>
      )}
    </div>
  )
}
