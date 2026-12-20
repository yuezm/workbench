import type { ReactElement } from 'react'
import {
  CalendarDaysIcon,
  CircleDotIcon,
  CopyIcon,
  GaugeIcon,
  HandIcon,
  Link2Icon,
} from 'lucide-react'
import type { ThreadRow } from '@workbench/protocol/thread'
import { formatLocalDateTime } from '@workbench/client-ui-kit/time'
import { InfoMetaRow } from './InfoMetaRow'
import { ThreadIcon } from './icons'

export interface ThreadInfoPanelProps {
  thread: ThreadRow
}

export function ThreadInfoPanel({ thread }: ThreadInfoPanelProps): ReactElement {
  const copyId = (): void => {
    void navigator.clipboard?.writeText(thread.id)
  }

  return (
    <section
      aria-label="线程信息"
      className="flex flex-col gap-2 rounded-xl border border-border bg-card px-4 py-3"
    >
      <div className="flex items-center gap-2">
        <h3 className="text-sm font-medium text-foreground">线程信息</h3>
        <button
          type="button"
          aria-label="复制线程 ID"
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
          value={thread.source}
          mono
        />
        <InfoMetaRow
          icon={<Link2Icon className="size-3" aria-hidden="true" />}
          label="外部入口"
          value={thread.externalRef ?? '未绑定'}
          mono={thread.externalRef !== null}
        />
        <InfoMetaRow
          icon={<CircleDotIcon className="size-3" aria-hidden="true" />}
          label="状态"
          value={thread.status === 'closed' ? '已归档' : '进行中'}
        />
        <InfoMetaRow
          icon={<GaugeIcon className="size-3" aria-hidden="true" />}
          label="并发"
          value={String(thread.concurrency)}
        />
        <InfoMetaRow
          icon={<CalendarDaysIcon className="size-3" aria-hidden="true" />}
          label="创建"
          value={formatLocalDateTime(thread.createdAt)}
        />
        <InfoMetaRow
          icon={<ThreadIcon className="size-3" />}
          label="线程 ID"
          value={thread.id}
          mono
        />
      </dl>
    </section>
  )
}
