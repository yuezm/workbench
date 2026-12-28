import { useState, type ReactElement } from 'react'
import type { Agent, Project, WorkflowWithStages } from '@workbench/protocol/entities'
import {
  RULE_LIMITS,
  isAgentTarget,
  type AutomationRule,
  type RuleCronWhen,
  type RuleTarget,
} from '@workbench/protocol/rules'
import { Button } from '@workbench/client-ui-primitives/button'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '@workbench/client-ui-primitives/dialog'
import { Field } from '@workbench/client-ui-kit/field'
import { FormError } from '@workbench/client-ui-kit/form-error'
import { Input } from '@workbench/client-ui-primitives/input'
import { Label } from '@workbench/client-ui-primitives/label'
import { Segmented } from '@workbench/client-ui-kit/segmented'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@workbench/client-ui-primitives/select'
import { Textarea } from '@workbench/client-ui-primitives/textarea'
import { stageIdAfterWorkflowChange } from '../model/stage-draft'
import {
  cronFromScheduleForm,
  scheduleFormFromCron,
  WEEKDAY_OPTIONS,
  type ScheduleForm,
  type ScheduleMode,
} from '../model/schedule-time'
import { ScheduleIcon } from './icons'

export interface ScheduleDialogProps {
  initial: AutomationRule
  isNew: boolean
  workflows: WorkflowWithStages[]
  agents: Agent[]
  projects: Project[]
  onSubmit: (rule: AutomationRule) => Promise<void>
  onCancel: () => void
}

type ScheduleField = 'name' | 'target' | 'when'

const TIME_PATTERN = /^([01]\d|2[0-3]):[0-5]\d$/

function focusControl(form: HTMLFormElement, label: string): void {
  form.querySelector<HTMLElement>(`[aria-label="${label}"]`)?.focus()
}

