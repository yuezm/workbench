import { useState, type FormEvent, type ReactElement } from 'react'
import { ChevronRightIcon, ListTodoIcon } from 'lucide-react'
import type { Task, TaskPhase, WorkflowWithStages } from '@workbench/protocol/entities'
import { THREAD_LIMITS, type ThreadRow } from '@workbench/protocol/thread'
import { Button } from '@workbench/client-ui-primitives/button'
import { Tooltip, TooltipContent, TooltipTrigger } from '@workbench/client-ui-primitives/tooltip'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@workbench/client-ui-primitives/dialog'
import { Field } from '@workbench/client-ui-kit/field'
import { FormError } from '@workbench/client-ui-kit/form-error'
import { Input } from '@workbench/client-ui-primitives/input'
import { badgeCls } from '@workbench/client-ui-kit/panel'
import { Textarea } from '@workbench/client-ui-primitives/textarea'
import { cn } from '@workbench/client-ui-kit/cn'
import { formatLocalDateTime } from '@workbench/client-ui-kit/time'
import { getKernelStore } from '@workbench/client-kernel-store'
import { useKernelView, useKernelViewState } from '@workbench/client-shell/useKernelView'
import { phaseOfTask } from '../model/task-phase'
import { TASK_PHASE_LABEL, taskPhaseMeta } from '../model/stage-kinds'
import { DetailHeader } from './DetailHeader'

const errMsg = (e: unknown): string => (e instanceof Error ? e.message : String(e))

const textareaCls = 'min-h-16 resize-y'

type BusyAction = 'note' | 'bind' | 'close' | 'remove'

export interface ThreadDetailPageProps {
  threadId: string
  onBack: () => void
  onOpenTask: (taskId: string) => void
  onRemoved?: () => void
}

interface TaskNode {
  task: Task
  children: TaskNode[]
}

function taskTree(tasks: Task[], rootTaskIds: string[]): TaskNode[] {
  const byId = new Map(tasks.map((task) => [task.id, task]))
  const childrenOf = new Map<string, Task[]>()
  for (const task of tasks) {
    const parentId = task.parentTaskId
    if (parentId === null || !byId.has(parentId)) continue
    const list = childrenOf.get(parentId) ?? []
    list.push(task)
    childrenOf.set(parentId, list)
  }

  const visited = new Set<string>()
  const nodeFor = (task: Task): TaskNode => {
    visited.add(task.id)
    const children = (childrenOf.get(task.id) ?? [])
      .filter((child) => !visited.has(child.id))
      .map(nodeFor)
    return { task, children }
  }

  const roots: TaskNode[] = []
  const rootIds = [
    ...rootTaskIds,
    ...tasks
      .filter((task) => task.parentTaskId === null || !byId.has(task.parentTaskId))
      .map((task) => task.id),
  ]
  for (const id of rootIds) {
    const task = byId.get(id)
    if (task === undefined || visited.has(task.id)) continue
    roots.push(nodeFor(task))
  }
  // 父任务缺失 / 环导致的悬挂节点：作为根展示，不让任务从面板里消失
  for (const task of tasks) {
    if (!visited.has(task.id)) roots.push(nodeFor(task))
  }
  return roots
}

