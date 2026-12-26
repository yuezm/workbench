import { useState, type FormEvent, type ReactElement } from 'react'
import {
  ArchiveIcon,
  ArchiveRestoreIcon,
  CircleCheckIcon,
  ListChecksIcon,
  RotateCcwIcon,
  SquareIcon,
} from 'lucide-react'
import type {
  Task,
  TaskPhase,
  WorkflowStage,
  WorkflowWithStages,
} from '@workbench/protocol/entities'
import { Button } from '@workbench/client-ui-primitives/button'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@workbench/client-ui-primitives/dialog'
import { Tooltip, TooltipContent, TooltipTrigger } from '@workbench/client-ui-primitives/tooltip'
import { FormError } from '@workbench/client-ui-kit/form-error'
import { cn } from '@workbench/client-ui-kit/cn'
import { badgeCls } from '@workbench/client-ui-kit/panel'
import { getKernelStore } from '@workbench/client-kernel-store'
import { useKernelViewState } from '@workbench/client-shell/useKernelView'
import { ApprovalCards } from './ApprovalCards'
import { DetailHeader } from './DetailHeader'
import { TaskActivity } from './TaskActivity'
import { TaskBrief } from './TaskBrief'
import { TaskCommentForm } from './TaskCommentForm'
import { TaskExecutionPanel } from './TaskExecutionPanel'
import { TaskInfoPanel } from './TaskInfoPanel'
import { MandateSection } from './MandateSection'
import { ReviewPanel } from './ReviewPanel'
import { StageRail } from './StageRail'
import { TaskSummary } from './TaskSummary'
import { ThreadIcon } from './icons'
import { isTaskOver, phaseOfTask } from '../model/task-phase'
import { TASK_PHASE_LABEL, taskPhaseMeta } from '../model/stage-kinds'

const errMsg = (e: unknown): string => (e instanceof Error ? e.message : String(e))

export function rerunStageLabel(stageName: string | null | undefined): string {
  return stageName ?? '当前阶段'
}

export interface TaskDetailPageProps {
  taskId: string
  workflows: WorkflowWithStages[]
  onBack: () => void
  onOpenThread: (threadId: string) => void
  onOpenTask?: (taskId: string) => void
  onRemoved?: () => void
  focusCardId?: string | null
}

