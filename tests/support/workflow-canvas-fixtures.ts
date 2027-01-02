/** 工作流画布组件测试共享夹具：同一份智能体、运行时与工作流视图，避免各测试副本漂移。 */
import type {
  Agent,
  Runtime,
  StageExitGuard,
  StageExits,
  StageInput,
  WorkflowStage,
  WorkflowWithStages,
} from '@workbench/protocol/entities'
import type { ViewId, ViewParams, ViewResult } from '@workbench/protocol/views'

export const coder: Agent = {
  id: 'ag1',
  name: 'coder',
  description: '',
  runtimeId: 'r1',
  systemPrompt: '',
  model: null,
  reasoningEffort: null,
  maxConcurrent: 1,
  permissionMode: 'workspace-write',
  env: {},
  createdAt: 't',
}

export const reviewer: Agent = { ...coder, id: 'ag2', name: 'reviewer' }

export const commandRuntime: Runtime = {
  id: 'rt1',
  name: '本机命令',
  executorKey: 'command',
  command: 'pnpm',
  profile: '',
  argsTemplate: '',
  enabled: true,
  createdAt: 't',
  lastProbe: null,
}

export interface StageSpec {
  name: string
  entryMode: WorkflowStage['entryMode']
  builtin?: WorkflowStage['builtin']
  agentId?: string | null
  judge?: StageInput['judge']
  exits?: Partial<Record<StageExitGuard, string | 'await' | 'close'>>
  script?: WorkflowStage['script']
  acceptance?: readonly string[]
  instructions?: string
}

/** 按名字描述流转目标，内部换成视图里的阶段 id（界面再按 id 还原成下标）。 */
export function workflowOf(specs: StageSpec[], name = '研发交付'): WorkflowWithStages {
  const ids = specs.map((_, index) => `s${index}`)
  const idByName = new Map(specs.map((spec, index) => [spec.name, ids[index]]))
  return {
    id: 'w1',
    name,
    description: '日常交付',
    createdAt: 't',
    stages: specs.map((spec, index) => {
      const exits: StageExits = {}
      for (const [guard, target] of Object.entries(spec.exits ?? {})) {
        if (target === undefined) continue
        exits[guard as StageExitGuard] =
          target === 'await' || target === 'close'
            ? { do: target }
            : { do: 'goto', stageId: idByName.get(target) ?? 'missing' }
      }
      return {
        id: ids[index],
        workflowId: 'w1',
        name: spec.name,
        position: index,
        entryMode: spec.entryMode,
        builtin: spec.builtin ?? null,
        agentId:
          spec.agentId === undefined ? (spec.entryMode === 'agent' ? 'ag1' : null) : spec.agentId,
        exits,
        judge: spec.judge == null ? null : { maxFails: spec.judge.maxFails ?? null },
        handoffs: [],
        instructions: spec.instructions ?? '',
        acceptance: [...(spec.acceptance ?? [])],
        script: spec.script ?? null,
      }
    }),
  }
}

export function editableWorkflow(): WorkflowWithStages {
  return workflowOf([
    { name: '待办', entryMode: 'none', builtin: 'todo' },
    { name: '写代码', entryMode: 'agent', agentId: 'ag1' },
    { name: '评审', entryMode: 'agent', agentId: 'ag2', judge: { maxFails: 2 } },
    { name: '交付', entryMode: 'user' },
    { name: '已阻塞', entryMode: 'none', builtin: 'blocked' },
    { name: '已完成', entryMode: 'none', builtin: 'done' },
    { name: '已取消', entryMode: 'none', builtin: 'cancelled' },
  ])
}

export function dragWorkflow(): WorkflowWithStages {
  return workflowOf([
    { name: '待办', entryMode: 'none', builtin: 'todo' },
    { name: '写代码', entryMode: 'agent' },
    { name: '评审', entryMode: 'agent' },
    { name: '交付', entryMode: 'user' },
    { name: '已阻塞', entryMode: 'none', builtin: 'blocked' },
    { name: '已完成', entryMode: 'none', builtin: 'done' },
    { name: '已取消', entryMode: 'none', builtin: 'cancelled' },
  ])
}

export interface CanvasViewKernel {
  setView<T extends ViewId>(view: T, params: ViewParams<T> | undefined, value: ViewResult<T>): void
}

/** 一次铺齐画布页读取的全部视图；各用例按需覆盖 workflows 即可。 */
export function seedCanvasViews(
  kernel: CanvasViewKernel,
  workflows: WorkflowWithStages[] = [editableWorkflow()],
  agents: Agent[] = [coder, reviewer],
): void {
  kernel.setView('projects.all', undefined, [])
  kernel.setView('workflows.all', undefined, workflows)
  kernel.setView('agents.all', undefined, agents)
  kernel.setView('tasks.unassigned', undefined, [])
  kernel.setView('cards.open', undefined, [])
  kernel.setView('plugins.all', undefined, [])
  kernel.setView('projects.executing', undefined, { projectIds: [], unassigned: false })
  kernel.setView('runtimes.all', undefined, [commandRuntime])
  kernel.setView('rules.all', undefined, { version: 0, rules: [] })
}