function TaskTreeItem({
  node,
  depth,
  workflowLabel,
  phaseOf,
  sourceOf,
  onOpenTask,
}: {
  node: TaskNode
  depth: number
  /** 仅跨流程话题给任务行挂工作流名，免得单流程时每行都是噪音 */
  workflowLabel?: (task: Task) => string | undefined
  phaseOf: (task: Task) => TaskPhase
  sourceOf: (task: Task) => string | undefined
  onOpenTask: (taskId: string) => void
}): ReactElement {
  const phase = phaseOf(node.task)
  const phaseMeta = taskPhaseMeta(phase)
  const source = sourceOf(node.task)
  const workflowName = workflowLabel?.(node.task)
  const hasMeta = depth > 0 || workflowName !== undefined || source !== undefined
  return (
    <li>
      <Tooltip>
        <TooltipTrigger asChild>
          <button
            type="button"
            aria-label={`打开任务：${node.task.title}`}
            onClick={() => onOpenTask(node.task.id)}
            className="group flex w-full cursor-pointer items-center gap-3 px-3 py-2.5 text-left transition-colors outline-none hover:bg-accent focus-visible:bg-accent focus-visible:ring-2 focus-visible:ring-ring/60"
          >
            <span
              aria-hidden="true"
              className="flex size-7 shrink-0 items-center justify-center rounded-md bg-muted text-faint-foreground"
            >
              <ListTodoIcon className="size-3.5" />
            </span>
            <span className="flex min-w-0 flex-1 flex-col gap-0.5">
              <span className="block truncate text-sm leading-5 font-medium text-foreground">
                {node.task.title}
              </span>
              {hasMeta && (
                <span className="flex min-w-0 items-center gap-1.5 text-xs leading-4 text-faint-foreground">
                  {depth > 0 && <span className="shrink-0">子任务</span>}
                  {workflowName !== undefined && (
                    <span className="truncate">工作流 · {workflowName}</span>
                  )}
                  {source !== undefined && <span className="truncate">承接自 {source}</span>}
                </span>
              )}
            </span>
            <span className="flex shrink-0 items-center gap-2">
              <span
                className={cn(
                  'inline-flex h-5 shrink-0 items-center rounded-md px-2 text-xs leading-none font-medium',
                  phaseMeta.chip,
                  phaseMeta.text,
                )}
                data-task-phase={phase}
              >
                {TASK_PHASE_LABEL[phase]}
              </span>
              <ChevronRightIcon
                className="size-3.5 shrink-0 text-faint-foreground transition-transform duration-150 group-hover:translate-x-0.5 motion-reduce:transition-none"
                aria-hidden="true"
              />
            </span>
          </button>
        </TooltipTrigger>
        <TooltipContent>{node.task.title}</TooltipContent>
      </Tooltip>
      {node.children.length > 0 && (
        <ul className="ml-6 divide-y divide-border border-t border-l border-border">
          {node.children.map((child) => (
            <TaskTreeItem
              key={child.task.id}
              node={child}
              depth={depth + 1}
              workflowLabel={workflowLabel}
              phaseOf={phaseOf}
              sourceOf={sourceOf}
              onOpenTask={onOpenTask}
            />
          ))}
        </ul>
      )}
    </li>
  )
}

function NotesSection({
  thread,
  text,
  busy,
  error,
  onChange,
  onSubmit,
}: {
  thread: ThreadRow
  text: string
  busy: boolean
  error: string | null
  onChange: (text: string) => void
  onSubmit: (event: FormEvent) => void
}): ReactElement {
  return (
    <section aria-label="笔记" className="flex flex-col gap-1.5">
      <h3 className="flex items-center gap-2 text-base font-medium text-foreground">
        笔记
        <span className={badgeCls}>{thread.notes.length}</span>
        <span className="text-xs font-normal text-faint-foreground">仅资料</span>
      </h3>
      {thread.notes.length === 0 ? (
        <p className="rounded-lg border border-dashed border-border px-3 py-2 text-sm text-faint-foreground">
          暂无笔记
        </p>
      ) : (
        <ul className="max-h-56 divide-y divide-border overflow-auto rounded-xl border border-border">
          {thread.notes.map((note) => (
            <li key={note.id} className="px-3 py-2">
              <div className="flex items-center gap-2 text-xs text-faint-foreground">
                <span>{note.author === 'owner' ? '我' : '智能体'}</span>
                <span className="tabular-nums">{formatLocalDateTime(note.at)}</span>
              </div>
              <p className="text-sm whitespace-pre-wrap text-muted-foreground">{note.text}</p>
            </li>
          ))}
        </ul>
      )}

      <form className="flex flex-col gap-2" onSubmit={onSubmit}>
        <Textarea
          aria-label="线程笔记"
          className={textareaCls}
          maxLength={THREAD_LIMITS.noteText}
          placeholder="补充背景，仅作资料"
          value={text}
          disabled={busy}
          onChange={(e) => onChange(e.target.value)}
        />
        {/* 笔记的失败就地贴在自己的输入框下方，不用去页顶找 */}
        <FormError message={error} />
        <div className="flex justify-end">
          <Button type="submit" variant="secondary" size="sm" disabled={busy}>
            添加笔记
          </Button>
        </div>
      </form>
    </section>
  )
}

