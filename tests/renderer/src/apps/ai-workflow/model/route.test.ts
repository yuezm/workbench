import { describe, expect, it } from 'vitest'
import {
  leavesCanvasRoute,
  needsLeaveConfirm,
  normalizeContext,
  parseLocation,
  resolveSettingsTarget,
  routeOfTrail,
  SETTINGS_NAV,
  trailOfRoute,
  urlOf,
  type AppLocation,
  type PageRoute,
  type SettingsNavEntry,
  type TrailEntry,
} from '@workbench/client-app-ai-workflow/model/route'

function parse(pathname: string, search = ''): AppLocation {
  return parseLocation({ pathname, search })
}

const SETTINGS_SECTIONS = SETTINGS_NAV.map((entry) => entry.id)

describe('parseLocation', () => {
  it('根路径是看板，并读取显式上下文', () => {
    expect(parse('/')).toEqual({ route: { view: 'board' } })
    expect(parse('/', '?project=default&workflow=w2')).toEqual({
      route: { view: 'board' },
      project: 'default',
      workflow: 'w2',
    })
  })

  it('任务与线程详情支持百分号编码，去掉末尾斜杠', () => {
    expect(parse('/tasks/t%201/')).toEqual({ route: { view: 'task', taskId: 't 1' } })
    expect(parse('/threads/th%2F1')).toEqual({ route: { view: 'thread', threadId: 'th/1' } })
  })

  it('设置根与末尾斜杠都落到智能体，带栏目则按栏目，未知栏目回看板', () => {
    expect(parse('/settings', '?project=p2')).toEqual({
      route: { view: 'settings', section: 'agents' },
      project: 'p2',
    })
    expect(parse('/settings/', '?project=p2')).toEqual({
      route: { view: 'settings', section: 'agents' },
      project: 'p2',
    })
    for (const section of SETTINGS_SECTIONS) {
      expect(parse(`/settings/${section}`)).toEqual({
        route: { view: 'settings', section },
      })
    }
    expect(parse('/settings/unknown')).toEqual({ route: { view: 'board' } })
    expect(parse('/settings/rules')).toEqual({ route: { view: 'board' } })
    expect(parse('/settings/agents/extra')).toEqual({ route: { view: 'board' } })
    expect(SETTINGS_SECTIONS).toContain('general')
    expect(SETTINGS_SECTIONS).toContain('appearance')
    expect(SETTINGS_SECTIONS).toContain('notifications')
    expect(SETTINGS_SECTIONS).toContain('connections')
    expect(SETTINGS_SECTIONS).toContain('schedules')
    expect(SETTINGS_SECTIONS).not.toContain('rules')
    expect(SETTINGS_SECTIONS).not.toContain('plugins')
    expect(parse('/settings/notifications')).toEqual({
      route: { view: 'settings', section: 'notifications' },
    })
    // 通知是独立栏目，不设子页
    expect(parse('/settings/notifications/desktop')).toEqual({ route: { view: 'board' } })
  })

  it('设置导航目录按约定顺序展示栏目：连接、Harness 分组位于用量之后、依赖之前，旧插件/运行时栏目退役', () => {
    expect(SETTINGS_SECTIONS).toEqual([
      'general',
      'appearance',
      'notifications',
      'agents',
      'workflows',
      'schedules',
      'usage',
      'connections',
      'harness',
      'dependencies',
      'service',
    ])
    expect(SETTINGS_NAV.map((entry) => entry.label)).toEqual([
      '通用',
      '外观',
      '通知',
      '智能体',
      '工作流',
      '定时任务',
      '用量',
      '连接',
      'Harness',
      '依赖',
      '服务',
    ])
    expect(Object.fromEntries(SETTINGS_NAV.map((entry) => [entry.id, entry.label]))).toEqual({
      general: '通用',
      appearance: '外观',
      notifications: '通知',
      agents: '智能体',
      workflows: '工作流',
      schedules: '定时任务',
      usage: '用量',
      connections: '连接',
      harness: 'Harness',
      dependencies: '依赖',
      service: '服务',
    })
    const harness = SETTINGS_NAV.find((entry) => entry.id === 'harness')
    expect(harness?.kind).toBe('group')
  })

  it('Harness 分组路由：总览与动态子项', () => {
    expect(parse('/settings/harness')).toEqual({
      route: { view: 'settings', section: 'harness' },
    })
    expect(parse('/settings/harness/claude', '?project=p2&workflow=w2')).toEqual({
      route: { view: 'settings', section: 'harness', item: 'claude' },
      project: 'p2',
      workflow: 'w2',
    })
    expect(parse('/settings/harness/claude/extra')).toEqual({ route: { view: 'board' } })
  })

  it('旧 /settings/runtimes 重定向到 Harness 并保留上下文参数', () => {
    expect(parse('/settings/runtimes')).toEqual({
      route: { view: 'settings', section: 'harness' },
    })
    const legacy = parse('/settings/runtimes', '?project=default&workflow=w2')
    expect(legacy).toEqual({
      route: { view: 'settings', section: 'harness' },
      project: 'default',
      workflow: 'w2',
    })
    expect(urlOf(legacy)).toBe('/settings/harness?project=default&workflow=w2')
    expect(parse('/settings/runtimes/extra')).toEqual({ route: { view: 'board' } })
  })

  it('连接分组可进总览与插件子页；通用插件子项只接受 plugins', () => {
    expect(parse('/settings/connections')).toEqual({
      route: { view: 'settings', section: 'connections' },
    })
    expect(parse('/settings/connections/feishu')).toEqual({
      route: { view: 'settings', section: 'connections', item: 'feishu' },
    })
    expect(parse('/settings/connections/github')).toEqual({
      route: { view: 'settings', section: 'connections', item: 'github' },
    })
    expect(parse('/settings/connections/webhook')).toEqual({
      route: { view: 'settings', section: 'connections', item: 'webhook' },
    })
    // 动态子项由页面按插件清单校验存在性；路由层只要求非空且层级合法
    expect(parse('/settings/connections/ghost')).toEqual({
      route: { view: 'settings', section: 'connections', item: 'ghost' },
    })
    expect(parse('/settings/connections/feishu/extra')).toEqual({ route: { view: 'board' } })
    expect(parse('/settings/general/plugins')).toEqual({
      route: { view: 'settings', section: 'general', item: 'plugins' },
    })
    expect(parse('/settings/general/unknown')).toEqual({ route: { view: 'board' } })
    expect(parse('/settings/general/plugins/extra')).toEqual({ route: { view: 'board' } })
  })

  it('旧插件路径客户端重定向到连接总览并保留 project / workflow 上下文', () => {
    expect(parse('/settings/plugins')).toEqual({
      route: { view: 'settings', section: 'connections' },
    })
    expect(parse('/settings/plugins/', '?project=p2&workflow=w2')).toEqual({
      route: { view: 'settings', section: 'connections' },
      project: 'p2',
      workflow: 'w2',
    })
    expect(parse('/settings/plugins/extra')).toEqual({ route: { view: 'board' } })
  })

  it('未知路径、空值、坏编码和多余段都回看板，上下文原样保留', () => {
    expect(parse('/nope', '?project=p1')).toEqual({ route: { view: 'board' }, project: 'p1' })
    expect(parse('/tasks/')).toEqual({ route: { view: 'board' } })
    expect(parse('/tasks/%E0%A4%A')).toEqual({ route: { view: 'board' } })
    expect(parse('/tasks/t1/extra')).toEqual({ route: { view: 'board' } })
    expect(parse('/what/x')).toEqual({ route: { view: 'board' } })
  })

  it('空的查询参数视为省略', () => {
    expect(parse('/', '?project=&workflow=')).toEqual({ route: { view: 'board' } })
  })

  it('工作流画布路由：已有工作流、新建草稿与模板参数都保留上下文', () => {
    expect(parse('/settings/workflows/w1', '?project=p1&workflow=w2')).toEqual({
      route: { view: 'workflow-canvas', workflowId: 'w1' },
      project: 'p1',
      workflow: 'w2',
    })
    expect(parse('/settings/workflows/w%201')).toEqual({
      route: { view: 'workflow-canvas', workflowId: 'w 1' },
    })
    expect(parse('/settings/workflows/new')).toEqual({
      route: { view: 'workflow-canvas', workflowId: null },
    })
    expect(parse('/settings/workflows/new', '?template=dev-delivery')).toEqual({
      route: { view: 'workflow-canvas', workflowId: null, template: 'dev-delivery' },
    })
    expect(
      parse('/settings/workflows/new', '?project=default&workflow=w1&template=testing-qa'),
    ).toEqual({
      route: { view: 'workflow-canvas', workflowId: null, template: 'testing-qa' },
      project: 'default',
      workflow: 'w1',
    })
    // 清单页本身仍走设置栏目
    expect(parse('/settings/workflows', '?project=p1')).toEqual({
      route: { view: 'settings', section: 'workflows' },
      project: 'p1',
    })
  })

  it('画布路由的未知模板按空白草稿处理，坏编码与多余段回看板', () => {
    expect(parse('/settings/workflows/new', '?template=ghost')).toEqual({
      route: { view: 'workflow-canvas', workflowId: null },
    })
    expect(parse('/settings/workflows/new', '?template=')).toEqual({
      route: { view: 'workflow-canvas', workflowId: null },
    })
    expect(parse('/settings/workflows/w1', '?template=dev-delivery')).toEqual({
      route: { view: 'workflow-canvas', workflowId: 'w1' },
    })
    expect(parse('/settings/workflows/%E0%A4%A')).toEqual({ route: { view: 'board' } })
    expect(parse('/settings/workflows/w1/extra')).toEqual({ route: { view: 'board' } })
    expect(parse('/settings/workflows/new/extra')).toEqual({ route: { view: 'board' } })
  })
})

