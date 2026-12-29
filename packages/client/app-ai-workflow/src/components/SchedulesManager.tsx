import { useState, type ReactElement } from 'react'
import { PlayIcon, PlusIcon, Trash2Icon } from 'lucide-react'
import {
  isAgentTarget,
  isCronRule,
  type AutomationRule,
  type RuleCronWhen,
  type RuleNextFire,
} from '@workbench/protocol/rules'
import { Button } from '@workbench/client-ui-primitives/button'
import { Tooltip, TooltipContent, TooltipTrigger } from '@workbench/client-ui-primitives/tooltip'
import { ConfirmDialog } from '@workbench/client-ui-kit/confirm-dialog'
import { FormError } from '@workbench/client-ui-kit/form-error'
import { badgeCls } from '@workbench/client-ui-kit/panel'
import { cn } from '@workbench/client-ui-kit/cn'
import { formatLocalShort } from '@workbench/client-ui-kit/time'
import { getKernelStore } from '@workbench/client-kernel-store'
import { useKernelView, useKernelViewState } from '@workbench/client-shell/useKernelView'
import { newRuleId } from '../model/rule-id'
import { replaceCronRules } from '../model/schedule-rules'
import { scheduleLabel } from '../model/schedule-time'
import { ScheduleDialog } from './ScheduleDialog'
import { EditIcon, ScheduleIcon } from './icons'

const errMsg = (e: unknown): string => (e instanceof Error ? e.message : String(e))

const EMPTY_RULES: AutomationRule[] = []
const EMPTY_NEXT_FIRES: RuleNextFire[] = []

type CronRule = AutomationRule & { when: RuleCronWhen }