function BindSection({
  thread,
  source,
  externalRef,
  busy,
  sourceError,
  refError,
  formError,
  onChangeSource,
  onChangeExternalRef,
  onSubmit,
}: {
  thread: ThreadRow
  source: string
  externalRef: string
  busy: boolean
  sourceError?: string
  refError?: string
  formError?: string | null
  onChangeSource: (value: string) => void
  onChangeExternalRef: (value: string) => void
  onSubmit: (event: FormEvent) => void
}): ReactElement {
  return (
    <section aria-label="绑定入口" className="flex flex-col gap-1.5">
      <h3 className="text-base font-medium text-foreground">绑定入口</h3>
      {thread.externalRef !== null ? (
        <p className="rounded-lg border border-border bg-card px-3 py-2 text-sm text-muted-foreground">
          已绑定：
          <span className="font-mono text-muted-foreground">{thread.source}</span>
          {' / '}
          <span className="font-mono text-muted-foreground">{thread.externalRef}</span>
        </p>
      ) : (
        <form className="flex flex-col gap-2" onSubmit={onSubmit}>
          <div className="grid grid-cols-2 gap-2">
            <Field label="入口来源" required error={sourceError}>
              <Input
                aria-label="入口来源"
                maxLength={THREAD_LIMITS.source}
                placeholder="github / mail / webhook"
                value={source}
                disabled={busy}
                onChange={(e) => onChangeSource(e.target.value)}
              />
            </Field>
            <Field label="外部入口键" required error={refError}>
              <Input
                aria-label="外部入口键"
                maxLength={THREAD_LIMITS.externalRef}
                placeholder="issue-123 / thread-id"
                value={externalRef}
                disabled={busy}
                onChange={(e) => onChangeExternalRef(e.target.value)}
              />
            </Field>
          </div>
          {/* 内核拒绝绑定的原因（入口键被占用等）就地贴在提交按钮上方 */}
          <FormError message={formError} />
          <div className="flex items-center justify-between gap-2">
            <p className="text-xs text-faint-foreground">同一入口的新事件归到本线程。</p>
            <Button type="submit" variant="secondary" size="sm" disabled={busy}>
              绑定
            </Button>
          </div>
        </form>
      )}
    </section>
  )
}

