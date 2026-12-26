import type { ReactElement } from 'react'
import { CalendarDaysIcon, CopyIcon, FingerprintIcon, HandIcon, TagIcon } from 'lucide-react'
import type { Task, TaskPhase } from '@workbench/protocol/entities'
import { formatLocalDateTime } from '@workbench/client-ui-kit/time'
import { InfoMetaRow } from './InfoMetaRow'
import { ThreadIcon } from './icons'

const ORIGIN_LABEL: Record<Task['origin'], string> = {
  manual: '手工创建',
  rule: '规则创建',
  handoff: '跨工作流交接',
  spawn: 'Agent 派生',
}

export interface TaskInfoPanelProps {
  task: Task
  stageName: string | undefined
  phase: TaskPhase
}

export function TaskInfoPanel({ task }: TaskInfoPanelProps): ReactElement {
  const copyId = (): void => {
    void navigator.clipboard?.writeText(task.id)
  }

  return (
    <section
      aria-label="任务信息"
      className="flex flex-col gap-2 rounded-xl border border-border bg-card bg-linear-to-b from-highlight/[0.04] to-transparent px-4 py-3"
    >
      <div className="flex items-center gap-2">
        <h3 className="text-sm font-semibold text-foreground">任务信息</h3>
        <button
          type="button"
          aria-label="复制任务 ID"
          onClick={copyId}
          className="ml-auto inline-flex size-6 items-center justify-center rounded-md text-faint-foreground hover:bg-accent hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring/60 focus-visible:outline-none"
        >
          <CopyIcon className="size-3.5" aria-hidden="true" />
        </button>
      </div>
      <dl className="flex flex-col gap-1.5">
        <InfoMetaRow
          icon={<HandIcon className="size-3" aria-hidden="true" />}
          label="来源"
          value={ORIGIN_LABEL[task.origin]}
        />
        <InfoMetaRow
          icon={<CalendarDaysIcon className="size-3" aria-hidden="true" />}
          label="创建"
          value={formatLocalDateTime(task.createdAt)}
        />
        <InfoMetaRow
          icon={<ThreadIcon className="size-3" />}
          label="线程"
          value={task.threadId ?? '未挂线程'}
          mono={task.threadId !== null}
        />
        <InfoMetaRow
          icon={<FingerprintIcon className="size-3" aria-hidden="true" />}
          label="任务 ID"
          value={task.id}
          mono
        />
        {task.labels.length > 0 && (
          <div className="flex items-center gap-2">
            <dt className="flex w-[3.75rem] shrink-0 items-center gap-1 text-xs text-faint-foreground">
              <TagIcon className="size-3" aria-hidden="true" />
              标签
            </dt>
            <dd className="min-w-0 flex-1">
              <ul aria-label="标签" className="flex flex-wrap gap-1">
                {task.labels.map((label) => (
                  <li key={label} className="text-xs text-muted-foreground">
                    {label}
                  </li>
                ))}
              </ul>
            </dd>
          </div>
        )}
      </dl>
    </section>
  )
}