export function SchedulesManager(): ReactElement {
  const rulesState = useKernelViewState('rules.all')
  const workflows = useKernelView('workflows.all') ?? []
  const agents = useKernelView('agents.all') ?? []
  const projects = useKernelView('projects.all') ?? []
  const rules = rulesState.data?.rules ?? EMPTY_RULES
  const version = rulesState.data?.version ?? 0
  const [actionError, setActionError] = useState<string | null>(null)
  const [editing, setEditing] = useState<CronRule | null>(null)
  const [isNew, setIsNew] = useState(false)
  const [busy, setBusy] = useState(false)
  const [runningId, setRunningId] = useState<string | null>(null)
  const [pendingRemove, setPendingRemove] = useState<CronRule | null>(null)
  const [nowForNext] = useState(() => new Date().toISOString())
  const nextFires = useKernelView('rules.next', { now: nowForNext }) ?? EMPTY_NEXT_FIRES

  const cronRules = rules.filter(isCronRule)
  const error = actionError ?? rulesState.error
  const noTargets = workflows.length === 0 && agents.length === 0
  const firstWorkflow = workflows[0]
  const firstAgent = agents[0]

  const targetLabel = (rule: AutomationRule): string => {
    const target = rule.to
    if (isAgentTarget(target)) {
      const agent = agents.find((item) => item.id === target.agentId)
      return `智能体 · ${agent === undefined ? target.agentId : agent.name}`
    }
    const workflow = workflows.find((item) => item.id === target.workflowId)
    if (workflow === undefined) return `工作流 · ${target.workflowId}`
    const stage = workflow.stages.find((item) => item.id === target.stageId)
    return stage === undefined
      ? `工作流 · ${workflow.name}`
      : `工作流 · ${workflow.name} / ${stage.name}`
  }

  const nextFireLabel = (rule: AutomationRule): string | null => {
    const next = nextFires.find((item) => item.ruleId === rule.id)?.nextAt ?? null
    return next === null ? null : formatLocalShort(next)
  }

  const write = (nextCron: AutomationRule[]): void => {
    setBusy(true)
    setActionError(null)
    void (async () => {
      try {
        await getKernelStore().dispatch({
          type: 'rules.replace',
          commandId: '',
          rules: replaceCronRules(rules, nextCron),
        })
      } catch (e) {
        setActionError(errMsg(e))
      } finally {
        setBusy(false)
      }
    })()
  }

  const toggle = (rule: CronRule): void => {
    write(
      cronRules.map((item) => (item.id === rule.id ? { ...item, enabled: !item.enabled } : item)),
    )
  }

  const remove = (rule: CronRule): void => {
    write(cronRules.filter((item) => item.id !== rule.id))
  }

  const run = (rule: CronRule): void => {
    setRunningId(rule.id)
    setActionError(null)
    void (async () => {
      try {
        await getKernelStore().dispatch({ type: 'rule.trigger', commandId: '', ruleId: rule.id })
      } catch (e) {
        setActionError(errMsg(e))
      } finally {
        setRunningId(null)
      }
    })()
  }

  const blankSchedule = (): CronRule => ({
    id: newRuleId(),
    name: '',
    when: { cron: '0 9 * * *' },
    to:
      firstWorkflow === undefined
        ? { agentId: firstAgent === undefined ? '' : firstAgent.id }
        : { workflowId: firstWorkflow.id },
    enabled: true,
  })

  const open = (rule: CronRule, created: boolean): void => {
    setActionError(null)
    setIsNew(created)
    setEditing(rule)
  }

  const openCreate = (): void => {
    open(blankSchedule(), true)
  }

  const save = async (rule: AutomationRule): Promise<void> => {
    const exists = cronRules.some((item) => item.id === rule.id)
    const next = exists
      ? cronRules.map((item) => (item.id === rule.id ? (rule as CronRule) : item))
      : [...cronRules, rule as CronRule]
    await getKernelStore().dispatch({
      type: 'rules.replace',
      commandId: '',
      rules: replaceCronRules(rules, next),
    })
    setEditing(null)
  }

  return (
    <div className="flex flex-col gap-3">
      <FormError
        message={error}
        onDismiss={actionError === null ? undefined : () => setActionError(null)}
      />

      <div className="flex flex-wrap items-center justify-end gap-3">
        <Button type="button" variant="default" size="sm" disabled={busy} onClick={openCreate}>
          <PlusIcon className="size-4" aria-hidden="true" />
          新建定时任务
        </Button>
      </div>

      <div className="flex flex-wrap items-center gap-2">
        <span className={cn(badgeCls)}>共 {cronRules.length} 条</span>
        <span className="text-xs text-faint-foreground">v{version}</span>
        {noTargets && <span className="text-sm text-warning">先建工作流或智能体</span>}
        {busy && <span className="text-xs text-faint-foreground">正在写入定时任务…</span>}
      </div>

      {cronRules.length === 0 ? (
        <div className="flex flex-col items-center gap-3 rounded-xl border border-dashed border-border px-4 py-8 text-center">
          <span className="grid size-10 place-items-center rounded-full bg-accent text-muted-foreground">
            <ScheduleIcon className="size-5" />
          </span>
          <div className="flex flex-col gap-1">
            <p className="text-sm font-medium text-foreground">暂无定时任务</p>
            <p className="text-xs text-faint-foreground">
              定时任务到点自动执行工作流或智能体；先建一条，到点后会自动开始。
            </p>
          </div>
          <Button type="button" variant="default" size="sm" disabled={busy} onClick={openCreate}>
            创建第一条定时任务
          </Button>
        </div>
      ) : (
        <ul className="divide-y divide-border overflow-hidden rounded-xl border border-border">
          {cronRules.map((rule) => {
            const running = runningId === rule.id
            return (
              <li
                key={rule.id}
                className="flex items-start gap-3 px-4 py-3 transition-colors hover:bg-accent"
              >
                <span className="mt-0.5 grid size-7 shrink-0 place-items-center rounded-md bg-accent text-muted-foreground">
                  <ScheduleIcon className="size-3.5" />
                </span>
                <span className="flex min-w-0 flex-1 flex-col gap-0.5">
                  <span className="flex items-center gap-2">
                    <span className="truncate text-sm font-medium text-foreground">
                      {rule.name}
                    </span>
                    {!rule.enabled && (
                      <span className="rounded-sm bg-accent px-1.5 py-0.5 text-xs text-faint-foreground">
                        已停用
                      </span>
                    )}
                  </span>
                  <span className="truncate text-xs text-faint-foreground">
                    {scheduleLabel(rule.when.cron)}
                  </span>
                  <span className="truncate text-xs text-faint-foreground">
                    → {targetLabel(rule)}
                    {rule.prompt ? ' · 含提示词' : ''}
                  </span>
                  {nextFireLabel(rule) !== null && (
                    <span className="truncate text-xs text-faint-foreground">
                      下次触发 {nextFireLabel(rule)}
                    </span>
                  )}
                </span>

                <div className="flex shrink-0 items-center gap-1">
                  <label className="mr-1 flex items-center gap-1.5 text-xs text-faint-foreground">
                    <input
                      type="checkbox"
                      aria-label={`启用定时任务 ${rule.name}`}
                      className="size-4 accent-[var(--ring)]"
                      checked={rule.enabled}
                      disabled={busy}
                      onChange={() => toggle(rule)}
                    />
                    <span>启用</span>
                  </label>
                  <Tooltip>
                    <TooltipTrigger asChild>
                      <Button
                        type="button"
                        variant="ghost"
                        size="icon-sm"
                        aria-label={`立即运行 ${rule.name}`}
                        disabled={busy || runningId !== null || !rule.enabled}
                        onClick={() => run(rule)}
                      >
                        <PlayIcon className="size-3.5" aria-hidden="true" />
                        {running && <span className="sr-only">运行中…</span>}
                      </Button>
                    </TooltipTrigger>
                    <TooltipContent>立即运行</TooltipContent>
                  </Tooltip>
                  <Button
                    type="button"
                    variant="ghost"
                    size="icon-sm"
                    aria-label={`编辑定时任务 ${rule.name}`}
                    disabled={busy}
                    onClick={() => open(rule, false)}
                  >
                    <EditIcon className="size-3.5" />
                  </Button>
                  <Button
                    type="button"
                    variant="ghost-destructive"
                    size="icon-sm"
                    aria-label={`删除定时任务 ${rule.name}`}
                    disabled={busy}
                    onClick={() => setPendingRemove(rule)}
                  >
                    <Trash2Icon className="size-3.5" aria-hidden="true" />
                  </Button>
                </div>
              </li>
            )
          })}
        </ul>
      )}

      {editing !== null && (
        <ScheduleDialog
          initial={editing}
          isNew={isNew}
          workflows={workflows}
          agents={agents}
          projects={projects}
          onSubmit={save}
          onCancel={() => setEditing(null)}
        />
      )}

      {pendingRemove !== null && (
        <ConfirmDialog
          title="删除定时任务"
          description={`定时任务「${pendingRemove.name}」删除后不可撤销，之后不再触发；已开始的执行不受影响。`}
          onCancel={() => setPendingRemove(null)}
          onConfirm={() => {
            const target = pendingRemove
            setPendingRemove(null)
            remove(target)
          }}
        />
      )}
    </div>
  )
}
