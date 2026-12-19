import type { ReactElement } from 'react'
import {
  CircleCheckIcon,
  CircleXIcon,
  InboxIcon,
  OctagonAlertIcon,
  SparklesIcon,
  TerminalIcon,
  UserRoundCheckIcon,
} from 'lucide-react'
import type { WorkflowStage } from '@workbench/protocol/entities'
import { cn } from '@workbench/client-ui-kit/cn'

export interface StageGlyphProps {
  stage: Pick<WorkflowStage, 'builtin' | 'entryMode'>
  className?: string
}

/** 阶段图标：终端阶段看内置键，其余看谁在推进（智能体 / 人 / 脚本）。 */
export function StageGlyph({ stage, className }: StageGlyphProps): ReactElement {
  let Icon = InboxIcon
  if (stage.builtin === 'done') Icon = CircleCheckIcon
  else if (stage.builtin === 'cancelled') Icon = CircleXIcon
  else if (stage.builtin === 'blocked') Icon = OctagonAlertIcon
  else if (stage.entryMode === 'agent') Icon = SparklesIcon
  else if (stage.entryMode === 'user') Icon = UserRoundCheckIcon
  else if (stage.entryMode === 'script') Icon = TerminalIcon
  return <Icon aria-hidden="true" className={cn('size-4 shrink-0', className)} />
}
