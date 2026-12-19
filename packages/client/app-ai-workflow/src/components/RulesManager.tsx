import { useState, type ReactElement } from 'react'
import { PlayIcon, PlusIcon, Trash2Icon } from 'lucide-react'
import type { WorkflowWithStages } from '@workbench/protocol/entities'
import type { RuleNextFire } from '@workbench/protocol/rules'
import type { AutomationRule } from '@workbench/protocol/rules'
import type { Authority } from '@workbench/protocol/authority'
import { Button } from '@workbench/client-ui-primitives/button'
import { FormError } from '@workbench/client-ui-kit/form-error'
import { badgeCls } from '@workbench/client-ui-kit/panel'
import { cn } from '@workbench/client-ui-kit/cn'
import { formatLocalShort } from '@workbench/client-ui-kit/time'
import { getKernelStore } from '@workbench/client-kernel-store'
import { useKernelView, useKernelViewState } from '@workbench/client-shell/useKernelView'
import { AuthorityPanel } from './AuthorityPanel'
import { RuleDialog } from './RuleDialog'
import { RulePreviewPanel } from './RulePreviewPanel'
import { EditIcon } from './icons'

const errMsg = (e: unknown): string => (e instanceof Error ? e.message : String(e))

const EMPTY_RULES: AutomationRule[] = []

/** 规则 id 由 renderer 生成（内核只校验唯一）；无 WebCrypto 时退化为时间戳 + 计数。 */
let fallbackRuleId = 0
function newRuleId(): string {
  const cryptoApi = (globalThis as { crypto?: { randomUUID?: () => string } }).crypto
  if (typeof cryptoApi?.randomUUID === 'function') return cryptoApi.randomUUID()
  fallbackRuleId += 1
  return `rule-${Date.now()}-${fallbackRuleId}`
}

function blankRule(): AutomationRule {
  return {
    id: newRuleId(),
    name: '',
    when: { source: '', types: [] },
    to: { workflowId: '' },
    enabled: true,
  }
}

const TEMPLATES: Record<'issue' | 'daily', () => AutomationRule> = {
  issue: () => ({
    id: newRuleId(),
    name: 'Issue 进研发',
    when: { source: 'github', types: ['issues.opened'] },
    to: { workflowId: '', task: { titleFrom: 'subject' } },
    enabled: true,
  }),
  daily: () => ({
    id: newRuleId(),
    name: '每日早报',
    when: { cron: '0 9 * * *' },
    to: { workflowId: '' },
    prompt: '汇总昨日进展并给出今日计划',
    enabled: true,
  }),
}

function RuleIcon({ className }: { className?: string }): ReactElement {
  return (
    <svg
      width="14"
      height="14"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={1.8}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      className={className}
    >
      <path d="M13 3 5 13h5l-1 8 8-11h-5z" />
    </svg>
  )
}

/** cron 解析在内核：这里只原样展示表达式，不解释语义 */
function conditionLabel(rule: AutomationRule): string {
  return 'cron' in rule.when
    ? `定时 · ${rule.when.cron}`
    : `事件 · ${rule.when.source} · ${rule.when.types.join(', ')}`
}

/** 空值引用稳定：避免每次渲染都换一个新的 `[]` 触发重订阅 */
const EMPTY_NEXT_FIRES: RuleNextFire[] = []

const formatNextAt = (iso: string): string => formatLocalShort(iso)

