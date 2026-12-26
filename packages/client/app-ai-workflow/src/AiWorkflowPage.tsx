import { useCallback, useEffect, useEffectEvent, useRef, useState, type ReactElement } from 'react'
import { ArrowLeftIcon, SettingsIcon } from 'lucide-react'
import type { Card, Project, ProjectInput, TaskInput } from '@workbench/protocol/entities'
import { FormError } from '@workbench/client-ui-kit/form-error'
import { Button } from '@workbench/client-ui-primitives/button'
import { ConfirmDialog } from '@workbench/client-ui-kit/confirm-dialog'
import { getKernelStore } from '@workbench/client-kernel-store'
import {
  clearOpenTarget,
  subscribeOpenTarget,
  type PendingOpenTarget,
} from '@workbench/client-shell/openTarget'
import { useKernelViewState } from '@workbench/client-shell/useKernelView'
import { ApprovalBar } from './components/ApprovalBar'
import { AgentManager } from './components/AgentManager'
import { KanbanBoard } from './components/KanbanBoard'
import { PluginsManager } from './components/PluginsManager'
import { ProjectDialog } from './components/ProjectDialog'
import { DEFAULT_PROJECT_ID, ProjectSwitcher } from './components/ProjectSwitcher'
import { RulesManager } from './components/RulesManager'
import { RuntimeManager } from './components/RuntimeManager'
import { ServerInfoPanel } from './components/ServerInfoPanel'
import { SettingsNav } from './components/SettingsNav'
import { SystemDependencyPanel } from './components/SystemDependencyPanel'
import { TaskDetailPage } from './components/TaskDetailPage'
import { TaskDialog } from './components/TaskDialog'
import { ThreadDetailPage } from './components/ThreadDetailPage'
import { UsagePanel } from './components/UsagePanel'
import { WorkflowManager } from './components/WorkflowManager'
import { WorkflowSwitcher } from './components/WorkflowSwitcher'
import { useEntityOrder } from './model/entity-order'
import {
  normalizeContext,
  parseLocation,
  routeOfTrail,
  trailOfRoute,
  urlOf,
  type AppLocation,
  type SettingsSection,
  type TrailEntry,
} from './model/route'

const errMsg = (e: unknown): string => (e instanceof Error ? e.message : String(e))

type View = 'workspace' | 'settings'

/** 栈式路由：详情是页面不是弹窗，栈空即看板 */
export type TaskRoute = TrailEntry

export type CardLanding = { kind: 'task'; taskId: string } | { kind: 'none' }

export function cardLanding(card: Card): CardLanding {
  return card.taskId !== null ? { kind: 'task', taskId: card.taskId } : { kind: 'none' }
}

/** 无落点返回 null 而非空栈：空栈表示回看板，不能踢出详情 */
export function trailForCard(card: Card): TaskRoute[] | null {
  const landing = cardLanding(card)
  return landing.kind === 'task' ? [{ kind: 'task', taskId: landing.taskId }] : null
}

function SectionHeader({ title }: { title: string }): ReactElement {
  return (
    <header className="mb-4">
      <h2 className="text-lg font-semibold text-foreground">{title}</h2>
    </header>
  )
}

