import { describe, expect, it } from 'vitest'
import {
  normalizeContext,
  parseLocation,
  routeOfTrail,
  SETTINGS_SECTIONS,
  trailOfRoute,
  urlOf,
  type AppLocation,
  type PageRoute,
  type TrailEntry,
} from '@workbench/client-app-ai-workflow/model/route'

function parse(pathname: string, search = ''): AppLocation {
  return parseLocation({ pathname, search })
}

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

  it('设置根落到运行时，带栏目则按栏目，未知栏目回看板', () => {
    expect(parse('/settings', '?project=p2')).toEqual({
      route: { view: 'settings', section: 'runtimes' },
      project: 'p2',
    })
    for (const section of SETTINGS_SECTIONS) {
      expect(parse(`/settings/${section}`)).toEqual({
        route: { view: 'settings', section },
      })
    }
    expect(parse('/settings/unknown')).toEqual({ route: { view: 'board' } })
    expect(parse('/settings/rules')).toEqual({ route: { view: 'board' } })
    expect(SETTINGS_SECTIONS).toContain('schedules')
    expect(SETTINGS_SECTIONS).not.toContain('rules')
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
})

describe('urlOf', () => {
  it('按页面类型生成路径', () => {
    expect(urlOf({ route: { view: 'board' } })).toBe('/')
    expect(urlOf({ route: { view: 'task', taskId: 't 1' } })).toBe('/tasks/t%201')
    expect(urlOf({ route: { view: 'thread', threadId: 'th/1' } })).toBe('/threads/th%2F1')
    expect(urlOf({ route: { view: 'settings', section: 'schedules' } })).toBe(
      '/settings/schedules',
    )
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
  })

  it('路径与位置来回转换保持任务/线程/设置', () => {
    const routes: PageRoute[] = [
      { view: 'board' },
      { view: 'task', taskId: 't1' },
      { view: 'thread', threadId: 'th1' },
      { view: 'settings', section: 'usage' },
    ]
    for (const route of routes) {
      const location: AppLocation = { route, project: 'default', workflow: 'w1' }
      const url = new URL(urlOf(location), 'http://localhost')
      expect(parseLocation(url).route).toEqual(route)
    }
  })
})