function ThreadContent({
  thread,
  tasks,
  workflowNames,
  workflows,
  onOpenTask,
  onRemoved,
}: {
  thread: ThreadRow
  tasks: Task[]
  workflowNames: ReadonlyMap<string, string>
  workflows: WorkflowWithStages[]
  onOpenTask: (taskId: string) => void
  onRemoved?: () => void
}): ReactElement {
  const [busy, setBusy] = useState<BusyAction | null>(null)
  const [noteError, setNoteError] = useState<string | null>(null)
  const [bindErrors, setBindErrors] = useState<{
    source?: string
    ref?: string
    form?: string
  }>({})
  const [closeError, setCloseError] = useState<string | null>(null)
  const [removeError, setRemoveError] = useState<string | null>(null)
  const [confirmRemove, setConfirmRemove] = useState(false)
  const [noteText, setNoteText] = useState('')
  const [bindSource, setBindSource] = useState('')
  const [bindRef, setBindRef] = useState('')

  const busyNow = busy !== null
  const closed = thread.status === 'closed'

  /** 写操作错误按表单分开存，失败文案贴在用户刚动过的地方，不丢到页顶 */
  const runAction = (
    action: BusyAction,
    task: () => Promise<void>,
    fail: (message: string) => void,
  ): void => {
    setBusy(action)
    setNoteError(null)
    setBindErrors({})
    setCloseError(null)
    setRemoveError(null)
    void (async () => {
      try {
        await task()
      } catch (e) {
        fail(errMsg(e))
      } finally {
        setBusy(null)
      }
    })()
  }

  const addNote = (event: FormEvent): void => {
    event.preventDefault()
    const text = noteText.trim()
    if (text === '') {
      setNoteError('笔记不能为空')
      return
    }
    runAction(
      'note',
      async () => {
        await getKernelStore().dispatch({
          type: 'thread.note',
          commandId: '',
          threadId: thread.id,
          text,
        })
        setNoteText('')
      },
      setNoteError,
    )
  }

  const bind = (event: FormEvent): void => {
    event.preventDefault()
    const source = bindSource.trim()
    const externalRef = bindRef.trim()
    if (source === '') {
      setBindErrors({ source: '入口来源必填' })
      return
    }
    if (externalRef === '') {
      setBindErrors({ ref: '入口键必填' })
      return
    }
    runAction(
      'bind',
      async () => {
        await getKernelStore().dispatch({
          type: 'thread.bind',
          commandId: '',
          threadId: thread.id,
          source,
          externalRef,
        })
        setBindSource('')
        setBindRef('')
      },
      (message) => setBindErrors({ form: message }),
    )
  }

  const closeThread = (): void => {
    runAction(
      'close',
      async () => {
        await getKernelStore().dispatch({
          type: 'thread.close',
          commandId: '',
          threadId: thread.id,
        })
      },
      setCloseError,
    )
  }

  /** 删除线程连同任务与执行记录，成功后立刻出栈，避免停在不存在的详情 */
  const deleteThread = (): void => {
    runAction(
      'remove',
      async () => {
        await getKernelStore().dispatch({
          type: 'thread.remove',
          commandId: '',
          threadId: thread.id,
        })
        setConfirmRemove(false)
        onRemoved?.()
      },
      (message) => {
        // 失败时把弹窗收起，原因贴在底部动作区（弹窗里再塞一坨错误信息容易被忽略）
        setConfirmRemove(false)
        setRemoveError(message)
      },
    )
  }

  const phaseOf = (task: Task): TaskPhase => phaseOfTask(task, workflows)
  const titleOf = new Map(tasks.map((task) => [task.id, task.title]))
  const sourceOf = (task: Task): string | undefined =>
    task.handoffFromTaskId === null
      ? undefined
      : (titleOf.get(task.handoffFromTaskId) ?? task.handoffFromTaskId.slice(0, 8))

  const roots = taskTree(tasks, thread.rootTaskIds)
  /** 话题跨多个流程才给任务行挂工作流徽标，避免单流程旧话题每行塞噪音 */
  const crossFlow = new Set(tasks.map((task) => task.workflowId)).size > 1
  const badgeOf = (task: Task): string | undefined =>
    crossFlow ? workflowNames.get(task.workflowId) : undefined

  return (
    <>
      {/* 页面级动作失败统一贴在内容区顶部（与任务详情同位置），不埋到底部动作区里 */}
      <FormError message={closeError} />
      <FormError message={removeError} />

      <dl className="grid grid-cols-2 gap-x-6 gap-y-2 rounded-xl border border-border bg-card px-4 py-3 text-sm sm:grid-cols-4">
        <div className="flex min-w-0 flex-col gap-0.5">
          <dt className="text-xs text-muted-foreground">来源</dt>
          <dd className="truncate font-mono text-muted-foreground">{thread.source}</dd>
        </div>
        <div className="flex min-w-0 flex-col gap-0.5">
          <dt className="text-xs text-muted-foreground">外部入口</dt>
          <dd className="truncate font-mono text-muted-foreground">
            {thread.externalRef ?? '未绑定'}
          </dd>
        </div>
        <div className="flex min-w-0 flex-col gap-0.5">
          <dt className="text-xs text-muted-foreground">状态</dt>
          <dd className="text-muted-foreground">{closed ? '已归档' : '进行中'}</dd>
        </div>
        <div className="flex min-w-0 flex-col gap-0.5">
          <dt className="text-xs text-muted-foreground">并发</dt>
          <dd className="text-muted-foreground tabular-nums">{thread.concurrency}</dd>
        </div>
      </dl>

      {/* 写操作进行中：按钮会一起变灰，这里说清楚为什么点不动其它动作 */}
      {busyNow && <p className="text-xs text-faint-foreground">正在提交…</p>}

      <section aria-label="任务列表" className="flex flex-col gap-1.5">
        <h3 className="flex items-center gap-2 text-base font-medium text-foreground">
          任务列表
          <span className={badgeCls}>{thread.taskIds.length}</span>
        </h3>
        {roots.length === 0 ? (
          <p className="rounded-lg border border-dashed border-border px-3 py-2 text-sm text-faint-foreground">
            暂无任务
          </p>
        ) : (
          <ul className="divide-y divide-border overflow-hidden rounded-xl border border-border bg-card">
            {roots.map((node) => (
              <TaskTreeItem
                key={node.task.id}
                node={node}
                depth={0}
                workflowLabel={badgeOf}
                phaseOf={phaseOf}
                sourceOf={sourceOf}
                onOpenTask={onOpenTask}
              />
            ))}
          </ul>
        )}
      </section>

      <NotesSection
        thread={thread}
        text={noteText}
        busy={busyNow}
        error={noteError}
        onChange={(value) => {
          setNoteError(null)
          setNoteText(value)
        }}
        onSubmit={addNote}
      />

      <BindSection
        thread={thread}
        source={bindSource}
        externalRef={bindRef}
        busy={busyNow}
        sourceError={bindErrors.source}
        refError={bindErrors.ref}
        formError={bindErrors.form}
        onChangeSource={(value) => {
          setBindErrors({})
          setBindSource(value)
        }}
        onChangeExternalRef={(value) => {
          setBindErrors({})
          setBindRef(value)
        }}
        onSubmit={bind}
      />

      {/* 页面级终态动作统一在内容区底部（与任务详情同位置）：左说明、右按钮 */}
      <div
        role="group"
        aria-label="页面动作"
        className={cn(
          'flex items-center gap-3 border-t border-border pt-3',
          closed ? 'justify-between' : 'justify-end',
        )}
      >
        {closed && <p className="text-xs text-faint-foreground">线程已归档。</p>}
        <div className="flex shrink-0 items-center gap-2">
          {!closed && (
            <Button
              type="button"
              variant="secondary"
              size="sm"
              disabled={busyNow}
              onClick={closeThread}
            >
              归档
            </Button>
          )}
          <Button
            type="button"
            variant="destructive"
            size="sm"
            disabled={busyNow}
            onClick={() => setConfirmRemove(true)}
          >
            删除线程
          </Button>
        </div>
      </div>

      {/* 删除是终态动作：连带任务与执行记录，先问一次再动手 */}
      {confirmRemove && (
        <Dialog open onOpenChange={() => setConfirmRemove(false)}>
          <DialogContent className="sm:max-w-md">
            <DialogHeader>
              <DialogTitle>删除线程</DialogTitle>
              <DialogDescription>
                线程「{thread.title}」、它下面的 {thread.taskIds.length}{' '}
                个任务与执行记录（运行记录、落盘归档）会一起删除，不能撤销。话题里跨流程的工单会一起删除。
              </DialogDescription>
            </DialogHeader>
            <DialogFooter>
              <Button
                type="button"
                variant="quiet"
                size="sm"
                disabled={busyNow}
                onClick={() => setConfirmRemove(false)}
              >
                取消
              </Button>
              <Button
                type="button"
                variant="destructive"
                size="sm"
                disabled={busyNow}
                onClick={deleteThread}
              >
                删除
              </Button>
            </DialogFooter>
          </DialogContent>
        </Dialog>
      )}
    </>
  )
}

