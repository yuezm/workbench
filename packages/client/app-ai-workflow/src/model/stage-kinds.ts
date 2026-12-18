import type { StageKind, TaskPhase } from '@workbench/protocol/entities'

export interface StageKindMeta {
  label: string
  dot: string
  text: string
  chip: string
}

export const STAGE_KIND_META: Record<StageKind, StageKindMeta> = {
  pending: {
    label: '未开始',
    dot: 'bg-muted-foreground',
    text: 'text-muted-foreground',
    chip: 'bg-muted-foreground/15',
  },
  active: {
    label: '进行中',
    dot: 'bg-brand',
    text: 'text-brand',
    chip: 'bg-brand/15',
  },
  done: {
    label: '已完成',
    dot: 'bg-success',
    text: 'text-success',
    chip: 'bg-success/15',
  },
  closed: {
    label: '已关闭',
    dot: 'bg-destructive',
    text: 'text-muted-foreground',
    chip: 'bg-destructive/10',
  },
}

export const TASK_PHASE_KIND: Record<TaskPhase, StageKind> = {
  todo: 'pending',
  active: 'active',
  finished: 'done',
  cancelled: 'closed',
}

export const TASK_PHASE_LABEL: Record<TaskPhase, string> = {
  todo: '未开始',
  active: '进行中',
  finished: '已完成',
  cancelled: '已取消',
}

export function taskPhaseMeta(phase: TaskPhase): StageKindMeta {
  return STAGE_KIND_META[TASK_PHASE_KIND[phase]]
}