describe('urlOf', () => {
  it('按页面类型生成路径', () => {
    expect(urlOf({ route: { view: 'board' } })).toBe('/')
    expect(urlOf({ route: { view: 'task', taskId: 't 1' } })).toBe('/tasks/t%201')
    expect(urlOf({ route: { view: 'thread', threadId: 'th/1' } })).toBe('/threads/th%2F1')
    expect(urlOf({ route: { view: 'settings', section: 'schedules' } })).toBe('/settings/schedules')
    expect(urlOf({ route: { view: 'settings', section: 'connections', item: 'feishu' } })).toBe(
      '/settings/connections/feishu',
    )
    expect(urlOf({ route: { view: 'settings', section: 'connections', item: 'github' } })).toBe(
      '/settings/connections/github',
    )
    expect(urlOf({ route: { view: 'settings', section: 'general', item: 'plugins' } })).toBe(
      '/settings/general/plugins',
    )
    expect(urlOf({ route: { view: 'settings', section: 'agents', item: 'a b' } })).toBe(
      '/settings/agents/a%20b',
    )
  })

  it('工作流画布地址：已有工作流按 id 编码，新建按模板与上下文生成查询串', () => {
    expect(urlOf({ route: { view: 'workflow-canvas', workflowId: 'w 1' } })).toBe(
      '/settings/workflows/w%201',
    )
    expect(
      urlOf({
        route: { view: 'workflow-canvas', workflowId: 'w1' },
        project: 'default',
        workflow: 'w2',
      }),
    ).toBe('/settings/workflows/w1?project=default&workflow=w2')
    expect(urlOf({ route: { view: 'workflow-canvas', workflowId: null } })).toBe(
      '/settings/workflows/new',
    )
    expect(
      urlOf({
        route: { view: 'workflow-canvas', workflowId: null, template: 'dev-delivery' },
        project: 'p1',
      }),
    ).toBe('/settings/workflows/new?project=p1&template=dev-delivery')
  })

  it('只带显式上下文，顺序固定为 project 再 workflow', () => {
    expect(
      urlOf({
        route: { view: 'task', taskId: 't1' },
        workflow: 'w2',
        project: 'default',
      }),
    ).toBe('/tasks/t1?project=default&workflow=w2')
    expect(urlOf({ route: { view: 'board' }, workflow: 'w2' })).toBe('/?workflow=w2')
  })
})

