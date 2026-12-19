import type { ReactElement } from 'react'
import type { RuntimeProbe } from '@workbench/protocol/entities'
import { Badge } from '@workbench/client-ui-kit/badge'
import { Tooltip, TooltipContent, TooltipTrigger } from '@workbench/client-ui-primitives/tooltip'

export interface RuntimeStatusBadgeProps {
  probe: RuntimeProbe | null
  testing?: boolean
}

export function RuntimeStatusBadge({
  probe,
  testing = false,
}: RuntimeStatusBadgeProps): ReactElement {
  if (testing) {
    return <Badge tone="info">测试中…</Badge>
  }

  if (probe === null) {
    return <Badge>未检测</Badge>
  }

  if (probe.state === 'ready') {
    return <Badge tone="success">可用 · {probe.elapsedMs}ms</Badge>
  }

  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <Badge tone="danger">不可用 · {probe.elapsedMs}ms</Badge>
      </TooltipTrigger>
      <TooltipContent>{probe.error ?? '探测失败'}</TooltipContent>
    </Tooltip>
  )
}
