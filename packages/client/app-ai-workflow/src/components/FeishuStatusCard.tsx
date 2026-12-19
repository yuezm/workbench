import type { ReactElement } from 'react'
import type { LarkStatusView } from '@workbench/protocol/ipc'
import { Button } from '@workbench/client-ui-primitives/button'
import { Tooltip, TooltipContent, TooltipTrigger } from '@workbench/client-ui-primitives/tooltip'
import { cn } from '@workbench/client-ui-kit/cn'
import { statusToneOf } from '../model/feishu-connections'

export interface FeishuStatusCardProps {
  status: LarkStatusView | null
  error: string | null
  busy: boolean
  onRefresh: () => void
}

function Meta({
  label,
  value,
  mono = false,
  title,
}: {
  label: string
  value: string
  mono?: boolean
  title?: string
}): ReactElement {
  return (
    <div className="flex min-w-0 flex-col gap-0.5">
      <dt className="text-xs text-faint-foreground">{label}</dt>
      <Tooltip>
        <TooltipTrigger asChild>
          <dd className={cn('truncate text-xs text-muted-foreground', mono && 'font-mono')}>
            {value}
          </dd>
        </TooltipTrigger>
        <TooltipContent>{title ?? value}</TooltipContent>
      </Tooltip>
    </div>
  )
}

export function FeishuStatusCard({
  status,
  error,
  busy,
  onRefresh,
}: FeishuStatusCardProps): ReactElement {
  const tone = statusToneOf(status, error)
  const appId = status?.appId ?? ''
  const foreign = status?.foreign ?? null
  const hint = status?.hint ?? null
  const conflict = status?.conflict === true

  return (
    <section className="flex flex-col gap-3 rounded-xl border border-border bg-muted px-4 py-3">
      <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
        <span
          aria-hidden="true"
          className={cn(
            'size-2 shrink-0 rounded-full',
            tone === null ? 'bg-muted-foreground' : tone.dotCls,
          )}
        />
        <span
          className={cn(
            'text-sm font-medium',
            tone === null ? 'text-muted-foreground' : tone.textCls,
          )}
        >
          {tone === null ? '探测中' : tone.text}
        </span>
        <span className="text-xs text-faint-foreground">当前应用</span>
        <span className="truncate font-mono text-xs text-muted-foreground">
          {appId === '' ? '—' : appId}
        </span>
        <Button
          type="button"
          variant="quiet"
          size="sm"
          className="ml-auto"
          disabled={busy}
          onClick={onRefresh}
        >
          {busy ? '探测中…' : '重新探测'}
        </Button>
      </div>

      <dl className="grid grid-cols-1 gap-x-4 gap-y-2 sm:grid-cols-3">
        <Meta
          label="lark-cli"
          value={status === null ? '探测中…' : (status.program ?? '未找到')}
          title={status?.program ?? ''}
          mono
        />
        <Meta label="工作区" value={status?.workspace ?? '—'} />
        <Meta
          label="身份 / token"
          value={status === null ? '—' : `${status.identity ?? '—'} · ${status.tokenStatus ?? '—'}`}
        />
      </dl>

      {/* 接入链路：把「还差什么」写成一句可执行的话，而不是三段说明 */}
      <div className="flex flex-col gap-1 border-t border-border pt-2">
        {conflict || foreign !== null || hint !== null ? (
          <p className={cn('text-xs', conflict ? 'text-destructive' : 'text-muted-foreground')}>
            {foreign !== null && (
              <>
                别的 agent 绑定在「{foreign.workspace ?? '未知工作区'}」（应用{' '}
                {foreign.appId ?? '未知'}）
                {conflict ? '：与工作台相同，会抢事件长连接，请给工作台换一个应用' : ''}
              </>
            )}
            {foreign === null && hint}
          </p>
        ) : null}
        {foreign !== null && hint !== null && (
          <p className="text-xs text-faint-foreground">{hint}</p>
        )}
        {appId !== '' && (
          <p className="text-xs text-faint-foreground">
            长连接要求开放平台已订阅 card.action.trigger（拍板卡按钮回调）——{' '}
            <a
              className="text-brand underline"
              href={`https://open.feishu.cn/app/${appId}/event`}
              target="_blank"
              rel="noreferrer"
            >
              打开「{appId}」的事件与回调
            </a>
          </p>
        )}
      </div>
    </section>
  )
}
