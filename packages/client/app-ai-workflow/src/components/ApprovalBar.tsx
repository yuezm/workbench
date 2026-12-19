import type { ReactElement } from 'react'
import { ChevronRightIcon } from 'lucide-react'
import type { Card } from '@workbench/protocol/entities'
import { badgeCls } from '@workbench/client-ui-kit/panel'
import { cn } from '@workbench/client-ui-kit/cn'
import { groupNotices, isNoticeCard } from '../model/cards'

const targetOf = (card: Card): 'task' | null => (card.taskId !== null ? 'task' : null)

const TARGET_LABEL: Record<'task', string> = { task: '任务' }

export interface ApprovalBarProps {
  cards: Card[]
  onOpen: (card: Card) => void
}

/** 顶栏只列标题：正文与选项留在任务详情；待审批逐卡列，通知按落点与文案合并 */
export function ApprovalBar({ cards, onOpen }: ApprovalBarProps): ReactElement | null {
  if (cards.length === 0) return null

  const pending = cards.filter((card) => !isNoticeCard(card))
  const notices = groupNotices(cards.filter(isNoticeCard))

  return (
    <div className="mx-4 mt-3 flex flex-col gap-2">
      {pending.length > 0 && (
        <section
          aria-label="待审批"
          className="rounded-xl border border-warning/20 bg-warning/[0.06] px-3 py-2"
        >
          <SectionHead label="待审批" count={pending.length} tone="text-warning" />
          <ul className="mt-1 flex flex-col">
            {pending.map((card) => (
              <li key={card.id}>
                <Row
                  card={card}
                  note={card.options.length > 0 ? `${card.options.length} 项待选` : null}
                  onOpen={onOpen}
                />
              </li>
            ))}
          </ul>
        </section>
      )}

      {notices.length > 0 && (
        <section aria-label="通知" className="rounded-xl border border-border bg-card px-3 py-2">
          <SectionHead label="通知" count={notices.length} tone="text-faint-foreground" />
          <ul className="mt-1 flex flex-col">
            {notices.map((group) => (
              <li key={group.id}>
                <Row
                  card={group.notice}
                  note={group.cards.length > 1 ? `×${group.cards.length}` : null}
                  onOpen={onOpen}
                />
              </li>
            ))}
          </ul>
        </section>
      )}
    </div>
  )
}

function Row({
  card,
  note,
  onOpen,
}: {
  card: Card
  note: string | null
  onOpen: (card: Card) => void
}): ReactElement {
  const target = targetOf(card)
  const content = (
    <>
      <span className="min-w-0 flex-1 truncate text-base font-medium text-foreground">
        {card.title}
      </span>
      {note !== null && (
        <span className={cn(badgeCls, 'shrink-0')} aria-hidden={note.startsWith('×')}>
          {note}
        </span>
      )}
      {target !== null && (
        <>
          <span className="shrink-0 text-xs text-faint-foreground">{TARGET_LABEL[target]}</span>
          <ChevronRightIcon
            className="size-3.5 shrink-0 text-faint-foreground"
            aria-hidden="true"
          />
        </>
      )}
    </>
  )

  if (target === null) {
    return (
      <div className="flex w-full items-center gap-2 rounded-md px-1.5 py-1 text-left">
        {content}
      </div>
    )
  }

  return (
    <button
      type="button"
      onClick={() => onOpen(card)}
      className="flex w-full items-center gap-2 rounded-md border border-border bg-muted px-2 py-1 text-left transition-colors hover:bg-accent focus-visible:ring-2 focus-visible:ring-ring/60 focus-visible:outline-none"
    >
      {content}
    </button>
  )
}

function SectionHead({
  label,
  count,
  tone,
}: {
  label: string
  count: number
  tone: string
}): ReactElement {
  return (
    <div className="flex items-center gap-2">
      <span className={cn('text-xs font-medium', tone)}>{label}</span>
      <span className={cn(badgeCls, 'tabular-nums')}>{count}</span>
    </div>
  )
}