export function RulesManager(): ReactElement {
  const rulesState = useKernelViewState('rules.all')
  const authorityState = useKernelViewState('authority.current')
  const workflows = useKernelView('workflows.all') ?? []
  const projects = useKernelView('projects.all') ?? []
  const rules = rulesState.data?.rules ?? EMPTY_RULES
  const version = rulesState.data?.version ?? 0
  const [actionError, setActionError] = useState<string | null>(null)
  const [editing, setEditing] = useState<AutomationRule | null>(null)
  const [isNew, setIsNew] = useState(false)
  /** 整批替换进行中：禁行内动作，防止用旧视图覆盖别人的改动 */
  const [busy, setBusy] = useState(false)
  const [runningId, setRunningId] = useState<string | null>(null)
  const [previewOpen, setPreviewOpen] = useState(false)
  const [nowForNext] = useState(() => new Date().toISOString())
  const nextFires = useKernelView('rules.next', { now: nowForNext }) ?? EMPTY_NEXT_FIRES

  const error = actionError ?? rulesState.error
  const noWorkflows = workflows.length === 0

  const workflowOf = (id: string): WorkflowWithStages | undefined =>
    workflows.find((item) => item.id === id)

  const targetLabel = (rule: AutomationRule): string => {
    const workflow = workflowOf(rule.to.workflowId)
    if (workflow === undefined) return rule.to.workflowId
    const stage = workflow.stages.find((item) => item.id === rule.to.stageId)
    return stage === undefined ? workflow.name : `${workflow.name} / ${stage.name}`
  }

  const nextFireLabel = (rule: AutomationRule): string | null => {
    const next = nextFires.find((item) => item.ruleId === rule.id)?.nextAt ?? null
    return next === null ? null : formatNextAt(next)
  }

  const dispatchRules = async (next: AutomationRule[]): Promise<void> => {
    await getKernelStore().dispatch({ type: 'rules.replace', commandId: '', rules: next })
  }

  /** 保存准入配置必须显式带 authority：省略会保留现值，无法切回兼容 */
  const saveAuthority = async (authority: Authority | null): Promise<void> => {
    setBusy(true)
    setActionError(null)
    try {
      await getKernelStore().dispatch({
        type: 'rules.replace',
        commandId: '',
        rules,
        authority,
      })
    } catch (e) {
      setActionError(errMsg(e))
      throw e
    } finally {
      setBusy(false)
    }
  }

  const write = (next: AutomationRule[]): void => {
    setBusy(true)
    setActionError(null)
    void (async () => {
      try {
        await dispatchRules(next)
      } catch (e) {
        setActionError(errMsg(e))
      } finally {
        setBusy(false)
      }
    })()
  }

  const toggle = (rule: AutomationRule): void => {
    write(rules.map((item) => (item.id === rule.id ? { ...item, enabled: !item.enabled } : item)))
  }

  const remove = (rule: AutomationRule): void => {
    write(rules.filter((item) => item.id !== rule.id))
  }

  const run = (rule: AutomationRule): void => {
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

  const open = (rule: AutomationRule, created: boolean): void => {
    setActionError(null)
    setIsNew(created)
    setEditing(rule)
  }

  const save = async (rule: AutomationRule): Promise<void> => {
    const exists = rules.some((item) => item.id === rule.id)
    const next = exists
      ? rules.map((item) => (item.id === rule.id ? rule : item))
      : [...rules, rule]
    await dispatchRules(next)
    setEditing(null)
  }

  return (
    <div className="flex flex-col gap-3">
      {/* 写命令失败可关掉；读视图失败是持续状态，不给关闭入口 */}
      <FormError
        message={error}
        onDismiss={actionError === null ? undefined : () => setActionError(null)}
      />

      <div className="flex flex-wrap items-center justify-between gap-3">
        <p className="text-xs text-faint-foreground">命中后建任务</p>
        <div className="flex flex-wrap items-center gap-2">
          <Button
            type="button"
            variant="secondary"
            size="sm"
            disabled={noWorkflows || busy}
            title={noWorkflows ? '先建工作流' : undefined}
            onClick={() => open(TEMPLATES.issue(), true)}
          >
            Issue 进研发
          </Button>
          <Button
            type="button"
            variant="secondary"
            size="sm"
            disabled={noWorkflows || busy}
            title={noWorkflows ? '先建工作流' : undefined}
            onClick={() => open(TEMPLATES.daily(), true)}
          >
            每日早报
          </Button>
          <Button
            type="button"
            variant="secondary"
            size="sm"
            aria-expanded={previewOpen}
            onClick={() => setPreviewOpen((value) => !value)}
          >
            {previewOpen ? '收起试跑' : '试跑事件'}
          </Button>
          <Button
            type="button"
            variant="default"
            size="icon-sm"
            disabled={busy}
            aria-label="新建规则"
            title="新建规则"
            onClick={() => open(blankRule(), true)}
          >
            <PlusIcon className="size-4" aria-hidden="true" />
          </Button>
        </div>
      </div>

      {previewOpen && <RulePreviewPanel />}

      <AuthorityPanel
        key={authorityState.data?.policyVersion ?? -1}
        view={authorityState.data ?? null}
        busy={busy}
        onSave={saveAuthority}
      />

      <div className="flex flex-wrap items-center gap-2">
        <span className={cn(badgeCls)}>共 {rules.length} 条</span>
        <span className="text-xs text-faint-foreground">v{version}</span>
        {noWorkflows && <span className="text-sm text-warning">先建工作流</span>}
        {/* 整批写入进行中：整排按钮都会变灰，这里说清原因 */}
        {busy && <span className="text-xs text-faint-foreground">正在写入规则…</span>}
      </div>

      {rules.length === 0 ? (
        <p className="grid place-items-center rounded-xl border border-dashed border-border py-6 text-sm text-faint-foreground">
          暂无规则
        </p>
      ) : (
        <ul className="divide-y divide-border overflow-hidden rounded-xl border border-border">
          {rules.map((rule) => {
            const running = runningId === rule.id
            return (
              <li
                key={rule.id}
                className="flex items-start gap-3 px-4 py-3 transition-colors hover:bg-accent"
              >
                <span className="mt-0.5 grid size-7 shrink-0 place-items-center rounded-md bg-accent text-muted-foreground">
                  <RuleIcon />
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
                    {conditionLabel(rule)}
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
                      aria-label={`启用规则 ${rule.name}`}
                      className="size-4 accent-[var(--ring)]"
                      checked={rule.enabled}
                      disabled={busy}
                      onChange={() => toggle(rule)}
                    />
                    <span>启用</span>
                  </label>
                  <Button
                    type="button"
                    variant="quiet"
                    size="icon-sm"
                    aria-label={`立即运行 ${rule.name}`}
                    title="立即运行"
                    disabled={busy || runningId !== null || !rule.enabled}
                    onClick={() => run(rule)}
                  >
                    <PlayIcon className="size-4" aria-hidden="true" />
                    {running && <span className="sr-only">运行中…</span>}
                  </Button>
                  <Button
                    type="button"
                    variant="quiet"
                    size="icon-sm"
                    aria-label={`编辑规则 ${rule.name}`}
                    title="编辑"
                    disabled={busy}
                    onClick={() => open(rule, false)}
                  >
                    <EditIcon className="size-4" />
                  </Button>
                  <Button
                    type="button"
                    variant="quiet-destructive"
                    size="icon-sm"
                    aria-label={`删除规则 ${rule.name}`}
                    title="删除"
                    disabled={busy}
                    onClick={() => remove(rule)}
                  >
                    <Trash2Icon className="size-4" aria-hidden="true" />
                  </Button>
                </div>
              </li>
            )
          })}
        </ul>
      )}

      {editing !== null && (
        <RuleDialog
          initial={editing}
          isNew={isNew}
          workflows={workflows}
          projects={projects}
          onSubmit={save}
          onCancel={() => setEditing(null)}
        />
      )}
    </div>
  )
}
