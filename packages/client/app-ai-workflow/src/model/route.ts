import { SOP_TEMPLATES } from './sop-templates'

/** 设置导航目录项：独立栏目或分组（分组有总览页，可带子项）。 */
export interface SettingsNavItem {
  id: string
  label: string
}

export interface SettingsNavLeaf {
  kind: 'leaf'
  id: string
  label: string
}

export interface SettingsNavGroup {
  kind: 'group'
  id: string
  label: string
  /** 静态子项；省略表示子项由运行时数据决定（解析接受任意非空子项 id）。 */
  items?: readonly SettingsNavItem[]
}

export type SettingsNavEntry = SettingsNavLeaf | SettingsNavGroup

/** 「通用 → 插件」子项目录项：仅存在通用类非 app 插件时由 settings-nav 加入侧栏。 */
export const GENERAL_PLUGINS_NAV_ITEM: SettingsNavItem = { id: 'plugins', label: '插件' }

/**
 * 设置一级导航唯一目录：侧栏、命令面板与路由解析共用，顺序即显示顺序。
 * 「通用 → 插件」按数据存在性展示；「连接」子项由插件分类与内置条目动态决定；Harness 子项由执行器插件数据决定。
 */
export const SETTINGS_NAV = [
  { kind: 'group', id: 'general', label: '通用' },
  { kind: 'leaf', id: 'appearance', label: '外观' },
  { kind: 'leaf', id: 'notifications', label: '通知' },
  { kind: 'leaf', id: 'agents', label: '智能体' },
  { kind: 'leaf', id: 'workflows', label: '工作流' },
  { kind: 'leaf', id: 'schedules', label: '定时任务' },
  { kind: 'leaf', id: 'usage', label: '用量' },
  { kind: 'group', id: 'connections', label: '连接' },
  { kind: 'group', id: 'harness', label: 'Harness' },
  { kind: 'leaf', id: 'dependencies', label: '依赖' },
  { kind: 'leaf', id: 'service', label: '服务' },
] as const satisfies readonly SettingsNavEntry[]

export type SettingsSection = (typeof SETTINGS_NAV)[number]['id']

/** 已取消的旧设置路径到新落点的客户端重定向；查询上下文原样保留。 */
const SETTINGS_REDIRECTS: Readonly<Record<string, SettingsSection>> = {
  runtimes: 'harness',
  plugins: 'connections',
}

/** 设置页默认落点与 `/settings` 归一路径。 */
export const SETTINGS_DEFAULT_SECTION: SettingsSection = 'agents'

/** 路由层通用分组的可解析子项：是否展示由 settings-nav 按数据决定，深链地址固定可解析。 */
const ROUTE_NAV: readonly (SettingsNavEntry & { id: SettingsSection })[] = SETTINGS_NAV.map(
  (entry) =>
    entry.id === 'general'
      ? {
          kind: 'group',
          id: entry.id,
          label: entry.label,
          items: [GENERAL_PLUGINS_NAV_ITEM],
        }
      : entry,
)

/** 设置目的地：一级栏目（独立栏目或分组）与可选分组子项。 */
export interface SettingsTarget {
  section: SettingsSection
  item?: string
}

export type PageRoute =
  | { view: 'board' }
  | { view: 'task'; taskId: string }
  | { view: 'thread'; threadId: string }
  | { view: 'workflow-canvas'; workflowId: string | null; template?: string }
  | ({ view: 'settings' } & SettingsTarget)

export type TrailEntry = { kind: 'task'; taskId: string } | { kind: 'thread'; threadId: string }

export interface AppLocation {
  route: PageRoute
  /** URL 原值：'default' 是默认目录；省略表示跟随数据默认项。 */
  project?: string
  workflow?: string
}

function decodeSegment(value: string): string | null {
  try {
    return decodeURIComponent(value)
  } catch {
    return null
  }
}

/**
 * 把 `/settings/` 之后的路径段解析成设置目的地；目录决定合法栏目、子项与层级。
 * 独立栏目只接受一级路径；分组接受一级总览与 `分组/子项`，声明了静态子项的按清单校验。
 */
export function resolveSettingsTarget(
  segments: readonly string[],
  entries: readonly (SettingsNavEntry & { id: SettingsSection })[],
): SettingsTarget | null {
  const [rawSection, rawItem, ...extra] = segments
  if (rawSection === undefined) return null
  const section = decodeSegment(rawSection)
  if (section === null) return null
  const entry = entries.find((candidate) => candidate.id === section)
  if (entry === undefined) return null
  if (rawItem === undefined) return { section: entry.id }
  if (entry.kind !== 'group' || extra.length > 0) return null
  const item = decodeSegment(rawItem)
  if (item === null || item === '') return null
  if (entry.items !== undefined && !entry.items.some((candidate) => candidate.id === item)) {
    return null
  }
  return { section: entry.id, item }
}