export function ThreadDetailPage({
  threadId,
  onBack,
  onOpenTask,
  onRemoved,
}: ThreadDetailPageProps): ReactElement {
  const state = useKernelViewState('thread.byId', { threadId })
  const detail = state.data
  const workflows = useKernelView('workflows.all') ?? []
  const workflowNames = new Map(workflows.map((workflow) => [workflow.id, workflow.name]))
  const title = detail === undefined || detail === null ? '线程' : `线程 · ${detail.thread.title}`
  const hint =
    detail === undefined || detail === null
      ? '读取线程中'
      : `${detail.thread.source} · ${detail.thread.taskIds.length} 个任务`

  return (
    <section aria-label="线程详情" className="flex min-h-0 flex-1 flex-col overflow-hidden">
      <DetailHeader title={title} hint={hint} onBack={onBack} />

      <div className="min-h-0 flex-1 overflow-auto px-6 py-5">
        <FormError message={state.error} />

        {detail === undefined ? (
          state.error === null && <p className="text-xs text-faint-foreground">正在读取线程…</p>
        ) : detail === null ? (
          <p className="rounded-lg border border-dashed border-border px-3 py-2 text-sm text-faint-foreground">
            线程不存在
          </p>
        ) : (
          <div className="mx-auto flex w-full max-w-3xl flex-col gap-4">
            <ThreadContent
              thread={detail.thread}
              tasks={detail.tasks}
              workflowNames={workflowNames}
              workflows={workflows}
              onOpenTask={onOpenTask}
              onRemoved={onRemoved}
            />
          </div>
        )}
      </div>
    </section>
  )
}
