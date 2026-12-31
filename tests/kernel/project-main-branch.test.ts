// @vitest-environment node
import { describe, expect, it } from 'vitest'
import type { Project } from '@workbench/protocol/entities'
import { decide } from '@workbench/kernel/decide'
import { project } from '@workbench/kernel/scopes/project'
import type { Change, Fact } from '@workbench/kernel/core/types'
import { emptyView, testEnv } from '../support/kernel-view'

const AT = '2026-01-01T00:00:00.000Z'
const NOW = '2026-11-04T12:00:00.000Z'

const projectRow = (over: Partial<Project> = {}): Project => ({
  id: 'pj-1',
  name: '工作台',
  path: 'D:/work',
  description: '',
  mainBranch: '',
  createdAt: AT,
  updatedAt: AT,
  ...over,
})

const fact = (seq: number, type: Fact['type'], payload: unknown): Fact =>
  ({
    seq,
    type,
    actor: { kind: 'owner', via: 'ui' },
    at: AT,
    payload,
  }) as Fact

const viewWith = (row: Project) => emptyView({ projects: new Map([[row.id, row]]) })

const createdProjectOf = (decision: ReturnType<typeof decide>): Project => {
  const found = decision.facts.find((item) => item.type === 'project.created')
  if (found === undefined) throw new Error('应产 project.created')
  return (found.payload as { project: Project }).project
}

const updatedProjectOf = (decision: ReturnType<typeof decide>): Project => {
  const found = decision.facts.find((item) => item.type === 'project.updated')
  if (found === undefined) throw new Error('应产 project.updated')
  return (found.payload as { project: Project }).project
}

describe('kernel/decide 工作区主分支', () => {
  it('project.create：缺省为空串；设置时 trim 后落事实', () => {
    const bare = decide(
      emptyView(),
      { commandId: 'c-1', type: 'project.create', input: { name: '工作台', path: 'D:/work' } },
      NOW,
      testEnv(),
    )
    expect(bare.reject).toBeUndefined()
    expect(createdProjectOf(bare).mainBranch).toBe('')

    const set = decide(
      emptyView(),
      {
        commandId: 'c-2',
        type: 'project.create',
        input: { name: '工作台', path: 'D:/work', mainBranch: '  release/v3.4.6  ' },
      },
      NOW,
      testEnv(),
    )
    expect(set.reject).toBeUndefined()
    expect(createdProjectOf(set).mainBranch).toBe('release/v3.4.6')
  })

  it('project.create：非法主分支拒绝且不产事实', () => {
    const decision = decide(
      emptyView(),
      {
        commandId: 'c-1',
        type: 'project.create',
        input: { name: '工作台', path: 'D:/work', mainBranch: 'bad branch' },
      },
      NOW,
      testEnv(),
    )
    expect(decision.facts).toEqual([])
    expect(decision.reject).toEqual({
      code: 'invalid_input',
      message: '工作区主分支不是合法的 git 分支名',
    })
  })

  it('project.update：缺省保持原值；给出时 trim 修改；空串/纯空白清空', () => {
    const existing = projectRow({ mainBranch: 'release/v3.4.6' })

    const kept = decide(
      viewWith(existing),
      { commandId: 'c-1', type: 'project.update', id: 'pj-1', patch: { name: '改名' } },
      NOW,
      testEnv(),
    )
    expect(updatedProjectOf(kept).mainBranch).toBe('release/v3.4.6')

    const changed = decide(
      viewWith(existing),
      { commandId: 'c-2', type: 'project.update', id: 'pj-1', patch: { mainBranch: ' develop ' } },
      NOW,
      testEnv(),
    )
    expect(updatedProjectOf(changed).mainBranch).toBe('develop')

    const cleared = decide(
      viewWith(existing),
      { commandId: 'c-3', type: 'project.update', id: 'pj-1', patch: { mainBranch: '' } },
      NOW,
      testEnv(),
    )
    expect(updatedProjectOf(cleared).mainBranch).toBe('')

    const blankCleared = decide(
      viewWith(existing),
      { commandId: 'c-4', type: 'project.update', id: 'pj-1', patch: { mainBranch: '   ' } },
      NOW,
      testEnv(),
    )
    expect(updatedProjectOf(blankCleared).mainBranch).toBe('')
  })

  it('project.update：非法主分支拒绝且不更新', () => {
    const decision = decide(
      viewWith(projectRow({ mainBranch: 'release/v3.4.6' })),
      {
        commandId: 'c-1',
        type: 'project.update',
        id: 'pj-1',
        patch: { mainBranch: 'release..bad' },
      },
      NOW,
      testEnv(),
    )
    expect(decision.facts).toEqual([])
    expect(decision.reject).toEqual({
      code: 'invalid_input',
      message: '工作区主分支不是合法的 git 分支名',
    })
  })
})

describe('kernel/project 工作区主分支归一', () => {
  it('旧 project.created / project.updated 事实缺 mainBranch：投影归一为空串', () => {
    const legacy = {
      id: 'pj-old',
      name: '旧工作区',
      path: 'D:/old',
      description: '',
      createdAt: AT,
      updatedAt: AT,
    } as unknown as Project
    const created: Change[] = project(fact(1, 'project.created', { project: legacy }))
    expect((created[0]?.row as Project).mainBranch).toBe('')
    const updated: Change[] = project(
      fact(2, 'project.updated', { project: { ...legacy, name: '改名' } }),
    )
    expect((updated[0]?.row as Project).mainBranch).toBe('')
  })

  it('带 mainBranch 的事实原样投影', () => {
    const row = projectRow({ mainBranch: 'release/v3.4.6' })
    const changes = project(fact(1, 'project.created', { project: row }))
    expect(changes).toEqual([{ table: 'projects', key: 'pj-1', row: row }])
  })
})