export function parseLocation(location: { pathname: string; search: string }): AppLocation {
  const segments = location.pathname.split('/').filter((part) => part !== '')
  const params = new URLSearchParams(location.search)
  const project = params.get('project')
  const workflow = params.get('workflow')
  const context: Pick<AppLocation, 'project' | 'workflow'> = {
    ...(project ? { project } : {}),
    ...(workflow ? { workflow } : {}),
  }
  if (segments.length === 0) return { route: { view: 'board' }, ...context }
  const [head, ...rest] = segments
  if (head === 'settings') {
    if (rest.length === 0) {
      return { route: { view: 'settings', section: SETTINGS_DEFAULT_SECTION }, ...context }
    }
    if (rest[0] === 'workflows' && rest.length >= 2) {
      const [rawWorkflowId, ...extra] = rest.slice(1)
      if (extra.length > 0) return { route: { view: 'board' }, ...context }
      const workflowId = decodeSegment(rawWorkflowId)
      if (workflowId === null || workflowId === '') return { route: { view: 'board' }, ...context }
      if (workflowId === 'new') {
        const rawTemplate = params.get('template')
        const template = SOP_TEMPLATES.some((item) => item.id === rawTemplate)
          ? (rawTemplate as string)
          : undefined
        return {
          route: {
            view: 'workflow-canvas',
            workflowId: null,
            ...(template === undefined ? {} : { template }),
          },
          ...context,
        }
      }
      return { route: { view: 'workflow-canvas', workflowId }, ...context }
    }
    const redirect = rest.length === 1 ? SETTINGS_REDIRECTS[rest[0]] : undefined
    if (redirect !== undefined) {
      return { route: { view: 'settings', section: redirect }, ...context }
    }
    const target = resolveSettingsTarget(rest, ROUTE_NAV)
    if (target !== null) return { route: { view: 'settings', ...target }, ...context }
    return { route: { view: 'board' }, ...context }
  }
  if (rest.length !== 1) return { route: { view: 'board' }, ...context }
  const value = decodeSegment(rest[0])
  if (value === null) return { route: { view: 'board' }, ...context }
  if (head === 'tasks') return { route: { view: 'task', taskId: value }, ...context }
  if (head === 'threads') return { route: { view: 'thread', threadId: value }, ...context }
  return { route: { view: 'board' }, ...context }
}

export function urlOf(location: AppLocation): string {
  const { route } = location
  let path: string
  if (route.view === 'board') path = '/'
  else if (route.view === 'task') path = `/tasks/${encodeURIComponent(route.taskId)}`
  else if (route.view === 'thread') path = `/threads/${encodeURIComponent(route.threadId)}`
  else if (route.view === 'workflow-canvas') {
    path =
      route.workflowId === null
        ? '/settings/workflows/new'
        : `/settings/workflows/${encodeURIComponent(route.workflowId)}`
  } else if (route.item !== undefined) {
    path = `/settings/${encodeURIComponent(route.section)}/${encodeURIComponent(route.item)}`
  } else path = `/settings/${route.section}`
  const params = new URLSearchParams()
  if (location.project !== undefined) params.set('project', location.project)
  if (location.workflow !== undefined) params.set('workflow', location.workflow)
  if (
    route.view === 'workflow-canvas' &&
    route.workflowId === null &&
    route.template !== undefined
  ) {
    params.set('template', route.template)
  }
  const query = params.toString()
  return query === '' ? path : `${path}?${query}`
}

/** 只在数据已就绪时校验显式上下文；失效项丢掉，省略仍表示跟随数据默认项。 */
export function normalizeContext(
  location: AppLocation,
  projects: readonly { id: string }[] | undefined,
  workflows: readonly { id: string }[] | undefined,
  pendingProjectId: string | null = null,
): AppLocation {
  const { project, workflow } = location
  const projectValid =
    project === undefined ||
    project === 'default' ||
    projects === undefined ||
    project === pendingProjectId ||
    projects.some((item) => item.id === project)
  const workflowValid =
    workflow === undefined ||
    workflows === undefined ||
    workflows.some((item) => item.id === workflow)
  if (projectValid && workflowValid) return location
  return {
    route: location.route,
    ...(project !== undefined && projectValid ? { project } : {}),
    ...(workflow !== undefined && workflowValid ? { workflow } : {}),
  }
}

/** 从画布页离开到另一个页面或另一份工作流草稿：有未保存改动时先确认 */
export function leavesCanvasRoute(current: PageRoute, next: PageRoute): boolean {
  if (current.view !== 'workflow-canvas') return false
  if (next.view !== 'workflow-canvas') return true
  if (next.workflowId !== current.workflowId) return true
  return next.workflowId === null && next.template !== current.template
}

export function needsLeaveConfirm(current: PageRoute, next: PageRoute, dirty: boolean): boolean {
  return dirty && leavesCanvasRoute(current, next)
}

export function trailOfRoute(route: PageRoute): TrailEntry[] {
  if (route.view === 'task') return [{ kind: 'task', taskId: route.taskId }]
  if (route.view === 'thread') return [{ kind: 'thread', threadId: route.threadId }]
  return []
}

export function routeOfTrail(trail: TrailEntry[]): PageRoute {
  const top = trail[trail.length - 1]
  if (top === undefined) return { view: 'board' }
  return top.kind === 'task'
    ? { view: 'task', taskId: top.taskId }
    : { view: 'thread', threadId: top.threadId }
}
