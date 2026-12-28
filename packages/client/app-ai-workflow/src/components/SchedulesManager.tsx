import { useEffect, useState, type ReactElement } from 'react'
import { PlayIcon, PlusIcon, Trash2Icon } from 'lucide-react'
import {
  isAgentTarget,
  isCronRule,
  isScriptTarget,
  isWorkflowTarget,
  type AutomationRule,
  type RuleCronWhen,
  type RuleNextFire,
  type RuleRuns,
  type RuleTarget,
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
import {
  DANGER_STAGE_NOTICE,
  NON_EXECUTABLE_STAGE_NOTICE,
  effectiveWorkflowStage,
  isDangerAgentStage,
  isExecutableStage,
} from '../model/schedule-target'
import { scheduleLabel } from '../model/schedule-time'
import { defaultScript } from '../model/stage-script'
import { ScheduleDialog } from './ScheduleDialog'
import { EditIcon, ScheduleIcon } from './icons'
import { STATUS_LABEL } from './TaskActivity'

const errMsg = (e: unknown): string => (e instanceof Error ? e.message : String(e))

const EMPTY_RULES: AutomationRule[] = []
const EMPTY_NEXT_FIRES: RuleNextFire[] = []
const EMPTY_RULE_RUNS: RuleRuns[] = []

/** 让下次触发参数的 `now` 严格前进，避免同一毫秒内操作仍命中旧查询键。 */
const nextNowValue = (prev: string): string =>
  new Date(Math.max(Date.now(), Date.parse(prev) + 1)).toISOString()

type CronRule = AutomationRule & { when: RuleCronWhen }

export function SchedulesManager(): ReactElement {
  const rulesState = useKernelViewState('rules.all')
  const workflows = useKernelView('workflows.all') ?? []
  const agents = useKernelView('agents.all') ?? []
  const projects = useKernelView('projects.all') ?? []
  const runtimes = useKernelView('runtimes.all') ?? []
  const runs = useKernelView('rules.runs') ?? EMPTY_RULE_RUNS
  const rules = rulesState.data?.rules ?? EMPTY_RULES
  const version = rulesState.data?.version ?? 0
  const [actionError, setActionError] = useState<string | null>(null)
  const [editing, setEditing] = useState<CronRule | null>(null)
  const [isNew, setIsNew] = useState(false)
  const [busy, setBusy] = useState(false)
  const [cleaning, setCleaning] = useState(false)
  const [runningId, setRunningId] = useState<string | null>(null)
  const [pendingRemove, setPendingRemove] = useState<CronRule | null>(null)
  const [pendingClean, setPendingClean] = useState<{
    rule: CronRule
    conversationIds: string[]
  } | null>(null)
  const [nowForNext, setNowForNext] = useState(() => new Date().toISOString())
  const nextFires = useKernelView('rules.next', { now: nowForNext }) ?? EMPTY_NEXT_FIRES

  const refreshNow = (): void => setNowForNext(nextNowValue)
  useEffect(() => {
    const timer = setInterval(() => setNowForNext(nextNowValue), 60_000)
    return () => clearInterval(timer)
  }, [])

  const cronRules = rules.filter(isCronRule)
  const error = actionError ?? rulesState.error
  const commandRuntimes = runtimes.filter(
    (runtime) => runtime.enabled && runtime.executorKey === 'command',
  )
  const noTargets = workflows.length === 0 && agents.length === 0 && commandRuntimes.length === 0
  const firstWorkflow = workflows[0]
  const firstAgent = agents[0]
  const locked = busy || cleaning
  const activityByRule = new Map(runs.map((item) => [item.ruleId, item]))
  const pendingRemoveConversations =
    pendingRemove === null ? [] : (activityByRule.get(pendingRemove.id)?.conversationIds ?? [])

  const targetLabel = (rule: AutomationRule): string => {
    const target = rule.to
    if (isScriptTarget(target)) {
      const runtime = runtimes.find((item) => item.id === target.script.runtimeId)
      return `脚本 · ${runtime === undefined ? target.script.runtimeId : runtime.name}`
    }
    if (isAgentTarget(target)) {
      const agent = agents.find((item) => item.id === target.agentId)
      return `智能体 · ${agent === undefined ? target.agentId : agent.name}`
    }
    const workflow = workflows.find((item) => item.id === target.workflowId)
    if (workflow === undefined) return `工作流 · ${target.workflowId}`
    const stage = workflow.stages.find((item) => item.id === target.stageId)
    if (stage === undefined) return `工作流 · ${workflow.name}`
    return stage.judge === null
      ? `工作流 · ${workflow.name} / ${stage.name}`
      : `工作流 · ${workflow.name} / ${stage.name}（闸门 · 完全访问）`
  }

  const stageWarning = (rule: AutomationRule): { text: string; destructive: boolean } | null => {
    const target = rule.to
    if (!isWorkflowTarget(target)) return null
    const workflow = workflows.find((item) => item.id === target.workflowId)
    if (workflow === undefined) return null
    const stage = effectiveWorkflowStage(workflow, target.stageId ?? '')
    if (stage === undefined) return null
    if (!isExecutableStage(stage)) {
      return { text: NON_EXECUTABLE_STAGE_NOTICE, destructive: false }
    }
    if (isDangerAgentStage(stage, agents)) {
      return { text: DANGER_STAGE_NOTICE, destructive: true }
    }
    return null
  }

  const nextFireLabel = (rule: AutomationRule): string | null => {
    const next = nextFires.find((item) => item.ruleId === rule.id)?.nextAt ?? null
    return next === null ? null : formatLocalShort(next)
  }

  const removeConversations = async (ids: readonly string[]): Promise<void> => {
    const store = getKernelStore()
    for (const conversationId of ids) {
      await store.dispatch({ type: 'chat.remove', commandId: '', conversationId })
    }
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
        refreshNow()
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

  const remove = (rule: CronRule, conversationIds: readonly string[]): void => {
    setBusy(true)
    setActionError(null)
    void (async () => {
      try {
        await removeConversations(conversationIds)
        await getKernelStore().dispatch({
          type: 'rules.replace',
          commandId: '',
          rules: replaceCronRules(
            rules,
            cronRules.filter((item) => item.id !== rule.id),
          ),
        })
        refreshNow()
      } catch (e) {
        setActionError(errMsg(e))
      } finally {
        setBusy(false)
      }
    })()
  }

  const clean = (conversationIds: readonly string[]): void => {
    setCleaning(true)
    setActionError(null)
    void (async () => {
      try {
        await removeConversations(conversationIds)
        refreshNow()
      } catch (e) {
        setActionError(errMsg(e))
      } finally {
        setCleaning(false)
      }
    })()
  }

  const run = (rule: CronRule): void => {
    setRunningId(rule.id)
    setActionError(null)
    void (async () => {
      try {
        await getKernelStore().dispatch({ type: 'rule.trigger', commandId: '', ruleId: rule.id })
        refreshNow()
      } catch (e) {
        setActionError(errMsg(e))
      } finally {
        setRunningId(null)
      }
    })()
  }

  const blankSchedule = (): CronRule => {
    const to: RuleTarget =
      firstWorkflow !== undefined
        ? { workflowId: firstWorkflow.id }
        : firstAgent !== undefined
          ? { agentId: firstAgent.id }
          : commandRuntimes[0] !== undefined
            ? { script: defaultScript(commandRuntimes[0].id) }
            : { agentId: '' }
    return {
      id: newRuleId(),
      name: '',
      when: { cron: '0 9 * * *' },
      to,
      enabled: true,
    }
  }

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
    refreshNow()
    setEditing(null)
  }

  return (
    <div className="flex flex-col gap-3">
      <FormError
        message={error}
        onDismiss={actionError === null ? undefined : () => setActionError(null)}
      />

      <div className="flex flex-wrap items-center justify-end gap-3">
        <Button type="button" variant="default" size="sm" disabled={locked} onClick={openCreate}>
          <PlusIcon className="size-4" aria-hidden="true" />
          新建定时任务
        </Button>
      </div>

      <div className="flex flex-wrap items-center gap-2">
        <span className={cn(badgeCls)}>共 {cronRules.length} 条</span>
        <span className="text-xs text-faint-foreground">v{version}</span>
        {noTargets && <span className="text-sm text-warning">先建工作流或智能体</span>}
        {busy && <span className="text-xs text-faint-foreground">正在写入定时任务…</span>}
        {cleaning && <span className="text-xs text-faint-foreground">正在清理执行对话…</span>}
      </div>

      {cronRules.length === 0 ? (
        <div className="flex flex-col items-center gap-3 rounded-xl border border-dashed border-border px-4 py-8 text-center">
          <span className="grid size-10 place-items-center rounded-full bg-accent text-muted-foreground">
            <ScheduleIcon className="size-5" />
          </span>
          <div className="flex flex-col gap-1">
            <p className="text-sm font-medium text-foreground">暂无定时任务</p>
            <p className="text-xs text-faint-foreground">
              定时任务到点自动执行工作流、智能体或脚本；先建一条，到点后会自动开始。
            </p>
          </div>
          <Button type="button" variant="default" size="sm" disabled={locked} onClick={openCreate}>
            创建第一条定时任务
          </Button>
        </div>
      ) : (
        <ul className="divide-y divide-border overflow-hidden rounded-xl border border-border">
          {cronRules.map((rule) => {
            const running = runningId === rule.id
            const activity = activityByRule.get(rule.id)
            const last = activity?.lastRun
            const skippedReason = activity?.lastFireSkippedReason
            const conversationIds = activity?.conversationIds ?? []
            const warning = stageWarning(rule)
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
                  {warning !== null && (
                    <span
                      className={cn(
                        'line-clamp-2 text-xs',
                        warning.destructive ? 'text-destructive' : 'text-warning',
                      )}
                    >
                      {warning.text}
                    </span>
                  )}
                  {nextFireLabel(rule) !== null && (
                    <span className="truncate text-xs text-faint-foreground">
                      下次触发 {nextFireLabel(rule)}
                    </span>
                  )}
                  {last !== undefined && (
                    <>
                      <span className="truncate text-xs text-faint-foreground">
                        最近运行 {STATUS_LABEL[last.status]} · {formatLocalShort(last.createdAt)}
                      </span>
                      {last.error !== null && (
                        <span className="line-clamp-2 text-xs text-destructive">
                          错误：{last.error}
                        </span>
                      )}
                      {last.error === null && last.output !== '' && (
                        <span className="line-clamp-2 text-xs text-faint-foreground">
                          输出：{last.output}
                        </span>
                      )}
                    </>
                  )}
                  {skippedReason !== undefined && (
                    <span className="line-clamp-2 text-xs text-warning">
                      最近一次定时触发未执行：{skippedReason}
                    </span>
                  )}
                  {conversationIds.length > 0 && (
                    <span className="mt-1">
                      <Button
                        type="button"
                        variant="quiet-destructive"
                        size="sm"
                        className="h-6 px-2 text-xs"
                        aria-label={`清理执行对话 ${rule.name}`}
                        disabled={locked}
                        onClick={() => setPendingClean({ rule, conversationIds })}
                      >
                        清理执行对话
                      </Button>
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
                      disabled={locked}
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
                        disabled={locked || runningId !== null || !rule.enabled}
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
                    disabled={locked}
                    onClick={() => open(rule, false)}
                  >
                    <EditIcon className="size-3.5" />
                  </Button>
                  <Button
                    type="button"
                    variant="ghost-destructive"
                    size="icon-sm"
                    aria-label={`删除定时任务 ${rule.name}`}
                    disabled={locked}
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
          runtimes={runtimes}
          onSubmit={save}
          onCancel={() => setEditing(null)}
        />
      )}

      {pendingRemove !== null && (
        <ConfirmDialog
          title="删除定时任务"
          description={`定时任务「${pendingRemove.name}」删除后不可撤销，之后不再触发；已开始的执行不受影响。${
            pendingRemoveConversations.length > 0
              ? `同时清理该任务的 ${pendingRemoveConversations.length} 个执行对话。`
              : ''
          }`}
          onCancel={() => setPendingRemove(null)}
          onConfirm={() => {
            const target = pendingRemove
            const conversationIds = pendingRemoveConversations
            setPendingRemove(null)
            remove(target, conversationIds)
          }}
        />
      )}

      {pendingClean !== null && (
        <ConfirmDialog
          title="清理执行对话"
          description={`将删除定时任务「${pendingClean.rule.name}」的 ${pendingClean.conversationIds.length} 个执行对话（保留运行记录）；对话删除后不可恢复。`}
          onCancel={() => setPendingClean(null)}
          onConfirm={() => {
            const conversationIds = pendingClean.conversationIds
            setPendingClean(null)
            clean(conversationIds)
          }}
        />
      )}
    </div>
  )
}
