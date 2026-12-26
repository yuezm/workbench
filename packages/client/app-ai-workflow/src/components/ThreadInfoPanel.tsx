import type { ReactElement } from 'react'
import { CalendarDaysIcon, CircleDotIcon, GaugeIcon, HandIcon, Link2Icon } from 'lucide-react'
import type { ThreadRow } from '@workbench/protocol/thread'
import { formatLocalDateTime } from '@workbench/client-ui-kit/time'
import { sourceLabel } from '../model/display'
import { InfoMetaRow } from './InfoMetaRow'
import { ThreadIcon } from './icons'

export interface ThreadInfoPanelProps {
  thread: ThreadRow
}

export function ThreadInfoPanel({ thread }: ThreadInfoPanelProps): ReactElement {
  return (
    <section
      aria-label="线程信息"
      className="flex flex-col gap-2 rounded-xl border border-border bg-card px-4 py-3"
    >
      <h3 className="text-sm font-medium text-foreground">线程信息</h3>
      <dl className="flex flex-col gap-1.5">
        <InfoMetaRow
          icon={<HandIcon className="size-3" aria-hidden="true" />}
          label="来源"
          value={sourceLabel(thread.source)}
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
          shorten
          copyLabel="复制线程 ID"
        />
      </dl>
    </section>
  )
}