describe('resolveSettingsTarget（导航框架：独立栏目与分组子项）', () => {
  const entries = [
    { kind: 'leaf', id: 'agents', label: '智能体' },
    {
      kind: 'group',
      id: 'connections',
      label: '连接',
      items: [
        { id: 'feishu', label: '飞书' },
        { id: 'webhook', label: 'Webhook 来源' },
      ],
    },
    { kind: 'group', id: 'harness', label: 'Harness' },
  ] as const satisfies readonly SettingsNavEntry[]

  it('独立栏目只接受一级路径', () => {
    expect(resolveSettingsTarget(['agents'], entries)).toEqual({
      section: 'agents',
    })
    expect(resolveSettingsTarget(['agents', 'feishu'], entries)).toBeNull()
  })

  it('分组可进总览并按静态子项校验子页', () => {
    expect(resolveSettingsTarget(['connections'], entries)).toEqual({
      section: 'connections',
    })
    expect(resolveSettingsTarget(['connections', 'feishu'], entries)).toEqual({
      section: 'connections',
      item: 'feishu',
    })
    expect(resolveSettingsTarget(['connections', 'unknown'], entries)).toBeNull()
    expect(resolveSettingsTarget(['connections', 'feishu', 'extra'], entries)).toBeNull()
  })

  it('未声明静态子项的分组由数据决定子项，只要求非空且编码合法', () => {
    expect(resolveSettingsTarget(['harness', 'claude'], entries)).toEqual({
      section: 'harness',
      item: 'claude',
    })
    expect(resolveSettingsTarget(['harness', '%E0%A4%A'], entries)).toBeNull()
    expect(resolveSettingsTarget(['harness', '%20'], entries)).toEqual({
      section: 'harness',
      item: ' ',
    })
    expect(resolveSettingsTarget(['harness', ''], entries)).toBeNull()
  })

  it('未知栏目、坏编码与空段返回 null', () => {
    expect(resolveSettingsTarget([], entries)).toBeNull()
    expect(resolveSettingsTarget(['unknown'], entries)).toBeNull()
    expect(resolveSettingsTarget(['%E0%A4%A'], entries)).toBeNull()
  })
})

