// @vitest-environment node
import { describe, expect, it } from 'vitest'
import type { StageExitInput, StageInput } from '@workbench/protocol/entities'
import { STAGE_EXIT_ACTIONS } from '@workbench/protocol/entities'
import { validateStageSet } from '@workbench/kernel/scopes/workflow/stage-validation'

const stage = (over: Partial<StageInput> = {}): StageInput => ({
  name: '待办',
  entryMode: 'none',
  ...over,
})

const goto = (on: StageExitInput['on'], stageIndex: number | null): StageExitInput => ({
  on,
  do: 'goto',
  stageIndex,
})

describe('validateStageSet', () => {
  it('没有阶段时返回「至少一个阶段」', () => {
    expect(validateStageSet([])).toBe('工作流至少需要一个阶段')
  })

  it('阶段名称为空时按「第 N 个阶段」报错', () => {
    expect(validateStageSet([stage({ name: '' })])).toBe('第 1 个阶段名称必填')
    expect(validateStageSet([stage({ name: '   ' })])).toBe('第 1 个阶段名称必填')
    expect(validateStageSet([stage({ name: '待办' }), stage({ name: '' })])).toBe(
      '第 2 个阶段名称必填',
    )
    // 未经协议校验直调内核、name 缺失时同样按必填拒收
    expect(validateStageSet([{ ...stage(), name: undefined as unknown as string }])).toBe(
      '第 1 个阶段名称必填',
    )
  })

  it('阶段名重复时拒绝（忽略首尾空白；按出现顺序报第一个重复项）', () => {
    expect(validateStageSet([stage({ name: '写代码' }), stage({ name: '写代码' })])).toBe(
      '阶段名称「写代码」重复，请保持阶段名唯一',
    )
    expect(validateStageSet([stage({ name: ' 写代码 ' }), stage({ name: '写代码' })])).toBe(
      '阶段名称「写代码」重复，请保持阶段名唯一',
    )
    // 与内置阶段同名同样算重复（选项去向按阶段名解析，必须无歧义）
    expect(
      validateStageSet([
        stage({ name: '待办', builtin: 'todo' }),
        stage({ name: '写代码' }),
        stage({ name: '待办' }),
      ]),
    ).toBe('阶段名称「待办」重复，请保持阶段名唯一')
    // 空名先按必填报，不被重名盖住
    expect(validateStageSet([stage({ name: '' }), stage({ name: '' })])).toBe('第 1 个阶段名称必填')
  })

  it('agent 阶段未选智能体时报错', () => {
    expect(validateStageSet([stage({ name: '审核中', entryMode: 'agent' })])).toBe(
      '阶段「审核中」设为交给智能体时必须选择智能体',
    )
    expect(validateStageSet([stage({ name: '审核中', entryMode: 'agent', agentId: null })])).toBe(
      '阶段「审核中」设为交给智能体时必须选择智能体',
    )
  })

  it('脚本阶段必须带步骤；脚本闸门的验收条数与智能体闸门同口径（M40/M42）', () => {
    const script = {
      runtimeId: 'rt-1',
      steps: [{ label: '', args: ['check'] }],
      cwd: null,
      env: {},
      timeoutMs: null,
    }
    expect(validateStageSet([stage({ name: '自测', entryMode: 'script' })])).toBe(
      '阶段「自测」设为执行脚本时必须配置步骤',
    )
    expect(validateStageSet([stage({ name: '自测', entryMode: 'script', script })])).toBeNull()
    // 脚本闸门：判定允许；验收条数不单独设限，但每条都要有步骤指向它
    expect(
      validateStageSet([
        stage({
          name: '自测',
          entryMode: 'script',
          script: { ...script, steps: [{ label: '门禁', args: ['check'], acceptance: 1 }] },
          judge: { maxFails: null },
          acceptance: ['pnpm check 退出码 0'],
        }),
      ]),
    ).toBeNull()
    expect(
      validateStageSet([
        stage({
          name: '自测',
          entryMode: 'script',
          script: {
            ...script,
            steps: [
              { label: '类型', args: ['tsc'], acceptance: 1 },
              { label: '单测', args: ['test'], acceptance: 2 },
              { label: 'lint', args: ['lint'], acceptance: 3 },
            ],
          },
          judge: { maxFails: null },
          acceptance: ['类型检查', '单测', 'lint'],
        }),
      ]),
    ).toBeNull()
  })

  it('脚本闸门的验收必须被步骤兜住（M42）：漏一条 / 指向不存在的验收都拒', () => {
    const script = {
      runtimeId: 'rt-1',
      steps: [{ label: '类型', args: ['tsc'], acceptance: 1 }],
      cwd: null,
      env: {},
      timeoutMs: null,
    }
    expect(
      validateStageSet([
        stage({
          name: '自测',
          entryMode: 'script',
          script,
          judge: { maxFails: null },
          acceptance: ['类型检查', '单测'],
        }),
      ]),
    ).toBe('阶段「自测」的第 2 条验收没有脚本步骤指向它')
    expect(
      validateStageSet([
        stage({
          name: '自测',
          entryMode: 'script',
          script: { ...script, steps: [{ label: 'x', args: ['x'], acceptance: 2 }] },
          judge: { maxFails: null },
          acceptance: ['类型检查'],
        }),
      ]),
    ).toBe('阶段「自测」的脚本步骤指向了不存在的验收（第 2 条）')
    // 没有验收条目却给步骤标了序号：也算指向不存在的验收
    expect(
      validateStageSet([
        stage({
          name: '自测',
          entryMode: 'script',
          script,
          judge: { maxFails: null },
          acceptance: [],
        }),
      ]),
    ).toBe('阶段「自测」的脚本步骤指向了不存在的验收（第 1 条）')
    // 没有验收条目、步骤也没有序号：放行（脚本闸门只按退出码判）
    expect(
      validateStageSet([
        stage({
          name: '自测',
          entryMode: 'script',
          script: { ...script, steps: [{ label: '', args: ['check'] }] },
          judge: { maxFails: null },
        }),
      ]),
    ).toBeNull()
    // 一条验收映射到步骤、另一步不挂钩：放行（不挂钩的步骤是环境检查）
    expect(
      validateStageSet([
        stage({
          name: '自测',
          entryMode: 'script',
          script: {
            ...script,
            steps: [
              { label: '类型', args: ['tsc'], acceptance: 1 },
              { label: '环境', args: ['node', '-v'] },
            ],
          },
          judge: { maxFails: null },
          acceptance: ['类型检查'],
        }),
      ]),
    ).toBeNull()
  })

  it('出口的 goto 目标越界时报错（过大 / 负数 / 非整数）', () => {
    expect(
      validateStageSet([
        stage({ name: '待办' }),
        stage({ name: '进行中', exits: [goto('done', 2)] }),
      ]),
    ).toBe('阶段「进行中」的完成后进入目标越界')
    expect(validateStageSet([stage({ name: '待办', exits: [goto('errored', -1)] })])).toBe(
      '阶段「待办」的出错时进入目标越界',
    )
    expect(validateStageSet([stage({ name: '待办', exits: [goto('done', 1.5)] })])).toBe(
      '阶段「待办」的完成后进入目标越界',
    )
  })

  it('goto 不指向自己、也不能不填目标', () => {
    expect(validateStageSet([stage({ name: '待办', exits: [goto('done', 0)] })])).toBe(
      '阶段「待办」的完成后进入不能指向自己',
    )
    expect(validateStageSet([stage({ name: '待办', exits: [goto('done', null)] })])).toBe(
      '阶段「待办」的完成后进入必须指定目标阶段',
    )
    expect(
      validateStageSet([
        stage({ name: '待办' }),
        stage({ name: '进行中', exits: [goto('errored', 1)] }),
      ]),
    ).toBe('阶段「进行中」的出错时进入不能指向自己')
  })

  it('同一个触发条件只能配一条主去向', () => {
    expect(
      validateStageSet([
        stage({ name: '待办', exits: [goto('done', 1), goto('done', 1)] }),
        stage({ name: '进行中' }),
      ]),
    ).toBe('阶段「待办」的完成后进入只能配一条去向')
  })

  it('判定必须是 agent / script 阶段；护栏是不设或 ≥1 的整数', () => {
    expect(
      validateStageSet([stage({ name: '自测', entryMode: 'none', judge: { maxFails: 3 } })]),
    ).toBe('阶段「自测」设为判定时必须交给智能体或脚本')
    expect(
      validateStageSet([
        stage({ name: '自测', entryMode: 'agent', agentId: 'a-1', judge: { maxFails: 0 } }),
      ]),
    ).toBe('阶段「自测」的放行护栏必须是不设或 ≥1 的整数')
    expect(
      validateStageSet([
        stage({ name: '自测', entryMode: 'agent', agentId: 'a-1', judge: { maxFails: 2.5 } }),
      ]),
    ).toBe('阶段「自测」的放行护栏必须是不设或 ≥1 的整数')
  })

  it('判定阶段没有「完成后进入」，非判定阶段没有通过 / 未通过', () => {
    expect(
      validateStageSet([
        stage({
          name: '自测',
          entryMode: 'agent',
          agentId: 'a-1',
          judge: { maxFails: 3 },
          exits: [goto('done', 0)],
        }),
      ]),
    ).toBe('阶段「自测」是判定阶段，没有「完成后进入」')
    expect(validateStageSet([stage({ name: '待办', exits: [goto('passed', 0)] })])).toBe(
      '阶段「待办」不是判定阶段，没有「闸门通过时进入」',
    )
  })

  it('判定阶段的 through / 未通过去向同样受越界与自指约束', () => {
    const judge = (exit: StageExitInput): StageInput =>
      stage({
        name: '自测',
        entryMode: 'agent',
        agentId: 'a-1',
        judge: { maxFails: 3 },
        exits: [exit],
      })

    expect(validateStageSet([judge(goto('failed', 0))])).toBe(
      '阶段「自测」的闸门未通过时进入不能指向自己',
    )
    expect(validateStageSet([judge(goto('passed', 9))])).toBe(
      '阶段「自测」的闸门通过时进入目标越界',
    )
  })

  it('出口只有三种动作', () => {
    expect(STAGE_EXIT_ACTIONS).toEqual(['goto', 'await', 'close'])
  })

  it('非闸门阶段配了验收条目 → 拒收', () => {
    expect(
      validateStageSet([
        stage({ name: '待办' }),
        stage({
          name: '实现',
          entryMode: 'agent',
          agentId: 'a-1',
          acceptance: ['pnpm check 退出码 0'],
        }),
      ]),
    ).toBe('阶段「实现」不是判定阶段：验收条目只能配在闸门阶段')
    expect(validateStageSet([stage({ name: '实现', acceptance: ['一条'] })])).toBe(
      '阶段「实现」不是判定阶段：验收条目只能配在闸门阶段',
    )
  })

  it('闸门阶段配验收 → 通过（空数组也不算违规）', () => {
    expect(
      validateStageSet([
        stage({ name: '实现', entryMode: 'agent', agentId: 'a-1' }),
        stage({
          name: '验收',
          entryMode: 'agent',
          agentId: 'a-2',
          judge: { maxFails: null },
          acceptance: ['pnpm check 退出码 0', '覆盖每条验收标准'],
        }),
      ]),
    ).toBeNull()
    expect(
      validateStageSet([
        stage({ name: '实现', entryMode: 'agent', agentId: 'a-1' }),
        stage({
          name: '验收',
          entryMode: 'agent',
          agentId: 'a-2',
          judge: { maxFails: null },
          acceptance: [],
        }),
      ]),
    ).toBeNull()
  })

  it('判定者与被验阶段同一智能体 → 拒收', () => {
    expect(
      validateStageSet([
        stage({ name: '实现', entryMode: 'agent', agentId: 'a-1' }),
        stage({
          name: '验收',
          entryMode: 'agent',
          agentId: 'a-1',
          judge: { maxFails: null },
          acceptance: ['一条'],
        }),
      ]),
    ).toBe('阶段「验收」的判定者不能与被验阶段「实现」是同一个智能体')
  })

  it('判定者校验跳过闸门与内置「待办」：被验阶段取向前最近的执行阶段', () => {
    // 待办（none）→ 实现（agent a-1）→ 判定1（agent a-2）→ 判定2（agent a-1，验的仍是「实现」）
    const judge1 = stage({
      name: '判定 1',
      entryMode: 'agent',
      agentId: 'a-2',
      judge: { maxFails: null },
    })
    expect(
      validateStageSet([
        stage({ name: '待办' }),
        stage({ name: '实现', entryMode: 'agent', agentId: 'a-1' }),
        judge1,
        stage({ name: '判定 2', entryMode: 'agent', agentId: 'a-1', judge: { maxFails: null } }),
      ]),
    ).toBe('阶段「判定 2」的判定者不能与被验阶段「实现」是同一个智能体')
    // 判定 1 用 a-2：不同人 → 通过
    expect(
      validateStageSet([
        stage({ name: '待办' }),
        stage({ name: '实现', entryMode: 'agent', agentId: 'a-1' }),
        judge1,
      ]),
    ).toBeNull()
    // 找不到被验阶段（工作流以闸门开头）→ 不拦
    expect(
      validateStageSet([
        stage({ name: '判定', entryMode: 'agent', agentId: 'a-1', judge: { maxFails: null } }),
      ]),
    ).toBeNull()
  })

  it('合法配置返回 null（判定两侧 + 普通阶段 + 护栏不设）', () => {
    expect(
      validateStageSet([
        stage({ name: '执行', entryMode: 'agent', agentId: 'a-1' }),
        stage({
          name: '自测',
          entryMode: 'agent',
          agentId: 'a-2',
          judge: { maxFails: 3 },
          exits: [goto('passed', 2), goto('failed', 0)],
        }),
        stage({ name: '结束' }),
      ]),
    ).toBeNull()
    expect(
      validateStageSet([
        stage({ name: '待办' }),
        stage({ name: '进行中', exits: [goto('done', 2), goto('errored', 0)] }),
        stage({
          name: '审核中',
          entryMode: 'agent',
          agentId: 'agent-1',
          judge: { maxFails: null },
          exits: [{ on: 'failed', do: 'await' }],
        }),
        stage({ name: '已完成', entryMode: 'user' }),
      ]),
    ).toBeNull()
  })

  it('档位结构（M58）：默认档没有可进入的执行阶段就拒收', () => {
    // 只有一个执行阶段且它要求 standard：quick 档任务进来会被立刻跳过 → 拒收
    expect(
      validateStageSet(
        [stage({ name: '实现', entryMode: 'agent', agentId: 'agent-1', minTier: 'standard' })],
        'quick',
      ),
    ).toContain('没有任何可执行的阶段接受「quick」档')
    // 默认档抬到 standard 后同样的配置合法（quick 任务不存在）
    expect(
      validateStageSet(
        [stage({ name: '实现', entryMode: 'agent', agentId: 'agent-1', minTier: 'standard' })],
        'standard',
      ),
    ).toBeNull()
    // 纯人工工作流（没有可执行阶段）不放档位校验
    expect(validateStageSet([stage({ name: '待办', entryMode: 'none' })], 'quick')).toBeNull()
  })
})
