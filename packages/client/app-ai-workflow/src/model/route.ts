export const SETTINGS_SECTIONS = [
  'runtimes',
  'agents',
  'workflows',
  'schedules',
  'usage',
  'plugins',
  'dependencies',
  'service',
] as const

export type SettingsSection = (typeof SETTINGS_SECTIONS)[number]

/** 设置栏目显示名唯一来源：侧栏导航与命令面板共用 */
export const SETTINGS_SECTION_LABELS: Record<SettingsSection, string> = {
  runtimes: '运行时',
  agents: '智能体',
  workflows: '工作流',
  schedules: '定时任务',
  usage: '用量',
  plugins: '插件',
  dependencies: '依赖',
  service: '服务',
}

export type PageRoute =
  | { view: 'board' }
  | { view: 'task'; taskId: string }
  | { view: 'thread'; threadId: string }
  | { view: 'settings'; section: SettingsSection }

export type TrailEntry = { kind: 'task'; taskId: string } | { kind: 'thread'; threadId: string }

export interface AppLocation {
  route: PageRoute
  /** URL 原值：'default' 是默认目录；省略表示跟随数据默认项。 */
  project?: string
  workflow?: string
}

function settingsSection(value: string): SettingsSection | null {
  return (SETTINGS_SECTIONS as readonly string[]).includes(value)
    ? (value as SettingsSection)
    : null
}

function decodeSegment(value: string): string | null {
  try {
    return decodeURIComponent(value)
  } catch {
    return null
  }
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
  if (segments.length === 1 && segments[0] === 'settings') {
    return { route: { view: 'settings', section: 'runtimes' }, ...context }
  }
  if (segments.length !== 2) return { route: { view: 'board' }, ...context }
  const [head, raw] = segments
  const value = decodeSegment(raw)
  if (value === null) return { route: { view: 'board' }, ...context }
  if (head === 'tasks') return { route: { view: 'task', taskId: value }, ...context }
  if (head === 'threads') return { route: { view: 'thread', threadId: value }, ...context }
  if (head === 'settings') {
    const section = settingsSection(value)
    if (section !== null) return { route: { view: 'settings', section }, ...context }
  }
  return { route: { view: 'board' }, ...context }
}

export function urlOf(location: AppLocation): string {
  const { route } = location
  let path: string
  if (route.view === 'board') path = '/'
  else if (route.view === 'task') path = `/tasks/${encodeURIComponent(route.taskId)}`
  else if (route.view === 'thread') path = `/threads/${encodeURIComponent(route.threadId)}`
  else path = `/settings/${route.section}`
  const params = new URLSearchParams()
  if (location.project !== undefined) params.set('project', location.project)
  if (location.workflow !== undefined) params.set('workflow', location.workflow)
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
