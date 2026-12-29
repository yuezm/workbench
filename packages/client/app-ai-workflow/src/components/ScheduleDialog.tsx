import { useState, type ReactElement } from 'react'
import type {
  Agent,
  Project,
  Runtime,
  StageScript,
  WorkflowWithStages,
} from '@workbench/protocol/entities'
import {
  RULE_LIMITS,
  isAgentTarget,
  isScriptTarget,
  isWorkflowTarget,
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
import {
  SCRIPT_MAX_STEPS,
  SCRIPT_TIMEOUT_CHOICES,
  addStep,
  cleanScript,
  defaultScript,
  formatArgLines,
  formatEnvLines,
  parseArgLines,
  parseEnvLines,
  patchStep,
  removeStep,
} from '../model/stage-script'
import {
  DANGER_STAGE_ERROR,
  DANGER_STAGE_NOTICE,
  GATE_STAGE_NOTICE,
  NON_EXECUTABLE_STAGE_NOTICE,
  defaultWorkflowStageId,
  effectiveWorkflowStage,
  isDangerAgentStage,
  isExecutableStage,
} from '../model/schedule-target'
import {
  cronFromScheduleForm,
  scheduleFormFromCron,
  WEEKDAY_OPTIONS,
  type ScheduleForm,
  type ScheduleMode,
} from '../model/schedule-time'
import { ScheduleIcon } from './icons'
import { ScriptLinesField } from './ScriptLinesField'

export interface ScheduleDialogProps {
  initial: AutomationRule
  isNew: boolean
  workflows: WorkflowWithStages[]
  agents: Agent[]
  projects: Project[]
  runtimes?: Runtime[]
  onSubmit: (rule: AutomationRule) => Promise<void>
  onCancel: () => void
}

type ScheduleField = 'name' | 'target' | 'when'
type TargetKind = 'workflow' | 'agent' | 'script'

const HOUR_OPTIONS = Array.from({ length: 24 }, (_, index) => String(index).padStart(2, '0'))
const MINUTE_OPTIONS = Array.from({ length: 60 }, (_, index) => String(index).padStart(2, '0'))

function focusControl(form: HTMLFormElement, label: string): void {
  form.querySelector<HTMLElement>(`[aria-label="${label}"]`)?.focus()
}

export function ScheduleDialog({
  initial,
  isNew,
  workflows,
  agents,
  projects,
  runtimes = [],
  onSubmit,
  onCancel,
}: ScheduleDialogProps): ReactElement {
  const initialAgent = isAgentTarget(initial.to) ? initial.to : null
  const initialScript = isScriptTarget(initial.to) ? initial.to : null
  const initialWorkflow = isWorkflowTarget(initial.to) ? initial.to : null
  const commandRuntimes = runtimes.filter(
    (runtime) => runtime.enabled && runtime.executorKey === 'command',
  )
  const commandRuntimeIds = commandRuntimes.map((runtime) => runtime.id)
  const initialWorkflowId = initialWorkflow?.workflowId ?? (isNew ? (workflows[0]?.id ?? '') : '')
  const [name, setName] = useState(initial.name)
  const [form, setForm] = useState<ScheduleForm>(() =>
    scheduleFormFromCron((initial.when as RuleCronWhen).cron),
  )
  const [kind, setKind] = useState<TargetKind>(
    initialScript !== null ? 'script' : initialAgent !== null ? 'agent' : 'workflow',
  )
  const [workflowId, setWorkflowId] = useState(initialWorkflowId)
  const [stageId, setStageId] = useState(() => {
    if (initialWorkflow?.stageId !== undefined) return initialWorkflow.stageId
    if (!isNew) return ''
    return defaultWorkflowStageId(workflows.find((item) => item.id === initialWorkflowId))
  })
  const [agentId, setAgentId] = useState(
    initialAgent?.agentId ?? (isNew ? (agents[0]?.id ?? '') : ''),
  )
  const [script, setScript] = useState<StageScript>(
    () => cleanScript(initialScript?.script) ?? defaultScript(commandRuntimes[0]?.id ?? ''),
  )
  const [scriptRevision, setScriptRevision] = useState(0)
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
  const effectiveStage = kind === 'workflow' ? effectiveWorkflowStage(workflow, stageId) : undefined
  const gateStage = effectiveStage !== undefined && effectiveStage.judge !== null
  const nonExecutableStage = effectiveStage !== undefined && !isExecutableStage(effectiveStage)
  const dangerStage = effectiveStage !== undefined && isDangerAgentStage(effectiveStage, agents)
  const stageOptions = [
    { value: '', label: '首阶段' },
    ...(workflow?.stages ?? []).map((stage) => ({ value: stage.id, label: stage.name })),
  ]
  const noTargets = workflows.length === 0 && agents.length === 0 && commandRuntimes.length === 0
  const scriptRuntime = commandRuntimes.find((runtime) => runtime.id === script.runtimeId)
  const scriptRuntimeId = commandRuntimeIds.includes(script.runtimeId) ? script.runtimeId : ''
  const [hour = '00', minute = '00'] = form.time.split(':')
  const timeoutValue =
    script.timeoutMs === null ? SCRIPT_TIMEOUT_CHOICES[1].value : String(script.timeoutMs)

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

  const changeTime = (nextHour: string, nextMinute: string): void => {
    setForm((current) => ({ ...current, time: `${nextHour}:${nextMinute}` }))
    clearError('when')
  }

  const changeKind = (next: TargetKind): void => {
    setKind(next)
    clearError('target')
  }

  const changeWorkflow = (nextId: string): void => {
    setWorkflowId(nextId)
    clearError('target')
    const next = workflows.find((item) => item.id === nextId)
    setStageId(defaultWorkflowStageId(next))
  }

  const patchScript = (patch: Partial<StageScript>): void => {
    setScript((current) => ({ ...current, ...patch }))
  }

  const changeSteps = (steps: StageScript['steps']): void => {
    patchScript({ steps })
    setScriptRevision((value) => value + 1)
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
    if (kind === 'workflow' && dangerStage) {
      return { field: 'target', label: '执行起始阶段', message: DANGER_STAGE_ERROR }
    }
    if (kind === 'script' && !commandRuntimeIds.includes(script.runtimeId)) {
      return { field: 'target', label: '脚本运行时', message: '请选择脚本运行时' }
    }
    if (form.mode === 'custom') {
      if (cronFromScheduleForm(form).split(/\s+/).filter(Boolean).length !== 5) {
        return { field: 'when', label: 'cron 表达式', message: 'cron 需 5 段' }
      }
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
        : kind === 'script'
          ? {
              script: cleanScript(script),
              ...(projectId === '' ? {} : { projectId }),
            }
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
      ...(kind === 'script' || prompt.trim() === '' ? {} : { prompt: prompt.trim() }),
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
          <DialogDescription>
            到点自动执行：可选择工作流、直接执行一个智能体，或运行一段脚本
          </DialogDescription>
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
              <Field
                label="执行时间"
                required
                hint="24 小时制 · 本机时区"
                error={fieldErrors.when ?? null}
              >
                <div className="grid grid-cols-[1fr_auto_1fr] items-center gap-1.5">
                  <Select value={hour} onValueChange={(value) => changeTime(value, minute)}>
                    <SelectTrigger aria-label="执行时间（小时）" className="w-full">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent position="popper" className="max-h-60">
                      {HOUR_OPTIONS.map((value) => (
                        <SelectItem key={value} value={value}>
                          {value}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                  <span aria-hidden className="text-sm text-muted-foreground">
                    :
                  </span>
                  <Select value={minute} onValueChange={(value) => changeTime(hour, value)}>
                    <SelectTrigger aria-label="执行时间（分钟）" className="w-full">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent position="popper" className="max-h-60">
                      {MINUTE_OPTIONS.map((value) => (
                        <SelectItem key={value} value={value}>
                          {value}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>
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
                { value: 'script', label: '脚本' },
              ]}
              ariaLabel="执行目标类型"
            />
            {fieldErrors.target !== undefined && (
              <span role="alert" className="text-xs text-destructive">
                {fieldErrors.target}
              </span>
            )}
          </div>

          {kind === 'workflow' && (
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
                  onValueChange={(value) => {
                    setStageId(value)
                    clearError('target')
                  }}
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
          )}

          {kind === 'agent' && (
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

          {kind === 'script' && (
            <div className="flex flex-col gap-3 rounded-md border border-border p-3">
              {commandRuntimes.length === 0 && (
                <p className="text-xs text-warning">
                  还没有「通用命令」运行时：到「运行时」页新建一条（执行器选「通用命令」），再回来选。
                </p>
              )}
              <Field label="运行时" required>
                <Select
                  value={scriptRuntimeId}
                  onValueChange={(value) => {
                    patchScript({ runtimeId: value })
                    clearError('target')
                  }}
                >
                  <SelectTrigger aria-label="脚本运行时" className="w-full">
                    <SelectValue placeholder="选择运行时" />
                  </SelectTrigger>
                  <SelectContent>
                    {commandRuntimes.map((item) => (
                      <SelectItem key={item.id} value={item.id}>
                        {item.name}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </Field>
              {scriptRuntime !== undefined && (
                <p className="text-xs text-faint-foreground">命令：{scriptRuntime.command}</p>
              )}

              <div className="flex items-center justify-between gap-2 border-t border-border pt-3">
                <span className="text-xs font-medium text-muted-foreground">
                  步骤（按顺序执行，退出码即证据）
                </span>
                <Button
                  type="button"
                  variant="quiet"
                  size="sm"
                  aria-label="添加脚本步骤"
                  disabled={script.steps.length >= SCRIPT_MAX_STEPS}
                  onClick={() => changeSteps(addStep(script.steps))}
                >
                  添加步骤
                </Button>
              </div>
              {script.steps.map((step, at) => (
                <div key={`${scriptRevision}-${at}`} className="flex flex-col gap-2">
                  <div className="flex items-end gap-2">
                    <Field label={`步骤 ${at + 1} 标签`} className="min-w-0 flex-1">
                      <Input
                        aria-label={`脚本步骤${at + 1}标签`}
                        value={step.label}
                        placeholder="可选，例如：类型检查"
                        onChange={(event) => {
                          patchScript({
                            steps: patchStep(script.steps, at, { label: event.target.value }),
                          })
                        }}
                      />
                    </Field>
                    <Button
                      type="button"
                      variant="quiet"
                      size="sm"
                      aria-label={`删除脚本步骤${at + 1}`}
                      disabled={script.steps.length <= 1}
                      onClick={() => changeSteps(removeStep(script.steps, at))}
                    >
                      删除
                    </Button>
                  </div>
                  <Field label={`步骤 ${at + 1} 参数`} hint="每行一个参数">
                    <ScriptLinesField
                      label={`脚本步骤${at + 1}参数`}
                      placeholder="--check"
                      rows={2}
                      initial={formatArgLines(step.args)}
                      parse={parseArgLines}
                      onCommit={(parsed) => {
                        patchScript({
                          steps: patchStep(script.steps, at, { args: parsed as string[] }),
                        })
                      }}
                    />
                  </Field>
                </div>
              ))}

              <div className="grid grid-cols-2 gap-3">
                <Field label="跑法">
                  <Select
                    value={script.runAll ? 'all' : 'stop'}
                    onValueChange={(value) => patchScript({ runAll: value === 'all' })}
                  >
                    <SelectTrigger aria-label="脚本跑法" className="w-full">
                      <SelectValue placeholder="请选择" />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="all">全部跑完（收集全部结果）</SelectItem>
                      <SelectItem value="stop">首个失败即停（省时间）</SelectItem>
                    </SelectContent>
                  </Select>
                </Field>
                <Field label="超时（整轮总预算）">
                  <Select
                    value={timeoutValue}
                    onValueChange={(value) => patchScript({ timeoutMs: Number(value) })}
                  >
                    <SelectTrigger aria-label="脚本超时" className="w-full">
                      <SelectValue placeholder="请选择" />
                    </SelectTrigger>
                    <SelectContent>
                      {SCRIPT_TIMEOUT_CHOICES.map((option) => (
                        <SelectItem key={option.value} value={option.value}>
                          {option.label}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </Field>
              </div>
              <Field label="工作目录（可选）" hint="留空用工作区目录或脚本自身目录">
                <Input
                  aria-label="脚本工作目录"
                  value={script.cwd ?? ''}
                  placeholder="D:/repo"
                  onChange={(event) => {
                    const value = event.target.value.trim()
                    patchScript({ cwd: value === '' ? null : value })
                  }}
                />
              </Field>
              <Field label="环境变量（可选）" hint="每行 KEY=VALUE">
                <ScriptLinesField
                  label="脚本环境变量"
                  placeholder="CI=1"
                  rows={2}
                  initial={formatEnvLines(script.env)}
                  parse={parseEnvLines}
                  onCommit={(parsed) => patchScript({ env: parsed as Record<string, string> })}
                />
              </Field>
            </div>
          )}

          {kind === 'agent' && dangerAgent && (
            <p className="rounded-lg border border-destructive/40 px-3 py-2 text-xs text-destructive">
              该智能体使用完全访问权限，不能作为定时任务目标。
            </p>
          )}
          {nonExecutableStage && (
            <p className="rounded-lg border border-warning/40 px-3 py-2 text-xs text-warning">
              {NON_EXECUTABLE_STAGE_NOTICE}
            </p>
          )}
          {dangerStage && (
            <p className="rounded-lg border border-destructive/40 px-3 py-2 text-xs text-destructive">
              {DANGER_STAGE_NOTICE}
            </p>
          )}
          {gateStage && (
            <p className="rounded-lg border border-warning/40 px-3 py-2 text-xs text-warning">
              {GATE_STAGE_NOTICE}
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

          {kind !== 'script' && (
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
          )}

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
