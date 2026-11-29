import { useState, type FormEvent, type ReactElement } from 'react'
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
import { FormError } from '@workbench/client-ui-kit/form-error'
import { badgeCls } from '@workbench/client-ui-kit/panel'
import { getKernelStore } from '@workbench/client-kernel-store'
import { useKernelViewState } from '@workbench/client-shell/useKernelView'
import { ApprovalCards } from './ApprovalCards'
import { DetailHeader } from './DetailHeader'
import { TaskActivity } from './TaskActivity'
import { TaskBrief } from './TaskBrief'
import { TaskCommentForm } from './TaskCommentForm'
import { TaskInfoPanel } from './TaskInfoPanel'
import { MandateSection } from './MandateSection'
import { ReviewPanel } from './ReviewPanel'
import { isTaskOver, phaseOfTask } from '../model/task-phase'
import { TASK_PHASE_LABEL, taskPhaseMeta } from '../model/stage-kinds'

const errMsg = (e: unknown): string => (e instanceof Error ? e.message : String(e))

/**
 * 「重新执行」按钮文案里的阶段名：阶段名缺失（脏投影）时退化「当前阶段」。
 *
 * 产品路径上该按钮只在阶段存在且 `entryMode === 'agent'` 时渲染，所以 `name` 缺失只能来自
 * 脏投影；抽成模块级导出函数后，两种输入都能直接单测（与 `WorkflowEditor` 的
 * `moveStageToIndex` 同口径），产品路径的判定一字不改。
 */
export function rerunStageLabel(stageName: string | null | undefined): string {
  return stageName ?? '当前阶段'
}

export interface TaskDetailPageProps {
  taskId: string
  /** 工作流清单：阶段名与工作流名从这里查，缺数据时退化为未知 */
  workflows: WorkflowWithStages[]
  onBack: () => void
  /** 打开任务所属线程的详情页（任务没有 threadId 时不提供入口） */
  onOpenThread: (threadId: string) => void
  /** 打开子任务详情（M8；没有子任务时不渲染区块） */
  onOpenTask?: (taskId: string) => void
  /** 任务被删除后调用：任务行已经不存在，留在详情页只会显示「任务不存在」 */
  onRemoved?: () => void
  /** 要定位并高亮的卡片（点顶部通知条 / 系统通知进来时给）；卡片处理完自然消失 */
  focusCardId?: string | null
}