describe('normalizeContext', () => {
  const projects = [{ id: 'p1' }, { id: 'p2' }]
  const workflows = [{ id: 'w1' }, { id: 'w2' }]

  it('显式上下文有效时原样保留（返回同一对象）', () => {
    const location: AppLocation = {
      route: { view: 'task', taskId: 't1' },
      project: 'p2',
      workflow: 'w2',
    }
    expect(normalizeContext(location, projects, workflows)).toBe(location)
    const defaultDir: AppLocation = { route: { view: 'board' }, project: 'default' }
    expect(normalizeContext(defaultDir, projects, workflows)).toBe(defaultDir)
  })

  it('失效的 project/workflow 被丢掉，路由与仍有效的另一项保留', () => {
    expect(
      normalizeContext(
        { route: { view: 'task', taskId: 't1' }, project: 'p1', workflow: 'gone' },
        projects,
        workflows,
      ),
    ).toEqual({ route: { view: 'task', taskId: 't1' }, project: 'p1' })
    expect(
      normalizeContext(
        { route: { view: 'settings', section: 'workflows' }, project: 'gone', workflow: 'w2' },
        projects,
        workflows,
      ),
    ).toEqual({ route: { view: 'settings', section: 'workflows' }, workflow: 'w2' })
    expect(
      normalizeContext(
        { route: { view: 'board' }, project: 'gone', workflow: 'gone' },
        projects,
        workflows,
      ),
    ).toEqual({ route: { view: 'board' } })
  })

  it('数据尚未就绪（undefined）时不丢参数；空清单已就绪则丢掉非 default 参数', () => {
    const location: AppLocation = { route: { view: 'board' }, project: 'p1', workflow: 'w1' }
    expect(normalizeContext(location, undefined, undefined)).toBe(location)
    expect(normalizeContext(location, [], [])).toEqual({ route: { view: 'board' } })
    expect(normalizeContext({ route: { view: 'board' }, project: 'default' }, [], [])).toEqual({
      route: { view: 'board' },
      project: 'default',
    })
  })

  it('新建后视图尚未刷新时，待确认的 project id 暂不当成失效', () => {
    const location: AppLocation = { route: { view: 'board' }, project: 'p-new' }
    expect(normalizeContext(location, [{ id: 'p1' }], [], 'p-new')).toBe(location)
    expect(normalizeContext(location, [{ id: 'p1' }], [], null)).toEqual({
      route: { view: 'board' },
    })
  })
})

