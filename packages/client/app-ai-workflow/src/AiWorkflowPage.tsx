import { useCallback, useEffect, useEffectEvent, useRef, useState, type ReactElement } from 'react'
import {
  ArrowLeftIcon,
  PanelLeftCloseIcon,
  PanelLeftOpenIcon,
  SearchIcon,
  SettingsIcon,
} from 'lucide-react'
import type {
  Card,
  Project,
  ProjectInput,
  TaskInput,
  WorkflowWithStages,
} from '@workbench/protocol/entities'
import { cn } from '@workbench/client-ui-kit/cn'
import { FormError } from '@workbench/client-ui-kit/form-error'
import { Button } from '@workbench/client-ui-primitives/button'
import { ConfirmDialog } from '@workbench/client-ui-kit/confirm-dialog'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@workbench/client-ui-primitives/dialog'
import { getKernelStore } from '@workbench/client-kernel-store'
import {
  clearOpenTarget,
  subscribeOpenTarget,
  type PendingOpenTarget,
} from '@workbench/client-shell/openTarget'
import { useKernelViewState } from '@workbench/client-shell/useKernelView'
import { ApprovalBar } from './components/ApprovalBar'
import { AgentManager } from './components/AgentManager'
import { AppearanceSettings } from './components/AppearanceSettings'
import { CommandPalette } from './components/CommandPalette'
import { ConnectionDetail, ConnectionsSettings } from './components/ConnectionsSettings'
import { GeneralSettings } from './components/GeneralSettings'
import { HarnessDetail } from './components/HarnessDetail'
import { HarnessOverview } from './components/HarnessOverview'
import { KanbanBoard } from './components/KanbanBoard'
import { NotificationsSettings } from './components/NotificationsSettings'
import { PluginsManager } from './components/PluginsManager'
import { ProjectDialog } from './components/ProjectDialog'
import { DEFAULT_PROJECT_ID, ProjectSwitcher } from './components/ProjectSwitcher'
import { SchedulesManager } from './components/SchedulesManager'
import { ServerInfoPanel } from './components/ServerInfoPanel'
import { SettingsNav } from './components/SettingsNav'
import { SystemDependencyPanel } from './components/SystemDependencyPanel'
import { TaskDetailPage } from './components/TaskDetailPage'
import { TaskDialog } from './components/TaskDialog'
import { ThreadDetailPage } from './components/ThreadDetailPage'
import { UsagePanel } from './components/UsagePanel'
import { WorkflowCanvasPage } from './components/WorkflowCanvasPage'
import { WorkflowManager } from './components/WorkflowManager'
import { WorkflowSwitcher } from './components/WorkflowSwitcher'
import { useEntityOrder } from './model/entity-order'
import type { PaletteCommand } from './model/palette'
import {
  needsLeaveConfirm,
  normalizeContext,
  parseLocation,
  routeOfTrail,
  SETTINGS_DEFAULT_SECTION,
  SETTINGS_NAV,
  trailOfRoute,
  urlOf,
  type AppLocation,
  type SettingsSection,
  type SettingsTarget,
  type TrailEntry,
} from './model/route'
import { isEditableTarget, resolveGlobalShortcut } from './model/shortcuts'
import { readSidebarCollapsed, writeSidebarCollapsed } from './model/sidebar'
import { errorMessage } from './model/display'
import {
  EMPTY_PLUGINS,
  harnessPluginsOf,
  isConnectionItem,
  settingsNavEntriesOf,
} from './model/settings-nav'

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
    <header className="mb-6">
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
  const pluginsState = useKernelViewState('plugins.all')
  const settingsNavEntries = settingsNavEntriesOf(pluginsState.data ?? EMPTY_PLUGINS)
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
  const [paletteOpen, setPaletteOpen] = useState(false)
  const [sidebarCollapsed, setSidebarCollapsed] = useState<boolean>(readSidebarCollapsed)
  const [projectDialog, setProjectDialog] = useState<{ project?: Project } | null>(null)
  const [projectToRemove, setProjectToRemove] = useState<Project | null>(null)
  /** 待定位卡片；普通导航必须清空，免得下个页面带着旧高亮 */
  const [focusCardId, setFocusCardId] = useState<string | null>(null)
  /** 新建画布保存后、视图还没刷新回来的新实体：画布先用它渲染，避免落到空白 */
  const [createdWorkflow, setCreatedWorkflow] = useState<WorkflowWithStages | null>(null)
  /** 离开有未保存改动的画布前的确认动作 */
  const [pendingLeave, setPendingLeave] = useState<{ proceed: () => void } | null>(null)
  const dirtyRef = useRef(false)
  /** 新建工作流后 workflows.all 还没刷新回来：这一个 id 暂缓未知画布回看板 */
  const pendingWorkflowRef = useRef<{
    id: string
    baseline: WorkflowWithStages[] | undefined
  } | null>(null)
  const workflowsDataRef = useRef(workflowsState.data)
  useEffect(() => {
    workflowsDataRef.current = workflowsState.data
  }, [workflowsState.data])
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
  const canvasRoute = location.route.view === 'workflow-canvas' ? location.route : undefined
  const view: View =
    location.route.view === 'settings' || location.route.view === 'workflow-canvas'
      ? 'settings'
      : 'workspace'
  const section: SettingsSection =
    location.route.view === 'settings'
      ? location.route.section
      : location.route.view === 'workflow-canvas'
        ? 'workflows'
        : SETTINGS_DEFAULT_SECTION
  const sectionItem = location.route.view === 'settings' ? location.route.item : undefined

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

  const handleDirtyChange = useCallback((dirty: boolean): void => {
    dirtyRef.current = dirty
  }, [])

  const guardedGo = useCallback(
    (next: AppLocation, nextTrail: TaskRoute[], mode: 'push' | 'replace' = 'push'): void => {
      if (needsLeaveConfirm(locationRef.current.route, next.route, dirtyRef.current)) {
        setPendingLeave({
          proceed: () => {
            setPendingLeave(null)
            go(next, nextTrail, mode)
          },
        })
        return
      }
      go(next, nextTrail, mode)
    },
    [go],
  )

  useEffect(() => {
    const onPopState = (): void => {
      const next = parseLocation(window.location)
      const nextTrail = trailOfRoute(next.route)
      if (needsLeaveConfirm(locationRef.current.route, next.route, dirtyRef.current)) {
        // 浏览器已经把地址退到目标页：先恢复画布地址并询问，确认后再替换过去
        window.history.pushState(null, '', urlOf(locationRef.current))
        guardedGo(next, nextTrail, 'replace')
        return
      }
      locationRef.current = next
      trailRef.current = nextTrail
      setLocation(next)
      setTrail(nextTrail)
      setFocusCardId(null)
    }
    window.addEventListener('popstate', onPopState)
    return () => window.removeEventListener('popstate', onPopState)
  }, [guardedGo])

  useEffect(() => {
    const pending = pendingProjectRef.current
    let pendingProjectId: string | null = null
    if (pending !== null) {
      if (projectsState.data === pending.baseline) pendingProjectId = pending.id
      else pendingProjectRef.current = null
    }
    const pendingWorkflow = pendingWorkflowRef.current
    let pendingWorkflowId: string | null = null
    if (pendingWorkflow !== null) {
      if (workflowsState.data === pendingWorkflow.baseline) pendingWorkflowId = pendingWorkflow.id
      else pendingWorkflowRef.current = null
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
    const plugins = pluginsState.data
    // Harness 子页只接受已注册的执行器插件；未知子项回到看板
    if (
      section === 'harness' &&
      sectionItem !== undefined &&
      plugins !== undefined &&
      !harnessPluginsOf(plugins).some((plugin) => plugin.id === sectionItem)
    ) {
      go({ ...location, route: { view: 'board' } }, [], 'replace')
      return
    }
    // 连接子页只接受内置 GitHub 与连接类插件；未知子项回到看板
    if (
      section === 'connections' &&
      sectionItem !== undefined &&
      plugins !== undefined &&
      !isConnectionItem(plugins, sectionItem)
    ) {
      go({ ...location, route: { view: 'board' } }, [], 'replace')
      return
    }
    // 画布页只接受已有工作流；清单就绪后未知工作流回看板，地址由归一化同步
    const currentRoute = location.route
    if (
      currentRoute.view === 'workflow-canvas' &&
      currentRoute.workflowId !== null &&
      workflowsState.data !== undefined &&
      !workflowsState.data.some((workflow) => workflow.id === currentRoute.workflowId) &&
      currentRoute.workflowId !== pendingWorkflowId
    ) {
      go({ ...location, route: { view: 'board' } }, [], 'replace')
      return
    }
    const canonical = urlOf(location)
    if (window.location.pathname + window.location.search !== canonical) {
      window.history.replaceState(null, '', canonical)
    }
  }, [
    location,
    projectsState.data,
    workflowsState.data,
    pluginsState.data,
    section,
    sectionItem,
    go,
  ])

  const openTask = (taskId: string): void => {
    setFocusCardId(null)
    const entry: TaskRoute = { kind: 'task', taskId }
    const nextTrail = [...trail, entry]
    guardedGo({ ...location, route: { view: 'task', taskId } }, nextTrail)
  }

  const openThread = (threadId: string): void => {
    setFocusCardId(null)
    const entry: TaskRoute = { kind: 'thread', threadId }
    const nextTrail = [...trail, entry]
    guardedGo({ ...location, route: { view: 'thread', threadId } }, nextTrail)
  }

  /** 点通知条进任务详情，并带卡 id 定位待处理卡 */
  const openCard = (card: Card): void => {
    const next = trailForCard(card)
    // 无落点原地不动，不是出栈；留着防线程卡以后开落点时踢出详情
    /* v8 ignore next */
    if (next === null) return
    setFocusCardId(card.id)
    guardedGo({ ...location, route: routeOfTrail(next) }, next)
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
    guardedGo({ ...location, route: routeOfTrail(nextTrail) }, nextTrail)
  }

  const changeView = (next: View): void => {
    setFocusCardId(null)
    if (next === 'settings') {
      guardedGo({ ...location, route: { view: 'settings', section: SETTINGS_DEFAULT_SECTION } }, [])
    } else {
      guardedGo({ ...location, route: { view: 'board' } }, [])
    }
  }

  /** 换项目：详情栈不跨项目保留 */
  const selectProject = (id: string): void => {
    setFocusCardId(null)
    const project = id === DEFAULT_PROJECT_ID ? 'default' : id
    guardedGo({ ...location, route: { view: 'board' }, project }, [])
  }

  const selectWorkflow = (id: string): void => {
    guardedGo({ ...location, workflow: id }, trail)
  }

  const changeSection = (next: SettingsTarget): void => {
    guardedGo(
      { ...location, route: { view: 'settings', section: next.section, item: next.item } },
      [],
    )
  }

  const openWorkflowCanvas = (workflowId: string | null, templateId?: string): void => {
    const route =
      workflowId !== null
        ? ({ view: 'workflow-canvas', workflowId } as const)
        : templateId !== undefined
          ? ({ view: 'workflow-canvas', workflowId: null, template: templateId } as const)
          : ({ view: 'workflow-canvas', workflowId: null } as const)
    guardedGo({ ...location, route }, trail)
  }

  /** 取消画布：直接丢弃草稿回清单，不弹离开确认 */
  const cancelCanvas = (): void => {
    dirtyRef.current = false
    go({ ...locationRef.current, route: { view: 'settings', section: 'workflows' } }, [], 'push')
  }

  /** 新建保存成功：用返回值接住画布渲染并把地址替换成新工作流地址 */
  const handleCanvasCreated = (created: WorkflowWithStages): void => {
    dirtyRef.current = false
    pendingWorkflowRef.current = { id: created.id, baseline: workflowsDataRef.current }
    setCreatedWorkflow(created)
    go(
      { ...locationRef.current, route: { view: 'workflow-canvas', workflowId: created.id } },
      trailRef.current,
      'replace',
    )
  }

  useEffect(() => {
    if (route === undefined || dialogOpen || paletteOpen) return
    const onKeyDown = (e: KeyboardEvent): void => {
      // 浮层（如命令面板 / 确认弹窗）已消费的 Esc（preventDefault）不再触发出栈
      if (e.key !== 'Escape' || e.defaultPrevented) return
      setFocusCardId(null)
      const nextTrail = trailRef.current.slice(0, -1)
      go({ ...locationRef.current, route: routeOfTrail(nextTrail) }, nextTrail)
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [route, dialogOpen, paletteOpen, go])

  /** 全局快捷键：有弹窗（包括命令面板）时不叠加；输入控件和不重复按键交给输入本身 */
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent): void => {
      if (document.querySelector('[role="dialog"]') !== null) return
      const action = resolveGlobalShortcut(e)
      if (action === 'palette') {
        e.preventDefault()
        setPaletteOpen(true)
        return
      }
      if (action !== 'new-task' || workflows.length === 0 || isEditableTarget(e.target)) return
      e.preventDefault()
      setDialogOpen(true)
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [workflows.length])

  const toggleSidebar = (): void => {
    const next = !sidebarCollapsed
    setSidebarCollapsed(next)
    writeSidebarCollapsed(next)
  }

  const moveToStage = (id: string, stageId: string): void => {
    void (async () => {
      try {
        await getKernelStore().dispatch({ type: 'task.move', commandId: '', id, stageId })
        setError(null)
      } catch (e) {
        setError(errorMessage(e))
      }
    })()
  }

  const archiveTask = (id: string): void => {
    void (async () => {
      try {
        await getKernelStore().dispatch({ type: 'task.archive', commandId: '', id, archived: true })
        setError(null)
      } catch (e) {
        setError(errorMessage(e))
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
      setError(errorMessage(e))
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
      setError(errorMessage(e))
      throw e instanceof Error ? e : new Error(String(e))
    }
  }

  const removeProject = async (id: string): Promise<void> => {
    setProjectToRemove(null)
    try {
      await getKernelStore().dispatch({ type: 'project.remove', commandId: '', id })
      setError(null)
    } catch (e) {
      setError(errorMessage(e))
    }
  }

  const active = workflows.find((w) => w.id === activeId)
  /** 空看板提示用：当前工作区是真实工作区时，默认目录里同工作流的未归档任务数 */
  const defaultDirTaskCount =
    activeProject === undefined
      ? 0
      : unassigned.filter((task) => task.archivedAt === null && task.workflowId === activeId).length

  /** 命令面板的条目按当前数据现算：新建任务只在有工作流时出现，归档任务不进列表 */
  const newTaskCommands: PaletteCommand[] =
    workflows.length > 0
      ? [
          {
            id: 'action.new-task',
            group: '操作',
            label: '新建任务',
            description: '在当前工作区新建任务',
            shortcut: 'C',
            run: () => setDialogOpen(true),
          },
        ]
      : []
  const paletteCommands: PaletteCommand[] = [
    ...newTaskCommands,
    {
      id: 'nav.board',
      group: '导航',
      label: '打开看板',
      description: '回到当前工作流看板',
      run: () => changeView('workspace'),
    },
    ...SETTINGS_NAV.map((entry): PaletteCommand => ({
      id: `settings.${entry.id}`,
      group: '导航',
      label: `设置：${entry.label}`,
      description: '打开设置栏目',
      run: () => changeSection({ section: entry.id }),
    })),
    ...projects.map((project): PaletteCommand => ({
      id: `project.${project.id}`,
      group: '工作区',
      label: `切换到工作区：${project.name}`,
      description: project.id === activeProject?.id ? '当前工作区' : undefined,
      run: () => selectProject(project.id),
    })),
    {
      id: 'project.default',
      group: '工作区',
      label: '切换到工作区：默认目录',
      description: activeProject === undefined ? '当前工作区' : undefined,
      run: () => selectProject(DEFAULT_PROJECT_ID),
    },
    ...workflows.map((workflow): PaletteCommand => ({
      id: `workflow.${workflow.id}`,
      group: '工作流',
      label: `切换工作流：${workflow.name}`,
      description: workflow.id === activeId ? '当前工作流' : `${workflow.stages.length} 阶段`,
      run: () => selectWorkflow(workflow.id),
    })),
    ...tasks
      .filter((task) => task.archivedAt === null)
      .map((task): PaletteCommand => ({
        id: `task.open.${task.id}`,
        group: '任务',
        label: `打开任务：${task.title}`,
        description: '跳到任务详情',
        run: () => openTask(task.id),
      })),
  ]

  // 设置视图沿用全宽壳层：侧栏贴左，内容紧随侧栏左对齐并铺满可用宽度
  return (
    <div className="flex h-full min-h-0">
      <aside
        id="app-sidebar"
        className={cn(
          'flex shrink-0 flex-col border-r border-border bg-sidebar transition-[width] duration-200 motion-reduce:transition-none',
          sidebarCollapsed ? 'w-14' : 'w-64',
        )}
      >
        {sidebarCollapsed ? (
          <>
            <div className="flex flex-col items-center gap-1 border-b border-border p-1.5">
              <Button
                type="button"
                variant="ghost"
                size="icon-sm"
                aria-label="展开侧栏"
                aria-expanded={false}
                aria-controls="app-sidebar"
                onClick={toggleSidebar}
              >
                <PanelLeftOpenIcon className="size-4" />
              </Button>
              <Button
                type="button"
                variant="ghost"
                size="icon-sm"
                aria-label="搜索命令"
                onClick={() => setPaletteOpen(true)}
              >
                <SearchIcon className="size-4" />
              </Button>
            </div>
            <div className="mt-auto flex flex-col items-center border-t border-border p-1.5">
              {view === 'workspace' ? (
                <Button
                  type="button"
                  variant="ghost"
                  size="icon-sm"
                  aria-label="设置"
                  onClick={() => changeView('settings')}
                >
                  <SettingsIcon className="size-4" />
                </Button>
              ) : (
                <Button
                  type="button"
                  variant="ghost"
                  size="icon-sm"
                  aria-label="返回工作台"
                  onClick={() => changeView('workspace')}
                >
                  <ArrowLeftIcon className="size-4" />
                </Button>
              )}
            </div>
          </>
        ) : (
          <>
            <div className="flex items-center gap-1 border-b border-border p-1.5">
              <Button
                type="button"
                variant="quiet"
                size="sm"
                className="min-w-0 flex-1 justify-start gap-2 text-muted-foreground"
                aria-label="搜索命令"
                onClick={() => setPaletteOpen(true)}
              >
                <SearchIcon className="size-3.5" />
                <span className="truncate">搜索命令</span>
                <kbd
                  aria-hidden="true"
                  className="ml-auto rounded-sm border border-border bg-card px-1.5 py-0.5 text-xs text-muted-foreground"
                >
                  Ctrl K
                </kbd>
              </Button>
              <Button
                type="button"
                variant="ghost"
                size="icon-sm"
                aria-label="收起侧栏"
                aria-expanded={true}
                aria-controls="app-sidebar"
                onClick={toggleSidebar}
              >
                <PanelLeftCloseIcon className="size-4" />
              </Button>
            </div>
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
                <WorkflowSwitcher
                  workflows={workflows}
                  activeId={activeId}
                  onSelect={selectWorkflow}
                />
              </div>
            ) : (
              <div className="flex min-h-0 flex-1 flex-col">
                {/* 设置出口放顶部：左下图标不在首屏且无文字，等于没有出口 */}
                <div className="shrink-0 px-2.5 pt-2.5 pb-2">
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
                </div>
                <div className="h-px shrink-0 bg-border" />
                <div className="min-h-0 flex-1 overflow-auto px-2.5 py-2">
                  <SettingsNav
                    entries={settingsNavEntries}
                    value={{ section, item: sectionItem }}
                    onChange={changeSection}
                  />
                </div>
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
          </>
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
                    defaultDirTaskCount={defaultDirTaskCount}
                    onOpenDefaultDir={
                      activeProject === undefined
                        ? undefined
                        : () => selectProject(DEFAULT_PROJECT_ID)
                    }
                  />
                ) : (
                  <div className="grid flex-1 place-items-center rounded-xl border border-dashed border-border px-6 py-10 text-center">
                    <div className="flex max-w-md flex-col items-center gap-3">
                      <p className="text-sm font-medium text-foreground">还没有工作流</p>
                      <p className="text-xs text-faint-foreground">
                        工作流定义任务要经过哪些阶段。先新建一个工作流，才能新建任务并开始执行。
                      </p>
                      <Button
                        type="button"
                        variant="default"
                        size="sm"
                        onClick={() => changeSection({ section: 'workflows' })}
                      >
                        去新建工作流
                      </Button>
                    </div>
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

        {view === 'settings' && canvasRoute !== undefined && (
          <WorkflowCanvasPage
            workflowId={canvasRoute.workflowId}
            workflow={
              canvasRoute.workflowId === null
                ? null
                : (workflows.find((workflow) => workflow.id === canvasRoute.workflowId) ??
                  (createdWorkflow !== null && createdWorkflow.id === canvasRoute.workflowId
                    ? createdWorkflow
                    : null))
            }
            templateId={canvasRoute.template}
            onBack={() => changeSection({ section: 'workflows' })}
            onCancel={cancelCanvas}
            onCreated={handleCanvasCreated}
            onDirtyChange={handleDirtyChange}
          />
        )}

        {view === 'settings' && canvasRoute === undefined && (
          <div className="min-h-0 flex-1 overflow-auto">
            <div className="flex w-full flex-col px-6 py-6 sm:px-8 sm:py-8">
              {section === 'general' && sectionItem === undefined && (
                <>
                  <SectionHeader title="通用" />
                  <GeneralSettings />
                </>
              )}

              {section === 'general' && sectionItem === 'plugins' && (
                <>
                  <SectionHeader title="插件" />
                  <PluginsManager />
                </>
              )}

              {section === 'appearance' && (
                <>
                  <SectionHeader title="外观" />
                  <AppearanceSettings />
                </>
              )}

              {section === 'notifications' && (
                <>
                  <SectionHeader title="通知" />
                  <NotificationsSettings />
                </>
              )}

              {section === 'harness' && (
                <>
                  {sectionItem !== undefined && (
                    <div className="mb-4">
                      <Button
                        type="button"
                        variant="quiet"
                        size="sm"
                        onClick={() => changeSection({ section: 'harness' })}
                      >
                        <ArrowLeftIcon className="size-3.5" aria-hidden="true" />
                        返回 Harness
                      </Button>
                    </div>
                  )}
                  <SectionHeader title="Harness" />
                  {sectionItem === undefined ? (
                    <HarnessOverview
                      onOpenExecutor={(executorId) =>
                        changeSection({ section: 'harness', item: executorId })
                      }
                    />
                  ) : (
                    <HarnessDetail executorId={sectionItem} />
                  )}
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
                  <WorkflowManager
                    onOpenWorkflow={(id) => openWorkflowCanvas(id)}
                    onCreateWorkflow={(templateId) => openWorkflowCanvas(null, templateId)}
                  />
                </>
              )}

              {section === 'schedules' && (
                <>
                  <SectionHeader title="定时任务" />
                  <SchedulesManager />
                </>
              )}

              {section === 'usage' && (
                <>
                  <SectionHeader title="用量" />
                  <UsagePanel />
                </>
              )}

              {section === 'connections' && sectionItem === undefined && (
                <>
                  <SectionHeader title="连接" />
                  <ConnectionsSettings
                    onOpen={(pluginId) => changeSection({ section: 'connections', item: pluginId })}
                  />
                </>
              )}

              {section === 'connections' && sectionItem !== undefined && (
                <>
                  <div className="mb-4">
                    <Button
                      type="button"
                      variant="quiet"
                      size="sm"
                      onClick={() => changeSection({ section: 'connections' })}
                    >
                      <ArrowLeftIcon className="size-3.5" aria-hidden="true" />
                      返回连接
                    </Button>
                  </div>
                  <ConnectionDetail pluginId={sectionItem} />
                </>
              )}
              {section === 'dependencies' && (
                <>
                  <SectionHeader title="依赖" />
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
          </div>
        )}
      </main>

      {paletteOpen && (
        <CommandPalette commands={paletteCommands} onClose={() => setPaletteOpen(false)} />
      )}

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

      {pendingLeave !== null && (
        <Dialog
          open
          onOpenChange={() => {
            setPendingLeave(null)
          }}
        >
          <DialogContent className="sm:max-w-md">
            <DialogHeader>
              <DialogTitle>放弃未保存的改动？</DialogTitle>
              <DialogDescription>离开画布后，本次对工作流的修改不会保存。</DialogDescription>
            </DialogHeader>
            <DialogFooter>
              <Button type="button" variant="quiet" size="sm" onClick={() => setPendingLeave(null)}>
                继续编辑
              </Button>
              <Button
                type="button"
                variant="destructive"
                size="sm"
                onClick={() => pendingLeave.proceed()}
              >
                放弃改动
              </Button>
            </DialogFooter>
          </DialogContent>
        </Dialog>
      )}
    </div>
  )
}