/**
 * 任务详情页（看板上单击任务卡进入）：任务信息 + 上下文活动流（运行与反馈混排）。
 *
 * 读 `task.byId` / `runs.byTask` / `comments.byTask` 三个视图，事实到达后自动刷新；
 * 返回由上层路由栈处理。像 issue 一样：智能体的每轮运行是回复，底部的反馈框用来补上下文，
 * 勾选「同时让智能体接着做」时由内核判断是否立刻再排一轮（`task.comment`）。
 */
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
  /** M14：该任务的评审报告（按 rev 升序；没有评审时为空） */
  const reviewsState = useKernelViewState('reviews.byTask', { taskId })
  const task = state.data ?? null
  const runs = runsState.data ?? []
  const comments = commentsState.data ?? []
  const children: Task[] = childrenState.data ?? []
  const reviews = reviewsState.data ?? []
  /** 本任务的 open 卡：正文与选项就在页面里，顶部通知条只负责把人送过来 */
  const cardsState = useKernelViewState('cards.open')
  const openCards = cardsState.data ?? []
  const cards = openCards.filter((card) => card.taskId === taskId)
  /** 执行中（存在 queued/running/waiting run）：由内核给，UI 只读 */
  const executingState = useKernelViewState('tasks.executing')
  const executing = (executingState.data ?? []).includes(taskId)
  const threadId = task?.threadId ?? null
  /** 反馈输入（提交成功后清空；失败保留待重试） */
  const [draft, setDraft] = useState('')
  const [rerun, setRerun] = useState(true)
  const [posting, setPosting] = useState(false)
  const [postError, setPostError] = useState<string | null>(null)
  /** 顶部结束动作（重新执行 / 停止执行 / 完成任务 / 删除任务）的进行中与失败文案 */
  const [action, setAction] = useState<
    'rerun' | 'reask' | 'stop' | 'complete' | 'archive' | 'remove' | null
  >(null)
  const [actionError, setActionError] = useState<string | null>(null)
  /** 删除确认弹窗：删除连带执行记录（可能连带线程），先问一次 */
  const [confirmRemove, setConfirmRemove] = useState(false)

  const workflow = task === null ? undefined : workflows.find((w) => w.id === task.workflowId)
  const stage =
    task === null ? undefined : workflow?.stages.find((item) => item.id === task.currentStageId)
  const stageName = stage?.name
  /**
   * 本工作流的内置「已完成」（M53）：完成的唯一人工入口要落到它。
   * 内核保证内置阶段齐全，取不到只可能是脏库——那就干脆不显示这个动作，别给一个点了没反应的按钮。
   */
  const doneStage =
    task === null ? undefined : workflow?.stages.find((item) => item.builtin === 'done')
  const stageNameOf = (child: Task): string =>
    workflow?.stages.find((item) => item.id === child.currentStageId)?.name ?? '未知阶段'
  /** 子任务的阶段语义（M53：停在「已完成 / 已取消」列就算结束，不等归档） */
  const phaseOfChild = (child: Task): TaskPhase => phaseOfTask(child, workflows)
  const phase: TaskPhase = task === null ? 'todo' : phaseOfTask(task, workflows)
  const hint =
    task === null ? '读取任务中' : `${workflow?.name ?? '未知工作流'} · ${stageName ?? '未知阶段'}`
  /** 勾选「接着做」只在会跑单的阶段（交给智能体 / 执行脚本）有意义（是否真跑仍由内核判定） */
  const canRerun =
    task !== null &&
    !isTaskOver(phase) &&
    (stage?.entryMode === 'agent' || stage?.entryMode === 'script')
  /**
   * 重新执行当前阶段：失败收口后（关机 / CLI 崩了）能原地再排一轮，不用把卡片拖走再拖回。
   * 内核判任务在 agent 阶段、无活跃 run、智能体与运行时齐备；UI 另加一条：该任务已经跑过
   * 至少一轮（`runs.byTask` 非空）——没跑过的任务没有「这一轮」可重跑。
   */
  const canRerunStage = canRerun && !executing && runs.length > 0

  const rerunStage = (): void => {
    setAction('rerun')
    setActionError(null)
    void getKernelStore()
      .dispatch({ type: 'task.rerun', commandId: '', id: taskId })
      .catch((e: unknown) => setActionError(errMsg(e)))
      .finally(() => setAction(null))
  }

  /**
   * 让闸门补一次回执（R5）：跑完却没给结论时，在同一会话里只补 verdict / checks。
   * 只对智能体闸门显示；额度（每访问一次只补一次）由内核判，用尽会报可读错误。
   */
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

  /**
   * 改任务描述（M56）：只有停在「待办」的任务能改，标题任何阶段都不改。
   * 阶段由内核再判一次——界面只是不给你一个注定被拒的按钮。
   */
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

  /**
   * 停止执行：把本任务的活跃 run 逐条请求取消（`task.stop`），任务本身保持进行中。
   * 取消是异步收尾（宿主按取消时序落终态），按钮在 `tasks.executing` 更新前先自行置忙。
   */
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

  /**
   * 移到「已完成」（M53）：完成的人工入口，任务仍留在看板。
   * 走 `task.move`——完成由「进入终态阶段」表达，归档是另一条轴（见 `toggleArchive`）。
   *
   * 目标阶段由调用处传入：按钮只在 `doneStage !== undefined` 时渲染，构造时已收窄。
   */
  const finishTask = (stage: WorkflowStage): void => {
    setAction('complete')
    setActionError(null)
    void getKernelStore()
      .dispatch({ type: 'task.move', commandId: '', id: taskId, stageId: stage.id })
      .catch((e: unknown) => setActionError(errMsg(e)))
      .finally(() => setAction(null))
  }

  /**
   * 归档 / 取消归档：只改 archivedAt，可逆、零业务后果。
   * 执行中由内核拒绝（先 `task.stop`），按钮在这里先禁用并把原因写进 title。
   *
   * 目标任务由调用处传入：按钮只在 `task !== null` 时渲染，构造时已收窄。
   */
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

  /**
   * 删除任务：任务行与它的执行记录（运行、反馈、评审报告、落盘归档）一起消失。
   * 线程里没有别的任务时内核连线程一起删（宿主清该线程的落盘归档），所以删除成功后
   * 一律出栈——留在详情页只会看到「任务不存在」，它所属的线程页可能也不在了。
   */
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
          <div className="flex shrink-0 items-center gap-1.5">
            {threadId !== null && (
              <Button
                type="button"
                variant="secondary"
                size="sm"
                onClick={() => onOpenThread(threadId)}
              >
                打开线程
              </Button>
            )}
            {canRerunStage && (
              <Button
                type="button"
                variant="secondary"
                size="sm"
                disabled={action !== null}
                title={`重新执行「${rerunStageLabel(stageName)}」这一轮（失败后原地重排）`}
                onClick={rerunStage}
              >
                {action === 'rerun' ? '正在重排…' : '重新执行'}
              </Button>
            )}
            {canReask && (
              <Button
                type="button"
                variant="secondary"
                size="sm"
                disabled={action !== null}
                title="上一轮停在闸门且没给结论：在同一会话里只让它补一次 verdict / checks"
                onClick={reaskGate}
              >
                {action === 'reask' ? '正在补回执…' : '补一次回执'}
              </Button>
            )}
            {task !== null && executing && (
              <Button
                type="button"
                variant="secondary"
                size="sm"
                className="text-warning"
                disabled={action !== null}
                onClick={stopInteraction}
              >
                {action === 'stop' ? '正在停止…' : '停止执行'}
              </Button>
            )}
            {task !== null && !isTaskOver(phase) && doneStage !== undefined && (
              <Button
                type="button"
                variant="secondary"
                size="sm"
                disabled={executing || action !== null}
                title={executing ? '执行中：先停止执行' : '移到「已完成」：任务仍在看板上'}
                onClick={() => finishTask(doneStage)}
              >
                {action === 'complete' ? '正在移动…' : '移到已完成'}
              </Button>
            )}
            {task !== null && (
              <Button
                type="button"
                variant="secondary"
                size="sm"
                disabled={executing || action !== null}
                title={
                  executing
                    ? '执行中：先停止归档'
                    : task.archivedAt === null
                      ? '归档：从看板收起来（可撤销，不影响完成与否）'
                      : '取消归档：放回看板'
                }
                onClick={() => toggleArchive(task)}
              >
                {action === 'archive'
                  ? '正在处理…'
                  : task.archivedAt === null
                    ? '归档'
                    : '取消归档'}
              </Button>
            )}
            {task !== null && task.archivedAt !== null && (
              <span className="text-xs text-faint-foreground">已归档</span>
            )}
          </div>
        }
      />

      <div className="min-h-0 flex-1 overflow-auto px-6 py-5">
        {state.error !== null ? (
          <FormError message={state.error} className="rounded-xl" />
        ) : state.data === undefined ? (
          <p className="text-xs text-faint-foreground">正在读取任务…</p>
        ) : task === null ? (
          <p className="rounded-xl border border-dashed border-border px-3 py-2 text-sm text-faint-foreground">
            任务不存在
          </p>
        ) : (
          <div className="mx-auto flex w-full max-w-5xl flex-col gap-6">
            <FormError message={actionError} />
            <TaskInfoPanel task={task} stageName={stageName} phase={phase} />

            {/* 授权（A2）：凭什么执行、范围多大、哪版策略、撤没撤 */}
            <MandateSection taskId={task.id} scopeLabel={hint} />

            {/* 待审批：智能体在这一任务上等你回答（正文与选项都在这里，提交后即续接） */}
            {/* 卡片视图读失败时卡片会「凭空少一块」，run 却停在 waiting：把原因就地写出来 */}
            <FormError message={cardsState.error} />
            <ApprovalCards cards={cards} focusCardId={focusCardId} />

            {/* 任务说明（初始输入）：审批之后、上下文之前，先看要求再看过程；
                「待办」阶段额外给改描述的口子（其它阶段只读，标题一律不可改） */}
            <TaskBrief task={task} onSave={phase === 'todo' ? saveBrief : undefined} />

            {/* 子任务读失败同理：空列表和「读不到」是两件事 */}
            <FormError message={childrenState.error} />
            {children.length > 0 && (
              <section aria-label="子任务" className="flex flex-col gap-2">
                <h3 className="flex items-center gap-2 text-base font-medium text-foreground">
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
                        className="flex w-full items-center gap-2 rounded-xl border border-border bg-accent px-3 py-2 text-left text-sm text-foreground transition-colors hover:bg-accent disabled:cursor-default"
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

            {/* 评审结论（M14）：判定、证据与待改清单；正文在 artifacts，进仓库要人点一下 */}
            <FormError message={reviewsState.error} />
            <ReviewPanel reports={reviews} onExport={exportReview} />

            <section aria-label="上下文" className="flex flex-col gap-3">
              <h3 className="flex items-center gap-2 text-base font-medium text-foreground">
                上下文
                <span className={badgeCls}>运行 {runs.length}</span>
                <span className={badgeCls}>反馈 {comments.length}</span>
              </h3>
              {runsState.error !== null && (
                <FormError message={runsState.error} className="rounded-xl" />
              )}
              {commentsState.error !== null && (
                <FormError message={commentsState.error} className="rounded-xl" />
              )}
              <TaskActivity runs={runs} comments={comments} stages={workflow?.stages ?? []} />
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

            {/* 页面级终态动作统一在内容区底部（与线程详情同位置）：左说明、右按钮 */}
            <div
              role="group"
              aria-label="页面动作"
              className="flex items-center justify-between gap-3 border-t border-border pt-3"
            >
              <p className="text-xs text-faint-foreground">删除会清掉运行记录、反馈与落盘归档。</p>
              <div className="flex shrink-0 items-center gap-2">
                <Button
                  type="button"
                  variant="destructive"
                  size="sm"
                  disabled={action !== null}
                  onClick={() => setConfirmRemove(true)}
                >
                  删除任务
                </Button>
              </div>
            </div>
          </div>
        )}
      </div>

      {/* 删除是终态动作：连带执行记录，可能连带线程，先问一次再动手 */}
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