export function TaskDetailPage({
  taskId,
  workflows,
  onBack,
  onOpenThread,
  onOpenTask,
  onRemoved,
  focusCardId,
}: TaskDetailPageProps): ReactElement {
  const state = useKernelViewState('task.byId', { taskId })
  const runsState = useKernelViewState('runs.byTask', { taskId })
  const commentsState = useKernelViewState('comments.byTask', { taskId })
  const childrenState = useKernelViewState('tasks.byParent', { taskId })
  const reviewsState = useKernelViewState('reviews.byTask', { taskId })
  const task = state.data ?? null
  const runs = runsState.data ?? []
  const comments = commentsState.data ?? []
  const children: Task[] = childrenState.data ?? []
  const reviews = reviewsState.data ?? []
  const cardsState = useKernelViewState('cards.open')
  const openCards = cardsState.data ?? []
  const cards = openCards.filter((card) => card.taskId === taskId)
  const executingState = useKernelViewState('tasks.executing')
  const executing = (executingState.data ?? []).includes(taskId)
  const threadId = task?.threadId ?? null
  const [draft, setDraft] = useState('')
  const [rerun, setRerun] = useState(true)
  const [posting, setPosting] = useState(false)
  const [postError, setPostError] = useState<string | null>(null)
  const [action, setAction] = useState<
    'rerun' | 'reask' | 'stop' | 'complete' | 'archive' | 'remove' | null
  >(null)
  const [actionError, setActionError] = useState<string | null>(null)
  const [confirmRemove, setConfirmRemove] = useState(false)

  const workflow = task === null ? undefined : workflows.find((w) => w.id === task.workflowId)
  const stage =
    task === null ? undefined : workflow?.stages.find((item) => item.id === task.currentStageId)
  const stageName = stage?.name
  const doneStage =
    task === null ? undefined : workflow?.stages.find((item) => item.builtin === 'done')
  const stageNameOf = (child: Task): string =>
    workflow?.stages.find((item) => item.id === child.currentStageId)?.name ?? '未知阶段'
  const phaseOfChild = (child: Task): TaskPhase => phaseOfTask(child, workflows)
  const phase: TaskPhase = task === null ? 'todo' : phaseOfTask(task, workflows)
  const waitingUser =
    task !== null && !executing && !isTaskOver(phase) && stage?.entryMode === 'user'
  const hint =
    state.error !== null
      ? '读取任务失败'
      : state.data === undefined
        ? '读取任务中'
        : task === null
          ? '未找到任务'
          : `${workflow?.name ?? '未知工作流'} · ${stageName ?? '未知阶段'}`
  /** 勾选「接着做」只在会跑单的阶段（交给智能体 / 执行脚本）有意义（是否真跑仍由内核判定） */
  const canRerun =
    task !== null &&
    !isTaskOver(phase) &&
    (stage?.entryMode === 'agent' || stage?.entryMode === 'script')
  /** 重新执行当前阶段：失败收口后可原地再排一轮；是否可跑由内核再判，UI 只按条件过滤 */
  const canRerunStage = canRerun && !executing && runs.length > 0

  const rerunStage = (): void => {
    setAction('rerun')
    setActionError(null)
    void getKernelStore()
      .dispatch({ type: 'task.rerun', commandId: '', id: taskId })
      .catch((e: unknown) => setActionError(errMsg(e)))
      .finally(() => setAction(null))
  }

  /** 让闸门补一次回执：跑完却没结论时同会话只补 verdict / checks，额度由内核判 */
  const canReask =
    task !== null &&
    !isTaskOver(phase) &&
    stage?.judge != null &&
    stage.entryMode === 'agent' &&
    !executing &&
    runs.length > 0

  const reaskGate = (): void => {
    setAction('reask')
    setActionError(null)
    void getKernelStore()
      .dispatch({ type: 'task.reask', commandId: '', id: taskId })
      .catch((e: unknown) => setActionError(errMsg(e)))
      .finally(() => setAction(null))
  }

  /** 改描述仅限停在待办的任务；阶段由内核再判，界面不给注定被拒的入口 */
  const saveBrief = async (description: string): Promise<void> => {
    await getKernelStore().dispatch({
      type: 'task.update',
      commandId: '',
      id: taskId,
      patch: { description },
    })
  }

  const post = async (text: string, withRerun: boolean): Promise<boolean> => {
    setPosting(true)
    setPostError(null)
    try {
      await getKernelStore().dispatch({
        type: 'task.comment',
        commandId: '',
        taskId,
        text,
        rerun: withRerun,
      })
      return true
    } catch (e) {
      setPostError(errMsg(e))
      return false
    } finally {
      setPosting(false)
    }
  }

  const submit = (event: FormEvent): void => {
    event.preventDefault()
    void post(draft.trim(), rerun && canRerun).then((ok) => {
      if (ok) setDraft('')
    })
  }

  /** 停止执行只取消活跃 run，任务保持进行中；按钮先自行置忙，等内核取消收尾 */
  const stopInteraction = (): void => {
    setAction('stop')
    setActionError(null)
    void getKernelStore()
      .dispatch({ type: 'task.stop', commandId: '', id: taskId })
      .catch((e: unknown) => setActionError(errMsg(e)))
      .finally(() => setAction(null))
  }

  /**
   * 提升为文档（M14）：把某个版本的评审报告写进任务所属项目的 `docs/reviews/`。
   * 归属校验在内核、落盘在宿主；成功后把路径回显给用户（是否提交由人决定）。
   */
  const exportReview = async (reportId: string): Promise<string> => {
    const result = await getKernelStore().dispatch({
      type: 'review.export',
      commandId: '',
      taskId,
      reportId,
    })
    return result.value?.path ?? ''
  }

  /** 移到已完成是完成的人工入口：走 task.move 进终态，任务仍留看板；归档是另一条轴 */
  const finishTask = (stage: WorkflowStage): void => {
    setAction('complete')
    setActionError(null)
    void getKernelStore()
      .dispatch({ type: 'task.move', commandId: '', id: taskId, stageId: stage.id })
      .catch((e: unknown) => setActionError(errMsg(e)))
      .finally(() => setAction(null))
  }

  /** 归档只改 archivedAt，可逆且无业务后果；执行中由内核拒绝，按钮先禁用并写明原因 */
  const toggleArchive = (target: Task): void => {
    setAction('archive')
    setActionError(null)
    void getKernelStore()
      .dispatch({
        type: 'task.archive',
        commandId: '',
        id: taskId,
        archived: target.archivedAt === null,
      })
      .catch((e: unknown) => setActionError(errMsg(e)))
      .finally(() => setAction(null))
  }

  /** 删除任务连同执行记录，线程无其它任务时连线程一起删；成功后必须出栈 */
  const deleteTask = (): void => {
    setAction('remove')
    setActionError(null)
    void getKernelStore()
      .dispatch({ type: 'task.remove', commandId: '', id: taskId })
      .then(() => {
        setConfirmRemove(false)
        onRemoved?.()
      })
      .catch((e: unknown) => {
        // 失败时把弹窗收起，原因贴在页面顶部（弹窗里塞错误容易被当成按钮没反应）
        setConfirmRemove(false)
        setActionError(errMsg(e))
      })
      .finally(() => setAction(null))
  }

  return (
    <section aria-label="任务详情" className="flex min-h-0 flex-1 flex-col overflow-hidden">
      <DetailHeader
        title={task?.title ?? '任务详情'}
        hint={hint}
        onBack={onBack}
        actions={
          <div className="flex shrink-0 items-center gap-1">
            {threadId !== null && (
              <Button
                type="button"
                variant="secondary"
                size="sm"
                aria-label="打开线程"
                onClick={() => onOpenThread(threadId)}
              >
                <ThreadIcon className="size-3.5" />
                线程
              </Button>
            )}
            {canRerunStage && (
              <Tooltip>
                <TooltipTrigger asChild>
                  <Button
                    type="button"
                    variant="ghost"
                    size="icon-sm"
                    aria-label="重新执行"
                    disabled={action !== null}
                    onClick={rerunStage}
                  >
                    <RotateCcwIcon className="size-3.5" />
                  </Button>
                </TooltipTrigger>
                <TooltipContent>重新执行</TooltipContent>
              </Tooltip>
            )}
            {canReask && (
              <Tooltip>
                <TooltipTrigger asChild>
                  <Button
                    type="button"
                    variant="ghost"
                    size="icon-sm"
                    aria-label="补一次回执"
                    disabled={action !== null}
                    onClick={reaskGate}
                  >
                    <ListChecksIcon className="size-3.5" />
                  </Button>
                </TooltipTrigger>
                <TooltipContent>补一次回执</TooltipContent>
              </Tooltip>
            )}
            {task !== null && executing && (
              <Tooltip>
                <TooltipTrigger asChild>
                  <Button
                    type="button"
                    variant="ghost"
                    size="icon-sm"
                    className="text-warning hover:bg-warning/10 hover:text-warning"
                    aria-label="停止执行"
                    disabled={action !== null}
                    onClick={stopInteraction}
                  >
                    <SquareIcon className="size-3.5" />
                  </Button>
                </TooltipTrigger>
                <TooltipContent>停止执行</TooltipContent>
              </Tooltip>
            )}
            {task !== null && !isTaskOver(phase) && doneStage !== undefined && (
              <Tooltip>
                <TooltipTrigger asChild>
                  <Button
                    type="button"
                    variant="ghost"
                    size="icon-sm"
                    aria-label="移到已完成"
                    disabled={executing || action !== null}
                    onClick={() => finishTask(doneStage)}
                  >
                    <CircleCheckIcon className="size-3.5" />
                  </Button>
                </TooltipTrigger>
                <TooltipContent>移到已完成</TooltipContent>
              </Tooltip>
            )}
            {task !== null && (
              <Tooltip>
                <TooltipTrigger asChild>
                  <Button
                    type="button"
                    variant="ghost"
                    size="icon-sm"
                    aria-label={task.archivedAt === null ? '归档' : '取消归档'}
                    disabled={executing || action !== null}
                    onClick={() => toggleArchive(task)}
                  >
                    {task.archivedAt === null ? (
                      <ArchiveIcon className="size-3.5" />
                    ) : (
                      <ArchiveRestoreIcon className="size-3.5" />
                    )}
                  </Button>
                </TooltipTrigger>
                <TooltipContent>{task.archivedAt === null ? '归档' : '取消归档'}</TooltipContent>
              </Tooltip>
            )}
            {task !== null && task.archivedAt !== null && (
              <span className="text-xs text-faint-foreground">已归档</span>
            )}
          </div>
        }
      />

      <div className="min-h-0 flex-1 overflow-auto px-6 py-6">
        {state.error !== null ? (
          <FormError message={state.error} className="rounded-xl" />
        ) : state.data === undefined ? (
          <p className="text-xs text-faint-foreground">正在读取任务…</p>
        ) : task === null ? (
          <div className="mx-auto flex w-full max-w-5xl flex-col items-start gap-2 rounded-xl border border-dashed border-border px-4 py-4">
            <p className="text-sm text-foreground">任务不存在</p>
            <p className="text-xs text-faint-foreground">可能已被删除，或链接里的任务编号有误。</p>
            <Button type="button" variant="quiet" size="sm" onClick={onBack}>
              返回看板
            </Button>
          </div>
        ) : (
          <div className="mx-auto flex w-full max-w-5xl flex-col gap-5">
            <FormError message={actionError} />
            {stage !== undefined && workflow !== undefined && (
              <StageRail stages={workflow.stages} currentStageId={stage.id} />
            )}
            <TaskSummary
              runs={runs}
              reports={reviews}
              stages={workflow?.stages ?? []}
              executing={executing}
              waitingUser={waitingUser}
            />
            {/*
              宽视口两栏：左列四块（审批卡 → 执行记录 → 评审+子任务 → 页面动作），右栏跨四行吸附；
              窄视口按 DOM 顺序单列：审批卡 → 任务说明与信息 → 执行记录 → 评审与子任务 → 页面动作。
              右栏 row-span-4 与左列四块一一对应，增删左列块时同步改。
            */}
            <div className="grid grid-cols-1 gap-x-6 gap-y-5 xl:grid-cols-[minmax(0,1fr)_25rem]">
              <div className="flex min-w-0 flex-col gap-5">
                {/* 卡片视图读失败时卡片会「凭空少一块」，run 却停在 waiting：把原因就地写出来 */}
                <FormError message={cardsState.error} />
                <ApprovalCards cards={cards} focusCardId={focusCardId} />
              </div>

              {/* 右栏只留一张外框卡片，任务说明 / 信息 / 执行 / 授权用内部分隔线分节 */}
              <aside className="flex min-w-0 flex-col divide-y divide-border/70 overflow-hidden rounded-xl border border-border bg-card bg-linear-to-b from-highlight/[0.04] to-transparent xl:sticky xl:top-2 xl:z-10 xl:row-span-4 xl:self-start">
                <TaskBrief task={task} onSave={phase === 'todo' ? saveBrief : undefined} />
                <TaskInfoPanel task={task} stageName={stageName} phase={phase} />
                <TaskExecutionPanel runs={runs} stages={workflow?.stages ?? []} reports={reviews} />
                <MandateSection taskId={task.id} scopeLabel={hint} />
              </aside>

              <section aria-label="上下文" className="flex min-w-0 flex-col gap-3">
                <h3 className="flex items-center gap-2 text-base font-semibold text-foreground">
                  执行记录
                  <span className={badgeCls}>运行 {runs.length}</span>
                  <span className={badgeCls}>反馈 {comments.length}</span>
                </h3>
                {runsState.error !== null && (
                  <FormError message={runsState.error} className="rounded-xl" />
                )}
                {commentsState.error !== null && (
                  <FormError message={commentsState.error} className="rounded-xl" />
                )}
                <TaskActivity
                  runs={runs}
                  comments={comments}
                  stages={workflow?.stages ?? []}
                  reports={reviews}
                  currentStageId={task.currentStageId}
                />
                <TaskCommentForm
                  value={draft}
                  onChange={setDraft}
                  rerun={rerun}
                  onRerunChange={setRerun}
                  canRerun={canRerun}
                  busy={posting}
                  error={postError}
                  onSubmit={submit}
                />
              </section>

              <div className="flex min-w-0 flex-col gap-5">
                {/* 子任务读失败同理：空列表和「读不到」是两件事 */}
                <FormError message={childrenState.error} />
                {children.length > 0 && (
                  <section aria-label="子任务" className="flex flex-col gap-2">
                    <h3 className="flex items-center gap-2 text-base font-semibold text-foreground">
                      子任务
                      <span className={badgeCls}>
                        {children.filter((child) => phaseOfChild(child) === 'finished').length}/
                        {children.length}
                      </span>
                    </h3>
                    <ul className="flex flex-col gap-1.5">
                      {children.map((child) => (
                        <li key={child.id}>
                          <button
                            type="button"
                            disabled={onOpenTask === undefined}
                            onClick={() => onOpenTask?.(child.id)}
                            className={cn(
                              'flex w-full items-center gap-2 rounded-lg border border-border bg-card px-3 py-2 text-left text-sm text-foreground transition-colors duration-150',
                              onOpenTask !== undefined && 'hover:border-input hover:bg-accent/60',
                              'disabled:cursor-default',
                            )}
                          >
                            <span className="min-w-0 flex-1 truncate">{child.title}</span>
                            <span className="shrink-0 text-xs text-faint-foreground">
                              {stageNameOf(child)}
                            </span>
                            <span
                              className={[
                                'shrink-0 rounded-sm px-1.5 py-0.5 text-xs',
                                taskPhaseMeta(phaseOfChild(child)).chip,
                                taskPhaseMeta(phaseOfChild(child)).text,
                              ].join(' ')}
                              data-task-phase={phaseOfChild(child)}
                            >
                              {TASK_PHASE_LABEL[phaseOfChild(child)]}
                            </span>
                          </button>
                        </li>
                      ))}
                    </ul>
                  </section>
                )}
                <FormError message={reviewsState.error} />
                <ReviewPanel
                  reports={reviews}
                  stages={workflow?.stages ?? []}
                  onExport={exportReview}
                />
              </div>

              <div
                role="group"
                aria-label="页面动作"
                className="flex min-w-0 items-center justify-end gap-3 border-t border-border pt-3"
              >
                <div className="flex shrink-0 items-center gap-2">
                  <Button
                    type="button"
                    variant="quiet-destructive"
                    size="sm"
                    disabled={action !== null}
                    onClick={() => setConfirmRemove(true)}
                  >
                    删除任务
                  </Button>
                </div>
              </div>
            </div>
          </div>
        )}
      </div>

      {task !== null && confirmRemove && (
        <Dialog open onOpenChange={() => setConfirmRemove(false)}>
          <DialogContent className="sm:max-w-md">
            <DialogHeader>
              <DialogTitle>删除任务</DialogTitle>
              <DialogDescription>
                任务「{task.title}」与执行记录（运行记录、反馈、落盘归档）一起删除，不可撤销。
                线程里没有别的任务时线程也一并删除。
              </DialogDescription>
            </DialogHeader>
            <DialogFooter>
              <Button
                type="button"
                variant="quiet"
                size="sm"
                disabled={action !== null}
                onClick={() => setConfirmRemove(false)}
              >
                取消
              </Button>
              <Button
                type="button"
                variant="destructive"
                size="sm"
                disabled={action !== null}
                onClick={deleteTask}
              >
                {action === 'remove' ? '正在删除…' : '删除'}
              </Button>
            </DialogFooter>
          </DialogContent>
        </Dialog>
      )}
    </section>
  )
}