describe('路由栈', () => {
  it('单页的初始栈：任务或线程一项，看板与设置为空', () => {
    expect(trailOfRoute({ view: 'task', taskId: 't1' })).toEqual([{ kind: 'task', taskId: 't1' }])
    expect(trailOfRoute({ view: 'thread', threadId: 'th1' })).toEqual([
      { kind: 'thread', threadId: 'th1' },
    ])
    expect(trailOfRoute({ view: 'board' })).toEqual([])
    expect(trailOfRoute({ view: 'settings', section: 'agents' })).toEqual([])
  })

  it('栈顶决定当前页面，空栈回看板', () => {
    const task: TrailEntry = { kind: 'task', taskId: 't1' }
    const thread: TrailEntry = { kind: 'thread', threadId: 'th1' }
    expect(routeOfTrail([])).toEqual({ view: 'board' })
    expect(routeOfTrail([task])).toEqual({ view: 'task', taskId: 't1' })
    expect(routeOfTrail([task, thread])).toEqual({ view: 'thread', threadId: 'th1' })
    expect(trailOfRoute({ view: 'task', taskId: 't1' })).toEqual([{ kind: 'task', taskId: 't1' }])
    expect(trailOfRoute({ view: 'workflow-canvas', workflowId: 'w1' })).toEqual([])
  })

  it('路径与位置来回转换保持任务/线程/设置', () => {
    const routes: PageRoute[] = [
      { view: 'board' },
      { view: 'task', taskId: 't1' },
      { view: 'thread', threadId: 'th1' },
      { view: 'settings', section: 'usage' },
      { view: 'workflow-canvas', workflowId: 'w1' },
      { view: 'workflow-canvas', workflowId: null },
      { view: 'workflow-canvas', workflowId: null, template: 'dev-delivery' },
    ]
    for (const route of routes) {
      const location: AppLocation = { route, project: 'default', workflow: 'w1' }
      const url = new URL(urlOf(location), 'http://localhost')
      expect(parseLocation(url).route).toEqual(route)
    }
  })
})

describe('离开画布的确认范围', () => {
  const blank = { view: 'workflow-canvas', workflowId: null } as const
  const templated = {
    view: 'workflow-canvas',
    workflowId: null,
    template: 'dev-delivery',
  } as const
  const existing = { view: 'workflow-canvas', workflowId: 'w1' } as const
  const settings = { view: 'settings', section: 'workflows' } as const

  it('从画布去别的页面或换一份草稿算离开；同页重进不算', () => {
    expect(leavesCanvasRoute(existing, settings)).toBe(true)
    expect(leavesCanvasRoute(existing, { view: 'board' })).toBe(true)
    expect(leavesCanvasRoute(existing, blank)).toBe(true)
    expect(leavesCanvasRoute(blank, templated)).toBe(true)
    expect(leavesCanvasRoute(templated, blank)).toBe(true)
    expect(leavesCanvasRoute(existing, existing)).toBe(false)
    expect(leavesCanvasRoute(blank, blank)).toBe(false)
    expect(leavesCanvasRoute(templated, templated)).toBe(false)
    // 不在画布页时无所谓离开
    expect(leavesCanvasRoute(settings, existing)).toBe(false)
    expect(leavesCanvasRoute({ view: 'board' }, settings)).toBe(false)
  })

  it('只有草稿有未保存改动时才需要确认', () => {
    expect(needsLeaveConfirm(existing, settings, true)).toBe(true)
    expect(needsLeaveConfirm(existing, existing, true)).toBe(false)
    expect(needsLeaveConfirm(existing, settings, false)).toBe(false)
    expect(needsLeaveConfirm(settings, existing, true)).toBe(false)
  })
})