export function AiWorkflowPage(): ReactElement {
  const workflowsState = useKernelViewState('workflows.all')
  const { items: workflows } = useEntityOrder('workflow', workflowsState.data ?? [])
  /** 用 useKernelViewState：读失败直接给 undefined 会被误当成空数据 */
  const projectsState = useKernelViewState('projects.all')
  const projects = projectsState.data ?? []
  const executingProjectsState = useKernelViewState('projects.executing')
  const executingProjects = executingProjectsState.data
  const executingProjectIds = new Set(executingProjects?.projectIds ?? [])
  const unassignedState = useKernelViewState('tasks.unassigned')
  const unassigned = unassignedState.data ?? []
  const [location, setLocation] = useState<AppLocation>(() => parseLocation(window.location))
  const locationRef = useRef(location)
  const [trail, setTrail] = useState<TaskRoute[]>(() => trailOfRoute(location.route))
  const trailRef = useRef(trail)
  /** 新建项目后 projects.all 还没刷新回来：这一个 id 暂缓归一化，避免刚写入的地址被旧清单剥掉。 */
  const pendingProjectRef = useRef<{ id: string; baseline: Project[] | undefined } | null>(null)
  const defaultSelected = location.project === 'default'
  const activeProject = defaultSelected
    ? undefined
    : (projects.find((project) => project.id === location.project) ?? projects[0])
  const activeId =
    location.workflow !== undefined && workflows.some((w) => w.id === location.workflow)
      ? location.workflow
      : workflows[0]?.id
  const [error, setError] = useState<string | null>(null)
  const [dialogOpen, setDialogOpen] = useState(false)
  const [projectDialog, setProjectDialog] = useState<{ project?: Project } | null>(null)
  const [projectToRemove, setProjectToRemove] = useState<Project | null>(null)
  /** 待定位卡片；普通导航必须清空，免得下个页面带着旧高亮 */
  const [focusCardId, setFocusCardId] = useState<string | null>(null)
  /** 同一落点只消费一次，防重放或 StrictMode 重复跳转 */
  const handledTargetSeq = useRef(0)

  /** 默认目录任务改读 tasks.unassigned，不订阅项目视图 */
  const tasksState = useKernelViewState(
    'tasks.byProject',
    activeProject ? { projectId: activeProject.id } : null,
  )
  const tasks = activeProject === undefined ? unassigned : (tasksState.data ?? [])
  const cardsState = useKernelViewState('cards.open')
  const openCards = cardsState.data ?? []
  /** 写命令错误优先；每个读视图失败都要露出，不能漏掉一路 */
  const readError =
    [
      workflowsState.error,
      tasksState.error,
      cardsState.error,
      projectsState.error,
      executingProjectsState.error,
      unassignedState.error,
    ].find((message) => message !== null) ?? null
  const shownError = error ?? readError

  const route =
    location.route.view === 'task' || location.route.view === 'thread' ? location.route : undefined
  const view: View = location.route.view === 'settings' ? 'settings' : 'workspace'
  const section: SettingsSection =
    location.route.view === 'settings' ? location.route.section : 'runtimes'

  const go = useCallback(
    (next: AppLocation, nextTrail: TaskRoute[], mode: 'push' | 'replace' = 'push'): void => {
      locationRef.current = next
      trailRef.current = nextTrail
      const url = urlOf(next)
      if (mode === 'push') window.history.pushState(null, '', url)
      else window.history.replaceState(null, '', url)
      setLocation(next)
      setTrail(nextTrail)
    },
    [],
  )

  useEffect(() => {
    const onPopState = (): void => {
      const next = parseLocation(window.location)
      const nextTrail = trailOfRoute(next.route)
      locationRef.current = next
      trailRef.current = nextTrail
      setLocation(next)
      setTrail(nextTrail)
      setFocusCardId(null)
    }
    window.addEventListener('popstate', onPopState)
    return () => window.removeEventListener('popstate', onPopState)
  }, [])

  useEffect(() => {
    const pending = pendingProjectRef.current
    let pendingProjectId: string | null = null
    if (pending !== null) {
      if (projectsState.data === pending.baseline) pendingProjectId = pending.id
      else pendingProjectRef.current = null
    }
    const normalized = normalizeContext(
      location,
      projectsState.data,
      workflowsState.data,
      pendingProjectId,
    )
    if (normalized !== location) {
      go(normalized, trailRef.current, 'replace')
      return
    }
    const canonical = urlOf(location)
    if (window.location.pathname + window.location.search !== canonical) {
      window.history.replaceState(null, '', canonical)
    }
  }, [location, projectsState.data, workflowsState.data, go])

  const openTask = (taskId: string): void => {
    setFocusCardId(null)
    const entry: TaskRoute = { kind: 'task', taskId }
    const nextTrail = [...trail, entry]
    go({ ...location, route: { view: 'task', taskId } }, nextTrail)
  }

  const openThread = (threadId: string): void => {
    setFocusCardId(null)
    const entry: TaskRoute = { kind: 'thread', threadId }
    const nextTrail = [...trail, entry]
    go({ ...location, route: { view: 'thread', threadId } }, nextTrail)
  }

  /** 点通知条进任务详情，并带卡 id 定位待处理卡 */
  const openCard = (card: Card): void => {
    const next = trailForCard(card)
    // 无落点原地不动，不是出栈；留着防线程卡以后开落点时踢出详情
    /* v8 ignore next */
    if (next === null) return
    setFocusCardId(card.id)
    go({ ...location, route: routeOfTrail(next) }, next)
  }

  /** 用 useEffectEvent 避免同步 setState 级联渲染，同时始终使用最新渲染闭包 */
  const consumeOpenTarget = useEffectEvent((target: PendingOpenTarget | null): void => {
    if (target === null || handledTargetSeq.current === target.seq) return
    handledTargetSeq.current = target.seq
    const targetSeq = target.seq
    const { taskId, cardId } = target
    setFocusCardId(cardId ?? null)

    if (taskId !== undefined) {
      go({ ...location, route: { view: 'task', taskId } }, [{ kind: 'task', taskId }])
      void (async () => {
        try {
          const row = await getKernelStore().query('task.byId', { taskId })
          if (handledTargetSeq.current !== targetSeq) return
          const projectId = row?.projectId ?? DEFAULT_PROJECT_ID
          const project = projectId === DEFAULT_PROJECT_ID ? 'default' : projectId
          go({ ...locationRef.current, project }, trailRef.current, 'replace')
        } catch {
          // 查询失败保持当前项目，不打断已打开的详情
        }
      })()
    } else if (location.route.view === 'settings') {
      go({ ...location, route: { view: 'board' } }, [])
    }

    clearOpenTarget()
  })

  // subscribeOpenTarget 会重放未消费落点，挂载前点通知也不漏
  useEffect(() => subscribeOpenTarget(consumeOpenTarget), [])

  const back = (): void => {
    setFocusCardId(null)
    const nextTrail = trail.slice(0, -1)
    go({ ...location, route: routeOfTrail(nextTrail) }, nextTrail)
  }

  const changeView = (next: View): void => {
    setFocusCardId(null)
    if (next === 'settings') {
      go({ ...location, route: { view: 'settings', section: 'runtimes' } }, [])
    } else {
      go({ ...location, route: { view: 'board' } }, [])
    }
  }

  /** 换项目：详情栈不跨项目保留 */
  const selectProject = (id: string): void => {
    setFocusCardId(null)
    const project = id === DEFAULT_PROJECT_ID ? 'default' : id
    go({ ...location, route: { view: 'board' }, project }, [])
  }

  const selectWorkflow = (id: string): void => {
    go({ ...location, workflow: id }, trail)
  }

  const changeSection = (next: SettingsSection): void => {
    go({ ...location, route: { view: 'settings', section: next } }, [])
  }

  useEffect(() => {
    if (route === undefined || dialogOpen) return
    const onKeyDown = (e: KeyboardEvent): void => {
      if (e.key !== 'Escape') return
      setFocusCardId(null)
      const nextTrail = trailRef.current.slice(0, -1)
      go({ ...locationRef.current, route: routeOfTrail(nextTrail) }, nextTrail)
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [route, dialogOpen, go])

  const moveToStage = (id: string, stageId: string): void => {
    void (async () => {
      try {
        await getKernelStore().dispatch({ type: 'task.move', commandId: '', id, stageId })
        setError(null)
      } catch (e) {
        setError(errMsg(e))
      }
    })()
  }

  const archiveTask = (id: string): void => {
    void (async () => {
      try {
        await getKernelStore().dispatch({ type: 'task.archive', commandId: '', id, archived: true })
        setError(null)
      } catch (e) {
        setError(errMsg(e))
      }
    })()
  }

  /** 失败既挂页面错误条又抛回弹窗，弹窗内才能就地显示原因 */
  const createTask = async (input: TaskInput): Promise<void> => {
    try {
      await getKernelStore().dispatch({ type: 'task.create', commandId: '', input })
      go(
        { ...locationRef.current, route: { view: 'board' }, workflow: input.workflowId },
        trailRef.current,
        'replace',
      )
      setError(null)
      setDialogOpen(false)
    } catch (e) {
      setError(errMsg(e))
      throw e instanceof Error ? e : new Error(String(e))
    }
  }

  const saveProject = async (input: ProjectInput, id?: string): Promise<void> => {
    try {
      if (id === undefined) {
        const baseline = projectsState.data
        const result = await getKernelStore().dispatch({
          type: 'project.create',
          commandId: '',
          input,
        })
        if (result.value !== null) {
          pendingProjectRef.current = { id: result.value.id, baseline }
          go(
            { ...locationRef.current, route: { view: 'board' }, project: result.value.id },
            trailRef.current,
            'replace',
          )
        }
      } else {
        await getKernelStore().dispatch({ type: 'project.update', commandId: '', id, patch: input })
      }
      setError(null)
      setProjectDialog(null)
    } catch (e) {
      setError(errMsg(e))
      throw e instanceof Error ? e : new Error(String(e))
    }
  }

  const removeProject = async (id: string): Promise<void> => {
    setProjectToRemove(null)
    try {
      await getKernelStore().dispatch({ type: 'project.remove', commandId: '', id })
      setError(null)
    } catch (e) {
      setError(errMsg(e))
    }
  }

  const active = workflows.find((w) => w.id === activeId)

  return (
    <div className="flex h-full min-h-0">
      <aside className="flex w-64 shrink-0 flex-col border-r border-border bg-sidebar">
        {view === 'workspace' ? (
          <div className="flex min-h-0 flex-1 flex-col gap-3 overflow-hidden p-3">
            {/* 工作区在最顶层：任务落在工作区文件夹里 */}
            <ProjectSwitcher
              projects={projects}
              activeId={activeProject?.id ?? DEFAULT_PROJECT_ID}
              executingProjectIds={executingProjectIds}
              defaultExecuting={executingProjects?.unassigned ?? false}
              onSelect={selectProject}
              onCreate={() => setProjectDialog({})}
              onEdit={(project) => setProjectDialog({ project })}
              onRemove={setProjectToRemove}
            />
            <div className="h-px shrink-0 bg-border" />
            {/* 工作流在工作区下面：先定「在哪个文件夹干活」，再定「按哪套流程」 */}
            <WorkflowSwitcher workflows={workflows} activeId={activeId} onSelect={selectWorkflow} />
          </div>
        ) : (
          <div className="flex min-h-0 flex-1 flex-col gap-2 overflow-auto p-3">
            {/* 设置出口放顶部：左下图标不在首屏且无文字，等于没有出口 */}
            <Button
              type="button"
              variant="ghost"
              size="sm"
              className="w-full justify-start text-muted-foreground"
              aria-label="返回工作台"
              onClick={() => changeView('workspace')}
            >
              <ArrowLeftIcon className="size-3.5" />
              返回工作台
            </Button>
            <div className="h-px shrink-0 bg-border" />
            <SettingsNav value={section} onChange={changeSection} />
          </div>
        )}

        {view === 'workspace' && (
          <div className="border-t border-border p-2">
            <Button
              type="button"
              variant="ghost"
              size="sm"
              className="w-full justify-start text-muted-foreground"
              aria-label="设置"
              onClick={() => changeView('settings')}
            >
              <SettingsIcon className="size-3.5" />
              设置
            </Button>
          </div>
        )}
      </aside>

      <main className="flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden">
        <ApprovalBar cards={openCards} onOpen={openCard} />

        {/* 页面级错误条：写命令失败可关掉；读视图错误说明数据没取到，不给关 */}
        <FormError
          message={shownError}
          className="mx-4 mt-3"
          onDismiss={error === null ? undefined : () => setError(null)}
        />

        {view === 'workspace' &&
          (route === undefined ? (
            <div className="flex min-h-0 flex-1 p-6">
              <section className="flex min-h-0 min-w-0 flex-1 flex-col gap-3">
                {active ? (
                  <KanbanBoard
                    workflow={active}
                    tasks={tasks}
                    onMoveToStage={moveToStage}
                    onArchiveTask={archiveTask}
                    onNewTask={() => setDialogOpen(true)}
                    onOpenTask={(task) => openTask(task.id)}
                    pendingCount={openCards.length}
                    onOpenPending={() => {
                      openCards.slice(0, 1).forEach((card) => openCard(card))
                    }}
                  />
                ) : (
                  <div className="grid flex-1 place-items-center rounded-xl border border-dashed border-border px-6 py-10 text-center text-sm text-faint-foreground">
                    尚无工作流，到「设置 → 工作流」新建。
                  </div>
                )}
              </section>
            </div>
          ) : route.view === 'task' ? (
            <TaskDetailPage
              taskId={route.taskId}
              workflows={workflows}
              onBack={back}
              onOpenThread={openThread}
              onOpenTask={openTask}
              // 任务删了就不是「返回」：整段出栈回看板（线程可能随最后一个任务一起删了）
              onRemoved={() => {
                setFocusCardId(null)
                go({ ...locationRef.current, route: { view: 'board' } }, [])
              }}
              focusCardId={focusCardId}
            />
          ) : (
            <ThreadDetailPage
              threadId={route.threadId}
              onBack={back}
              onOpenTask={openTask}
              // 线程删了就不是「返回」，是这一页没了：整段出栈回到看板
              onRemoved={() => {
                setFocusCardId(null)
                go({ ...locationRef.current, route: { view: 'board' } }, [])
              }}
            />
          ))}

        {view === 'settings' && (
          <div className="flex min-h-0 flex-1 flex-col overflow-auto p-6">
            {section === 'runtimes' && (
              <>
                <SectionHeader title="运行时" />
                <RuntimeManager />
              </>
            )}

            {section === 'agents' && (
              <>
                <SectionHeader title="智能体" />
                <AgentManager />
              </>
            )}

            {section === 'workflows' && (
              <>
                <SectionHeader title="工作流" />
                <WorkflowManager />
              </>
            )}

            {section === 'rules' && (
              <>
                <SectionHeader title="规则" />
                <RulesManager />
              </>
            )}

            {section === 'usage' && (
              <>
                <SectionHeader title="用量" />
                <UsagePanel />
              </>
            )}

            {section === 'plugins' && (
              <>
                <SectionHeader title="插件" />
                <PluginsManager />
              </>
            )}
            {section === 'dependencies' && (
              <>
                <SectionHeader title="系统依赖" />
                <SystemDependencyPanel />
              </>
            )}
            {section === 'service' && (
              <>
                <SectionHeader title="服务" />
                <ServerInfoPanel />
              </>
            )}
          </div>
        )}
      </main>

      {dialogOpen && workflows.length > 0 && (
        <TaskDialog
          workflows={workflows}
          defaultWorkflowId={activeId ?? ''}
          project={activeProject}
          onSave={createTask}
          onCancel={() => setDialogOpen(false)}
        />
      )}

      {projectDialog !== null && (
        <ProjectDialog
          project={projectDialog.project}
          onSave={saveProject}
          onCancel={() => setProjectDialog(null)}
        />
      )}

      {projectToRemove !== null && (
        <ConfirmDialog
          title="删除工作区"
          description={`工作区「${projectToRemove.name}」删除后任务与会话归到默认目录，不可撤销。执行中的任务须先停止。`}
          onCancel={() => setProjectToRemove(null)}
          onConfirm={() => {
            void removeProject(projectToRemove.id)
          }}
        />
      )}
    </div>
  )
}