export function ScheduleDialog({
  initial,
  isNew,
  workflows,
  agents,
  projects,
  onSubmit,
  onCancel,
}: ScheduleDialogProps): ReactElement {
  const initialAgent = isAgentTarget(initial.to) ? initial.to : null
  const initialWorkflow = isAgentTarget(initial.to) ? null : initial.to
  const [name, setName] = useState(initial.name)
  const [form, setForm] = useState<ScheduleForm>(() =>
    scheduleFormFromCron((initial.when as RuleCronWhen).cron),
  )
  const [kind, setKind] = useState<'workflow' | 'agent'>(
    initialAgent === null ? 'workflow' : 'agent',
  )
  const [workflowId, setWorkflowId] = useState(
    initialWorkflow?.workflowId ?? (isNew ? (workflows[0]?.id ?? '') : ''),
  )
  const [stageId, setStageId] = useState(initialWorkflow?.stageId ?? '')
  const [agentId, setAgentId] = useState(
    initialAgent?.agentId ?? (isNew ? (agents[0]?.id ?? '') : ''),
  )
  const [projectId, setProjectId] = useState(
    initial.to.projectId ?? (isNew ? (projects[0]?.id ?? '') : ''),
  )
  const [prompt, setPrompt] = useState(initial.prompt ?? '')
  const [enabled, setEnabled] = useState(initial.enabled)
  const [saving, setSaving] = useState(false)
  const [fieldErrors, setFieldErrors] = useState<Partial<Record<ScheduleField, string>>>({})
  const [error, setError] = useState<string | null>(null)

  const workflow = workflows.find((item) => item.id === workflowId)
  const selectedAgent = agents.find((item) => item.id === agentId)
  const dangerAgent =
    selectedAgent !== undefined && selectedAgent.permissionMode === 'danger-full-access'
  const selectedStage =
    kind === 'workflow' ? workflow?.stages.find((item) => item.id === stageId) : undefined
  const gateStage = selectedStage !== undefined && selectedStage.judge !== null
  const stageOptions = [
    { value: '', label: '首阶段' },
    ...(workflow?.stages ?? []).map((stage) => ({ value: stage.id, label: stage.name })),
  ]
  const noTargets = workflows.length === 0 && agents.length === 0

  const clearError = (field: ScheduleField): void => {
    setFieldErrors((prev) => ({ ...prev, [field]: undefined }))
  }

  const changeMode = (mode: ScheduleMode): void => {
    clearError('when')
    setForm((current) =>
      mode === 'custom' && current.mode !== 'custom'
        ? { ...current, mode, cron: cronFromScheduleForm(current) }
        : { ...current, mode },
    )
  }

  const changeKind = (next: 'workflow' | 'agent'): void => {
    setKind(next)
    clearError('target')
  }

  const changeWorkflow = (nextId: string): void => {
    setWorkflowId(nextId)
    clearError('target')
    const next = workflows.find((item) => item.id === nextId)
    setStageId(stageIdAfterWorkflowChange(next?.stages, stageId))
  }

  const validate = (): { field: ScheduleField; label: string; message: string } | null => {
    if (name.trim() === '') {
      return { field: 'name', label: '定时任务名称', message: '定时任务名称不能为空' }
    }
    if (kind === 'workflow' && workflowId === '') {
      return { field: 'target', label: '执行目标工作流', message: '请选择目标工作流' }
    }
    if (kind === 'agent' && agentId === '') {
      return { field: 'target', label: '执行目标智能体', message: '请选择目标智能体' }
    }
    if (kind === 'agent' && dangerAgent) {
      return {
        field: 'target',
        label: '执行目标智能体',
        message: '完全访问权限的智能体不能用于定时任务',
      }
    }
    if (form.mode === 'custom') {
      if (cronFromScheduleForm(form).split(/\s+/).filter(Boolean).length !== 5) {
        return { field: 'when', label: 'cron 表达式', message: 'cron 需 5 段' }
      }
    } else if (!TIME_PATTERN.test(form.time)) {
      return { field: 'when', label: '执行时间', message: '执行时间格式为 HH:mm' }
    }
    return null
  }

  const submit = async (ev: React.FormEvent<HTMLFormElement>): Promise<void> => {
    ev.preventDefault()
    setError(null)
    const problem = validate()
    if (problem !== null) {
      setFieldErrors({ [problem.field]: problem.message })
      focusControl(ev.currentTarget, problem.label)
      return
    }
    setFieldErrors({})

    const cron = cronFromScheduleForm(form)
    const extraWorkflow =
      initialWorkflow === null
        ? {}
        : {
            ...(initialWorkflow.task === undefined ? {} : { task: initialWorkflow.task }),
            ...(initialWorkflow.thread === undefined ? {} : { thread: initialWorkflow.thread }),
          }
    const target: RuleTarget =
      kind === 'agent'
        ? { agentId, ...(projectId === '' ? {} : { projectId }) }
        : {
            ...extraWorkflow,
            workflowId,
            ...(stageId === '' ? {} : { stageId }),
            ...(projectId === '' ? {} : { projectId }),
          }
    const rule: AutomationRule = {
      id: initial.id,
      name: name.trim(),
      when: { cron },
      to: target,
      enabled,
      ...(prompt.trim() === '' ? {} : { prompt: prompt.trim() }),
      ...(initial.parallel === undefined ? {} : { parallel: initial.parallel }),
      ...(initial.merge === undefined ? {} : { merge: initial.merge }),
    }

    setSaving(true)
    try {
      await onSubmit(rule)
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e))
    } finally {
      setSaving(false)
    }
  }

  return (
    <Dialog
      open
      onOpenChange={() => {
        onCancel()
      }}
    >
      <DialogContent className="max-h-[85vh] max-w-2xl overflow-y-auto sm:max-w-2xl">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <ScheduleIcon className="size-3.5 text-brand" />
            {isNew ? '新建定时任务' : '编辑定时任务'}
          </DialogTitle>
          <DialogDescription>到点自动执行：可选择工作流，或直接执行一个智能体</DialogDescription>
        </DialogHeader>

        <form className="flex flex-col gap-4" noValidate onSubmit={submit}>
          {noTargets && (
            <p className="rounded-lg border border-dashed border-border px-3 py-2 text-sm text-faint-foreground">
              先建工作流或智能体：定时任务需要一个执行目标。
            </p>
          )}

          <Field
            label="定时任务名称"
            required
            hint={`最多 ${RULE_LIMITS.name} 字`}
            error={fieldErrors.name ?? null}
          >
            <Input
              aria-label="定时任务名称"
              maxLength={RULE_LIMITS.name}
              value={name}
              onChange={(e) => {
                setName(e.target.value)
                clearError('name')
              }}
            />
          </Field>

          <div className="grid grid-cols-2 gap-3">
            <Field label="重复方式">
              <Select
                value={form.mode}
                onValueChange={(value) => changeMode(value as ScheduleMode)}
              >
                <SelectTrigger aria-label="重复方式" className="w-full">
                  <SelectValue placeholder="请选择" />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="daily">每天</SelectItem>
                  <SelectItem value="weekdays">工作日</SelectItem>
                  <SelectItem value="weekly">每周</SelectItem>
                  <SelectItem value="custom">自定义</SelectItem>
                </SelectContent>
              </Select>
            </Field>
            {form.mode === 'custom' ? (
              <Field label="cron" required hint="分 时 日 月 周" error={fieldErrors.when ?? null}>
                <Input
                  aria-label="cron 表达式"
                  className="font-mono"
                  maxLength={RULE_LIMITS.cron}
                  placeholder="0 9 * * *"
                  value={form.cron}
                  onChange={(e) => {
                    setForm((current) => ({ ...current, cron: e.target.value }))
                    clearError('when')
                  }}
                />
              </Field>
            ) : (
              <Field label="执行时间" required hint="本机时区" error={fieldErrors.when ?? null}>
                <Input
                  aria-label="执行时间"
                  type="time"
                  value={form.time}
                  onChange={(e) => {
                    setForm((current) => ({ ...current, time: e.target.value }))
                    clearError('when')
                  }}
                />
              </Field>
            )}
          </div>

          {form.mode === 'weekly' && (
            <Field label="星期">
              <Select
                value={form.weekday}
                onValueChange={(value) => setForm((current) => ({ ...current, weekday: value }))}
              >
                <SelectTrigger aria-label="星期" className="w-full">
                  <SelectValue placeholder="请选择" />
                </SelectTrigger>
                <SelectContent>
                  {WEEKDAY_OPTIONS.map((option) => (
                    <SelectItem key={option.value} value={option.value}>
                      {option.label}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </Field>
          )}

          <div className="flex flex-col gap-1.5">
            <span className="text-xs font-medium text-muted-foreground">执行目标</span>
            <Segmented
              value={kind}
              onChange={changeKind}
              options={[
                { value: 'workflow', label: '工作流' },
                { value: 'agent', label: '智能体' },
              ]}
              ariaLabel="执行目标类型"
            />
            {fieldErrors.target !== undefined && (
              <span role="alert" className="text-xs text-destructive">
                {fieldErrors.target}
              </span>
            )}
          </div>

          {kind === 'workflow' ? (
            <div className="grid grid-cols-2 gap-3">
              <Field label="目标工作流" required>
                <Select value={workflowId} onValueChange={changeWorkflow}>
                  <SelectTrigger aria-label="执行目标工作流" className="w-full">
                    <SelectValue placeholder="选择工作流" />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="">选择工作流</SelectItem>
                    {workflows.map((item) => (
                      <SelectItem key={item.id} value={item.id}>
                        {item.name}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </Field>
              <Field label="起始阶段">
                <Select
                  value={stageId}
                  onValueChange={setStageId}
                  disabled={workflow === undefined}
                >
                  <SelectTrigger aria-label="执行起始阶段" className="w-full">
                    <SelectValue placeholder="首阶段" />
                  </SelectTrigger>
                  <SelectContent>
                    {stageOptions.map((option) => (
                      <SelectItem key={option.value} value={option.value}>
                        {option.label}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </Field>
            </div>
          ) : (
            <Field label="智能体" required>
              <Select
                value={agentId}
                onValueChange={(value) => {
                  setAgentId(value)
                  clearError('target')
                }}
              >
                <SelectTrigger aria-label="执行目标智能体" className="w-full">
                  <SelectValue placeholder="选择智能体" />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="">选择智能体</SelectItem>
                  {agents.map((item) => {
                    const danger = item.permissionMode === 'danger-full-access'
                    return (
                      <SelectItem key={item.id} value={item.id} disabled={danger}>
                        {danger ? `${item.name}（完全访问，不可用于定时任务）` : item.name}
                      </SelectItem>
                    )
                  })}
                </SelectContent>
              </Select>
            </Field>
          )}

          {kind === 'agent' && dangerAgent && (
            <p className="rounded-lg border border-destructive/40 px-3 py-2 text-xs text-destructive">
              该智能体使用完全访问权限，不能作为定时任务目标。
            </p>
          )}
          {gateStage && (
            <p className="rounded-lg border border-warning/40 px-3 py-2 text-xs text-warning">
              闸门阶段运行使用完全访问权限：请确认该工作流与阶段可信。
            </p>
          )}

          <Field label="工作区（可选）">
            <Select value={projectId} onValueChange={setProjectId}>
              <SelectTrigger aria-label="执行目标工作区" className="w-full">
                <SelectValue placeholder="默认目录" />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="">默认目录</SelectItem>
                {projects.map((item) => (
                  <SelectItem key={item.id} value={item.id}>
                    {item.name}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </Field>

          <Field
            label="提示词"
            hint="工作流追加到本轮任务提示词；智能体作为本轮消息，留空用任务名称"
          >
            <Textarea
              aria-label="定时任务提示词"
              className="min-h-20 resize-y"
              maxLength={RULE_LIMITS.prompt}
              placeholder="到点要做什么"
              value={prompt}
              onChange={(e) => setPrompt(e.target.value)}
            />
          </Field>

          <Label className="flex items-center gap-2 text-sm font-normal text-muted-foreground">
            <input
              type="checkbox"
              aria-label="启用定时任务"
              className="size-4 accent-[var(--ring)]"
              checked={enabled}
              onChange={(e) => setEnabled(e.target.checked)}
            />
            <span>启用</span>
          </Label>

          <FormError message={error} onDismiss={() => setError(null)} />

          <div className="flex justify-end gap-2">
            <Button type="button" variant="quiet" size="sm" onClick={onCancel}>
              取消
            </Button>
            <Button type="submit" variant="default" size="sm" disabled={saving}>
              保存
            </Button>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  )
}
