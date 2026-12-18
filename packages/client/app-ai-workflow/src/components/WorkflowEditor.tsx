import { useState, type ReactElement } from 'react'
import {
  STAGE_EXIT_GUARDS,
  stageKindOf,
  type EntryMode,
  type OnChildrenSettled,
  type Runtime,
  type SpawnPolicy,
  type StageExitGuard,
  type StageExitInput,
  type StageHandoff,
  type StageHandoffGuard,
  type StageHandoffThreadPolicy,
  type StageInput,
  type StageScript,
  type WorkflowInput,
  type WorkflowStage,
  type WorkflowTier,
  type WorkflowWithStages,
} from '@workbench/protocol/entities'
import { Button } from '@workbench/client-ui-primitives/button'
import { Field } from '@workbench/client-ui-kit/field'
import { FormError } from '@workbench/client-ui-kit/form-error'
import { Input } from '@workbench/client-ui-primitives/input'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@workbench/client-ui-primitives/select'
import { SortHandle } from '@workbench/client-ui-kit/sort-handle'
import { Switch } from '@workbench/client-ui-primitives/switch'
import { Textarea } from '@workbench/client-ui-primitives/textarea'
import { cn } from '@workbench/client-ui-kit/cn'
import { useRowDrag } from '@workbench/client-ui-kit/use-row-drag'
import { useKernelView } from '@workbench/client-shell/useKernelView'
import { STAGE_KIND_META } from '../model/stage-kinds'
import {
  addStep,
  applyScriptPatch,
  cleanScript,
  formatArgLines,
  formatEnvLines,
  defaultScript,
  parseArgLines,
  parseEnvLines,
  patchStep,
  removeStep,
  SCRIPT_MAX_STEPS,
  SCRIPT_TIMEOUT_CHOICES,
} from '../model/stage-script'
import {
  dropStageIndexes,
  emptyStage,
  firstUserStageIndex,
  insertUserStage,
  isTerminalStage,
  nextUserStageName,
  userStageRange,
  withBuiltinStages,
  type NormalizedStage,
} from '../model/stage-draft'

/**
 * 草稿（工作流定义）的收窄形态：阶段出口表已归一为数组（`withBuiltinStages` 等保证），
 * 组件里可直接 `stage.exits.map(...)`，不必逐处 `?? []`。
 */
type DraftWorkflow = { name: string; description?: string; stages: NormalizedStage[] }

const errMsg = (e: unknown): string => (e instanceof Error ? e.message : String(e))

interface WorkflowEditorProps {
  workflow: WorkflowWithStages | null
  /** 预填草稿（从 SOP 模板新建时用）；给了就以它为准，忽略 `workflow` 的推导 */
  initial?: WorkflowInput | null
  onSave: (input: WorkflowInput) => Promise<void>
  onCancel: () => void
}

function indexOfId(workflow: WorkflowWithStages, id: string | null): number {
  if (!id) return -1
  return workflow.stages.findIndex((s) => s.id === id)
}

/**
 * 脚本参数 / 环境变量的多行输入（M40）：**本地保留原文**，每次改动解析后写回草稿。
 *
 * 不能直接受控于「解析结果再格式化」——输入 `CI` 时还没有 `=`，解析结果为空对象，
 * 格式化回去会把用户刚敲的字擦掉；参数同理（半行被 trim 掉）。切换阶段时由 `key` 重建。
 */
function ScriptLinesField({
  label,
  placeholder,
  rows,
  initial,
  parse,
  onCommit,
}: {
  label: string
  placeholder: string
  rows: number
  initial: string
  parse: (text: string) => unknown
  onCommit: (parsed: unknown) => void
}): ReactElement {
  const [text, setText] = useState(initial)
  return (
    <Textarea
      aria-label={label}
      rows={rows}
      value={text}
      placeholder={placeholder}
      onChange={(event) => {
        setText(event.target.value)
        onCommit(parse(event.target.value))
      }}
    />
  )
}

/**
 * 阶段在编辑器里的「进入方式」：闸门不是独立 `entryMode`，而是 agent 阶段上的一个开关
 * （M11）。UI 上把它单列一项，是为了让人一眼看出这是一道判定关卡。
 *
 * 与协议里的阶段**类别**（`stageKindOf`：未开始 / 进行中 / 已完成 / 已关闭）是两件事，
 * 因此这里叫 `entryKind`——类别决定颜色与位置，进入方式决定进到这一阶段发生什么。
 */
type EntryKind = EntryMode | 'gate' | 'script-gate'

function entryKindOf(stage: StageInput): EntryKind {
  if (!stage.judge) return stage.entryMode
  // 闸门有两种判定者：智能体（回执 verdict）与脚本（退出码），类型下拉分开列
  return stage.entryMode === 'script' ? 'script-gate' : 'gate'
}

/**
 * 会派活 / 会判定的阶段（交给智能体、闸门）才展示流转目标与「要干什么」；
 * 不交接与交给用户只留名称与类型：前者没人执行、后者等人处理，这些字段都没有消费者。
 */
function hasFlowDetail(stage: StageInput): boolean {
  const kind = entryKindOf(stage)
  return kind === 'agent' || kind === 'gate' || kind === 'script' || kind === 'script-gate'
}

/** 交接与拆子任务只属于真干活的智能体阶段：闸门只判定过没过，不交接、不拆子任务。 */
/** 派单挂在「离开阶段」上：会跑单的阶段（交给智能体 / 闸门 / 执行脚本）才有自动触发条件。 */
function hasHandoffDetail(stage: StageInput): boolean {
  const kind = entryKindOf(stage)
  return kind === 'agent' || kind === 'gate' || kind === 'script' || kind === 'script-gate'
}

function hasRelayDetail(stage: StageInput): boolean {
  return entryKindOf(stage) === 'agent'
}

/**
 * 「要干什么」只对智能体有意义：它会被拼进提示词。
 *
 * M40：脚本没有提示词、不续会话，「这段文字给谁读」这个问题在脚本阶段没有答案，
 * 因此脚本两项（执行 / 闸门）都不展示这个字段，保存时也归一成空串。
 */
function hasInstructions(stage: StageInput): boolean {
  const kind = entryKindOf(stage)
  return kind === 'agent' || kind === 'gate'
}

/**
 * 脚本块的说明（M42）：脚本没有提示词与会话；每步的退出码是一条闸门证据，
 * 闸门只认「全部步骤的退出码」这一件事，逐条验收靠步骤上的验收序号对应。
 */
const SCRIPT_BLOCK_HINT =
  '不产生提示词、不续会话；每一步的退出码就是一条闸门证据（全 0 才算跑过）。' +
  '步骤共用同一条命令与同一份超时预算，只换参数。'

/**
 * 验收条目属于**闸门**：判定者逐条给证据（`checks[].acceptance` 序号），漏一条算没给结论。
 *
 * M40 起脚本闸门共用同一份证据口径：脚本在输出末尾给回执块 `checks` 时逐条核对，
 * 不给时只按整条命令的退出码判——两种闸门的验收条数上限相同（`ACCEPTANCE_LIMITS`）。
 */
function hasAcceptance(stage: StageInput): boolean {
  const kind = entryKindOf(stage)
  return kind === 'gate' || kind === 'script-gate'
}

/**
 * 阶段单轮超时同理：脚本自带「超时」档位，且优先级更高（脚本 > 阶段 > 全局），
 * 阶段超时对脚本阶段永远不生效，留着就是一个看不见也不起作用的配置。
 */
function hasStageTimeout(stage: StageInput): boolean {
  return hasInstructions(stage)
}

/**
 * M55：只有「不派活」的自定义阶段才谈得上「轮到你」——内置阶段（待办 / 已阻塞 / 完成 / 取消）
 * 本来就不喊人（`normalizeStage` 恒归零），会派活的阶段由静默哨兵兜底。
 */
function canNotifyOnPark(stage: StageInput): boolean {
  const builtin = stage.builtin ?? null
  return builtin === null && (stage.entryMode === 'user' || stage.entryMode === 'none')
}

/**
 * M58 阶段最低档位的可选值：`quick` = 所有档都能进（缺省），`standard` / `full` 把快档任务挡在门外。
 *
 * 文案写清「谁能进」而不是「这个阶段多重要」：它只回答过滤，不描述阶段本身。
 */
const STAGE_TIER_CHOICES = [
  { value: 'quick', label: '所有任务（快档也进）' },
  { value: 'standard', label: 'standard 及以上（快档跳过）' },
  { value: 'full', label: '仅 full（只有人验收的单才进）' },
] as const

/** M58：内置阶段不参与档位过滤，所以不给它配最低档位。 */
function canSetTier(stage: StageInput): boolean {
  return (stage.builtin ?? null) === null
}

/**
 * M26 阶段单轮超时的可选值：`default` = 不写字段、用全局缺省（60 min）。
 * 只给常用档位——下限 5 min / 上限 4 h 由 `STAGE_TIMEOUT_LIMITS` 硬挡，界面上不让人手填毫秒。
 */
const STAGE_TIMEOUT_CHOICES = [
  { value: 'default', label: '默认（60 分钟）' },
  { value: String(10 * 60_000), label: '10 分钟' },
  { value: String(30 * 60_000), label: '30 分钟' },
  { value: String(60 * 60_000), label: '60 分钟' },
  { value: String(90 * 60_000), label: '90 分钟' },
  { value: String(120 * 60_000), label: '2 小时' },
  { value: String(180 * 60_000), label: '3 小时' },
] as const

/**
 * 派单的触发条件文案（M29）。命名按「谁触发」而不是「成功 / 失败」：
 * 执行器跑完与业务过了是两件事，混着叫会让人把「执行成功但评审没过」配到错的一行。
 */
const HANDOFF_GUARD_LABELS: Record<StageHandoffGuard, string> = {
  done: '跑完时',
  errored: '出错时',
  passed: '通过时',
  failed: '未通过时',
  manual: '人工拖动时',
}

/**
 * 本阶段能配哪些触发条件：判定阶段没有「跑完时」（跑完没结论不构成去向），
 * 不派活的阶段只有「人工拖动时」（没有 run，其余四行永远不触发）。
 */
function guardChoicesFor(stage: StageInput): Array<{ value: StageHandoffGuard; label: string }> {
  const kind = entryKindOf(stage)
  const guards: StageHandoffGuard[] =
    kind === 'gate' || kind === 'script-gate'
      ? ['passed', 'failed', 'errored', 'manual']
      : kind === 'agent' || kind === 'script'
        ? ['done', 'errored', 'manual']
        : ['manual']
  return guards.map((value) => ({ value, label: HANDOFF_GUARD_LABELS[value] }))
}

/**
 * 目标流程里第一个会派活的阶段（M53）：派单落到「待办」这类列上时卡片不会自己跑，
 * 所以新建 / 换目标工作流时优先选它；没有这样的阶段就返回 null（= 首阶段）。
 */
function landingStageIdOf(target: WorkflowWithStages | undefined): string | null {
  return (
    target?.stages.find((item) => item.entryMode === 'agent' || item.entryMode === 'script')?.id ??
    null
  )
}

/**
 * 新加的一行派单：触发条件按阶段类型取第一项，目标工作流取第一个候选。
 *
 * 上游保证：`guardChoicesFor` 对任何阶段都至少返回一项（含「人工拖动时」），
 * 「+ 派单」按钮在 `handoffWorkflows.length === 0` 时禁用、根本点不到，
 * 所以这里的 `first` / `target` 恒有值，不再兜底。
 */
function defaultHandoff(stage: StageInput, workflows: readonly WorkflowWithStages[]): StageHandoff {
  const first = guardChoicesFor(stage)[0]
  const target = workflows[0]
  return {
    on: first.value,
    workflowId: target.id,
    stageId: landingStageIdOf(target),
  }
}

/** 出口表每行的文案（M32）：名字按「谁触发」，缺省按内核补齐后的实际行为写。 */
const EXIT_ROW_META: Record<StageExitGuard, { label: string; fallback: string }> = {
  done: { label: '完成时', fallback: '默认（下一阶段）' },
  errored: { label: '出错时', fallback: '默认（停在这里等人）' },
  passed: { label: '通过时', fallback: '默认（下一阶段）' },
  failed: { label: '未通过时', fallback: '默认（停在这里等人）' },
}

/** 本阶段有哪几行出口：判定阶段没有「完成时」（跑完没结论不构成去向）。 */
function exitRowsFor(stage: StageInput): StageExitGuard[] {
  return stage.judge ? ['passed', 'failed', 'errored'] : ['done', 'errored']
}

function exitOf(stage: NormalizedStage, guard: StageExitGuard): StageExitInput | undefined {
  return stage.exits.find((exit) => exit.on === guard)
}

/**
 * 界面上不展示的字段，保存前一概归一——这些字段仍有消费者（派单在任务离开阶段时建新工单、
 * 子任务落点是派活落点、`agentId` 会参与智能体存在性校验），留着就是看不见的配置。
 * 「要干什么」只对派活有意义、且没有副作用，原文保留，切回智能体时还能用。
 *
 * M34：验收只属于闸门阶段（`judge` 非空）。执行阶段不渲染验收输入框，保存时归一成空数组，
 * 否则内核按「非闸门阶段配了验收」整份拒收。
 */
function pruneByEntryKind(stage: NormalizedStage): NormalizedStage {
  const kind = entryKindOf(stage)
  const isScript = kind === 'script' || kind === 'script-gate'
  if (kind === 'agent' || kind === 'script') {
    return {
      ...stage,
      // M40：脚本阶段不挂智能体，其余阶段不挂脚本（两者互斥）
      entryMode: isScript ? 'script' : 'agent',
      agentId: isScript ? null : stage.agentId,
      script: isScript ? cleanScript(stage.script) : null,
      judge: null,
      // 验收是闸门的判据清单：执行阶段不给自己判分
      acceptance: [],
      // M40：脚本没有提示词，也没有阶段超时（脚本自带超时且优先级更高）
      instructions: isScript ? '' : stage.instructions,
      runTimeoutMs: isScript ? null : (stage.runTimeoutMs ?? null),
      // 判定两侧的出口只有判定阶段才有，切回普通阶段要一并收掉，否则内核整份拒收
      exits: stage.exits.filter((exit) => exit.on === 'done' || exit.on === 'errored'),
    }
  }
  if (kind === 'gate' || kind === 'script-gate') {
    return {
      ...stage,
      entryMode: isScript ? 'script' : 'agent',
      agentId: isScript ? null : stage.agentId,
      script: isScript ? cleanScript(stage.script) : null,
      // M40：脚本闸门的两块看不见——要干什么（没有提示词）、阶段超时（脚本超时优先）。
      // 验收照常展示：脚本回执块里的 `checks[].acceptance` 与智能体闸门是同一份口径
      instructions: isScript ? '' : stage.instructions,
      acceptance: stage.acceptance,
      runTimeoutMs: isScript ? null : (stage.runTimeoutMs ?? null),
      // 判定阶段跑完不给结论就不算离开，done 这一支永远不触发
      exits: stage.exits.filter((exit) => exit.on !== 'done'),
      handoffs: (stage.handoffs ?? []).filter((handoff) => handoff.on !== 'done'),
      subtaskStageId: null,
      onChildrenSettled: null,
      spawnPolicy: null,
    }
  }
  return {
    id: stage.id,
    name: stage.name,
    entryMode: stage.entryMode,
    builtin: stage.builtin ?? null,
    agentId: null,
    // 不派活 / 不判定的阶段没有 run：出口表与判定者都清空，只留人工拖动派单
    exits: [],
    handoffs: (stage.handoffs ?? []).filter((handoff) => handoff.on === 'manual'),
    subtaskStageId: null,
    onChildrenSettled: null,
    spawnPolicy: null,
    instructions: stage.instructions,
    // M34：验收只对闸门有意义，不展示的类型一并归一掉
    acceptance: [],
    // M26：阶段超时同理
    runTimeoutMs: null,
    // M55：进入喊人只对人肉阶段有意义（这里就是人肉阶段的归一出口）
    notifyOnPark: stage.notifyOnPark ?? false,
    // M58：最低档位与「派不派活」无关，原样保留（档位只决定谁进得来）
    minTier: stage.minTier ?? 'quick',
    judge: null,
    // M40：不派活的阶段也不该留脚本
    script: null,
  }
}

/**
 * 保存前的归整：先按进入方式去掉看不见的字段，再按「终态不交接」清掉交接两块。
 *
 * 已完成 / 已取消的交接面板不展示，留着就是看不见的配置；内核也会直接以「不允许交接」拒收，
 * 与其让人对着弹窗里看不到的字段排查，不如在这里归一。
 */
function pruneStage(stage: NormalizedStage): NormalizedStage {
  const pruned = pruneByEntryKind(stage)
  if (!isTerminalStage(stage)) return pruned
  // 终态没有「离开」这回事：出口表与派单永远不触发，留着就是看不见的配置
  return { ...pruned, exits: [], handoffs: [] }
}

/** 下标型流转目标是否越界：越界说明它指向的阶段已被删掉 */
function outOfRange(index: number | null | undefined, count: number): boolean {
  return index != null && (index < 0 || index >= count)
}

/** 阶段上是否挂着已失效的出口目标（出口表里任一条 goto 指到已删阶段） */
function hasDanglingTarget(stage: NormalizedStage, count: number): boolean {
  return stage.exits.some((exit) => exit.do === 'goto' && outOfRange(exit.stageIndex, count))
}

/**
 * 下拉框的取值：引用的候选已被删（智能体 / 工作流 / 阶段不在视图里了）时按空值展示。
 *
 * 上游 Select 只认候选里的值，认不到就显示占位文案；这里显式回落成空串，
 * 触发器因此显示占位文案而不是一片空白。
 */
function picked(raw: string | null | undefined, values: readonly string[]): string {
  return raw != null && values.includes(raw) ? raw : ''
}

/**
 * 草稿级校验：只拦「必填没填」与「引用已失效」——这两类能就地指出位置，用户改一下就好。
 * 语义判定（自指、闸门形态、交接目标是否存在、内置阶段的锁定）仍归内核，这里不重写一遍规则。
 */
interface DraftErrors {
  /** 工作流名称 */
  name?: string
  /** 表格级：某阶段的流转目标悬空 */
  form?: string
  /** 出错字段所属阶段的下标：校验失败时自动展开它 */
  stageIndex?: number
  /** 该阶段的名称 */
  stageName?: string
}

function validateDraft(draft: DraftWorkflow, scriptRuntimes: readonly Runtime[]): DraftErrors {
  const scriptRuntimeIds = scriptRuntimes.map((runtime) => runtime.id)
  const errors: DraftErrors = {}
  if (draft.name.trim() === '') errors.name = '工作流名称必填'
  const count = draft.stages.length

  // 内置阶段的名称由系统锁定（输入框只读），空名只可能出现在自己添加的阶段上
  const unnamed = draft.stages.findIndex((stage) => stage.name.trim() === '')
  if (unnamed >= 0) return { ...errors, stageIndex: unnamed, stageName: '阶段名称必填' }

  const dangling = draft.stages.findIndex((stage) => hasDanglingTarget(stage, count))
  if (dangling >= 0) {
    // 「阶段名称必填」的检查在前：走到这里时所有阶段名都已非空，不需要再兜一个「阶段N」
    const label = draft.stages[dangling].name.trim()
    return {
      ...errors,
      stageIndex: dangling,
      form: `「${label}」的流转目标已不在阶段列表里，请重新选择`,
    }
  }

  // M40：脚本阶段的运行时是必填引用。没选 / 所选运行时已停用或被删，都就地指出，
  // 别等到协议层甩一句 `input.stages[N].script.runtimeId必填`
  const badScript = draft.stages.findIndex((stage) => {
    if (stage.entryMode !== 'script') return false
    const id = stage.script?.runtimeId ?? ''
    return id === '' || !scriptRuntimeIds.includes(id)
  })
  if (badScript >= 0) {
    const label = draft.stages[badScript].name.trim()
    const id = draft.stages[badScript].script?.runtimeId ?? ''
    return {
      ...errors,
      stageIndex: badScript,
      form:
        id === ''
          ? `「${label}」选了执行脚本但还没选运行时：先到「运行时」页新建一条（执行器选「通用命令」，命令填 pnpm 这类），再回来选它`
          : `「${label}」的脚本运行时已停用或被删除，请重新选择`,
    }
  }

  // 命令不在阶段上，唯一来源是运行时连接：引用通过但那条连接自己没有命令（手工改库 /
  // 老数据）时，脚本连可执行文件都解析不出来，保存前一并指出
  // 命中第一条「运行时存在但没有命令」的脚本阶段；名字就地取到，免得到时候再查一次（那次必中）
  let noCommand = -1
  let noCommandRuntimeName = ''
  draft.stages.forEach((stage, index) => {
    if (noCommand >= 0 || stage.entryMode !== 'script') return
    const runtime = scriptRuntimes.find((item) => item.id === stage.script?.runtimeId)
    if (runtime !== undefined && runtime.command.trim() === '') {
      noCommand = index
      noCommandRuntimeName = runtime.name
    }
  })
  if (noCommand >= 0) {
    const label = draft.stages[noCommand].name.trim()
    return {
      ...errors,
      stageIndex: noCommand,
      form: `「${label}」的脚本运行时「${noCommandRuntimeName}」没有命令：命令只来自运行时，先到「运行时」页把它补上`,
    }
  }
  return errors
}

/**
 * 既有工作流 → 草稿：流转目标按 id 还原成下标，再补出内置阶段并排成规范顺序。
 *
 * `builtin` 键原样回传：内核据此锁名、锁位（老数据里没有这个键时由 `withBuiltinStages`
 * 按内置名认领或补出）。
 */
function toDraft(workflow: WorkflowWithStages | null): WorkflowInput {
  if (!workflow) {
    return {
      name: '',
      description: '',
      stages: withBuiltinStages([]),
    }
  }
  const stages = workflow.stages.map((s) => {
    // M32：出口表按 id 还原成下标；指不到的阶段按 null（保存前的悬空目标校验会就地指出）
    // 视图里 exits 缺失（半迁移 / 老库）时按「没配」处理，不让一条脏行把弹窗打挂
    const source = s.exits ?? {}
    const exits: StageExitInput[] = STAGE_EXIT_GUARDS.flatMap<StageExitInput>((guard) => {
      const exit = source[guard]
      if (exit === undefined) return []
      if (exit.do !== 'goto') return [{ on: guard, do: exit.do }]
      const index = indexOfId(workflow, exit.stageId)
      return [{ on: guard, do: 'goto' as const, stageIndex: index >= 0 ? index : null }]
    })
    return {
      // 回传既有阶段 id：更新时保留历史（否则每次保存都会重建阶段）
      id: s.id,
      name: s.name,
      entryMode: s.entryMode,
      builtin: s.builtin ?? null,
      agentId: s.agentId,
      // M40：脚本配置原样带回。少了这一行，编辑既有脚本阶段时脚本块整块不渲染，
      // 保存又会以「设为执行脚本时必须填写命令」被内核整份拒收
      script: s.script ?? null,
      exits,
      handoffs: s.handoffs,
      subtaskStageId: s.subtaskStageId ?? null,
      onChildrenSettled: s.onChildrenSettled ?? null,
      spawnPolicy: s.spawnPolicy ?? null,
      instructions: s.instructions ?? '',
      acceptance: s.acceptance ?? [],
      // M26：阶段超时原样带回（null = 用全局缺省）
      runTimeoutMs: s.runTimeoutMs ?? null,
      // M55：进入喊人原样带回（缺省 false）
      notifyOnPark: s.notifyOnPark ?? false,
      // M58：最低档位原样带回（缺省 quick）
      minTier: s.minTier ?? 'quick',
      judge: s.judge === null ? null : { maxFails: s.judge.maxFails },
    }
  })
  return {
    name: workflow.name,
    description: workflow.description,
    stages: withBuiltinStages(stages),
  }
}

/** 阶段重排的结果：重排后的阶段与新的选中下标 */
export interface StageMove {
  stages: NormalizedStage[]
  selected: number
}

/**
 * 把第 i 个阶段挪到第 j 个下标（拖动落点 / 抓手 ↑↓ 共用）：目标下标存在 stages 里，
 * 重排时必须同步重映射，否则流转目标（完成 / 出错 / 闸门两侧）会指错阶段。
 *
 * 选中跟随被移动的那一项；被让位的阶段若正展开，选中也换到它新的下标。
 *
 * 原地不动 / 越界（首行再上移、末行再下移）时原样返回；抽成纯函数后，
 * 单测可以直接用越界下标覆盖这一支。
 *
 * 内置阶段不由这里管：界面上不给它们拖动与 ↑↓，位置由内核按类别归一。
 */
export function moveStageToIndex(
  stages: readonly NormalizedStage[],
  selected: number,
  i: number,
  j: number,
): StageMove {
  if (i === j || i < 0 || j < 0 || i >= stages.length || j >= stages.length) {
    return { stages: [...stages], selected }
  }
  /** 下标重映射：被移动的那一项落到位，被跨过的整体让开一格，其余不动 */
  const shift = (idx: number): number => {
    if (idx === i) return j
    // 往下挪：被跨过的整体前移一格
    if (i < j) return idx > i && idx <= j ? idx - 1 : idx
    // 往上挪：被跨过的整体后移一格
    return idx >= j && idx < i ? idx + 1 : idx
  }
  /** 流转目标可能没配（null） */
  const remap = (idx: number | null | undefined): number | null => (idx == null ? null : shift(idx))
  // M32：出口表的 goto 也是下标，重排必须同步重映射，否则流转会把任务送错阶段
  const next = stages.map((s) => ({
    ...s,
    exits: s.exits.map((exit) =>
      exit.do === 'goto' ? { ...exit, stageIndex: remap(exit.stageIndex) } : exit,
    ),
  }))
  const [moved] = next.splice(i, 1)
  next.splice(j, 0, moved)
  return { stages: next, selected: shift(selected) }
}

function WorkflowIcon({ className }: { className?: string }): ReactElement {
  return (
    <svg
      width="14"
      height="14"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={1.8}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      className={className}
    >
      <circle cx="6" cy="6" r="2.2" />
      <circle cx="6" cy="18" r="2.2" />
      <circle cx="18" cy="12" r="2.2" />
      <path d="M6 8.2v7.6" />
      <path d="M8.2 6h3.3a3.9 3.9 0 0 1 4.3 3.9" />
    </svg>
  )
}

/**
 * 工作流编辑器：左侧阶段序列，右侧只展开**当前选中的那一个阶段**。
 *
 * 阶段多的时候一屏铺满所有详情既读不下也改不动，所以详情按选中收敛；
 * 拖动行（或抓手上的 ↑ / ↓）重排、删除作用在选中阶段上，保存仍提交整份定义（阶段 id 稳定）。
 * 每个阶段都能写「要干什么」：这段文字会拼进进入该阶段的任务提示词交给智能体。
 *
 * M18：阶段序列恒含四个内置阶段（待办 / 已阻塞 / 已完成 / 已取消）。它们的名称、位置与
 * 类别由系统锁定——名称只读、不给删除、不给拖动；其余字段照常可编辑。自己添加的阶段只能
 * 在用户区块里（待办之后、已阻塞之前）增删与排序。
 */
export function WorkflowEditor({
  workflow,
  initial,
  onSave,
  onCancel,
}: WorkflowEditorProps): ReactElement {
  const [draft, setDraft] = useState<DraftWorkflow>(() => {
    const seed = initial ?? toDraft(workflow)
    // 预填草稿（模板）与既有工作流都过一遍规范形态：内置阶段补齐、顺序与下标一致
    return { ...seed, stages: withBuiltinStages(seed.stages) }
  })
  const [saving, setSaving] = useState(false)
  /** 校验结果：字段级错误与「目标悬空」这类表格级文案 */
  const [errors, setErrors] = useState<DraftErrors>({})
  /** 保存被宿主拒绝时的原因：就展示在按钮上方，草稿保持原样 */
  const [submitError, setSubmitError] = useState<string | null>(null)
  /** 右侧展开的阶段下标；删除 / 新增后由对应 handler 修正 */
  const [selected, setSelected] = useState(() => firstUserStageIndex(draft.stages))
  // 阶段绑定的智能体清单：自己订阅视图，不再由页面传入
  const agents = useKernelView('agents.all') ?? []
  // 阶段脚本的连接候选：只列已启用的命令执行器（内核不校验 executorKey，界面替人挡一层）
  const runtimes = useKernelView('runtimes.all') ?? []
  const commandRuntimes = runtimes.filter(
    (runtime) => runtime.enabled && runtime.executorKey === 'command',
  )
  // 交接目标候选：全部工作流里排除当前工作流（内核保存时还会再校验一次）
  const workflows = useKernelView('workflows.all') ?? []
  const handoffWorkflows = workflows.filter((item) => item.id !== workflow?.id)
  /** 交接目标阶段的候选：只取目标工作流自己的阶段 */
  const stagesOfWorkflow = (workflowId: string): WorkflowStage[] =>
    workflows.find((item) => item.id === workflowId)?.stages ?? []

  const patchStage = (i: number, patch: Partial<StageInput>): void =>
    setDraft((d) => ({ ...d, stages: d.stages.map((s, k) => (k === i ? { ...s, ...patch } : s)) }))

  /** 改脚本配置：合并规则在纯函数里（`script` 缺失时补默认），这里只落到草稿 */
  const patchScript = (i: number, patch: Partial<StageScript>): void =>
    patchStage(i, { script: applyScriptPatch(draft.stages[i]?.script, patch) })

  /** 切到「执行脚本」：清掉智能体、按需补一份默认脚本配置（保留已填的） */
  const toScript = (i: number, gated: boolean): void => {
    const stage = draft.stages[i]
    patchStage(i, {
      entryMode: 'script',
      agentId: null,
      judge: gated ? { maxFails: 3 } : null,
      script: stage?.script ?? defaultScript(commandRuntimes[0]?.id ?? ''),
    })
  }

  /** 改派单清单：按行下标替换 / 删除，列表整体回写（派单没有下标型引用，不必重映射） */
  const patchHandoffs = (i: number, next: readonly StageHandoff[]): void =>
    patchStage(i, { handoffs: [...next] })

  /** 出口表的一行：`default` = 收回这一条，由内核保存时按阶段顺序补缺省 */
  const setExit = (i: number, guard: StageExitGuard, value: string): void => {
    const others = draft.stages[i].exits.filter((exit) => exit.on !== guard)
    if (value === 'default') {
      patchStage(i, { exits: others })
      return
    }
    if (value === 'goto') {
      patchStage(i, { exits: [...others, { on: guard, do: 'goto', stageIndex: null }] })
      return
    }
    patchStage(i, { exits: [...others, { on: guard, do: value as 'await' | 'close' }] })
  }

  /** 出口表的目标阶段（下标）：下拉里只有具体阶段，没有空值项，「清空」走 setExit 的 default 选项 */
  const setExitTarget = (i: number, guard: StageExitGuard, value: string): void => {
    const exits = draft.stages[i].exits.map((exit) =>
      exit.on === guard ? { ...exit, do: 'goto' as const, stageIndex: Number(value) } : exit,
    )
    patchStage(i, { exits })
  }

  /** 新阶段落在用户区块末尾（「已阻塞」之前）并直接展开它 */
  const addStage = (): void => {
    const inserted = insertUserStage(draft.stages, emptyStage(nextUserStageName(draft.stages)))
    setDraft((d) => ({ ...d, stages: inserted.stages }))
    setSelected(inserted.index)
  }

  /**
   * 删除一个自己添加的阶段：下标重映射（指向被删阶段的目标清空、后面的整体前移）在纯函数
   * `dropStageIndexes` 里，与保存前的「别处已删掉」过滤共用同一套规则。
   */
  const removeStage = (i: number): void =>
    setDraft((d) => ({ ...d, stages: dropStageIndexes(d.stages, [i]) }))

  /** 删除当前选中阶段：删完把选中落到相邻的一个 */
  const removeSelected = (): void => {
    const i = Math.min(selected, draft.stages.length - 1)
    removeStage(i)
    setSelected(Math.max(0, Math.min(i, draft.stages.length - 2)))
  }

  /** 阶段重排的唯一出口：重排规则在纯函数里，这里只把结果落到草稿与选中项上 */
  const applyStageMove = (i: number, j: number): void => {
    const next = moveStageToIndex(draft.stages, selected, i, j)
    setDraft((d) => ({ ...d, stages: next.stages }))
    setSelected(next.selected)
  }

  /**
   * 拖动的落点只是「第几行」：下标解析交给纯函数，组件不自己算重映射。
   * 阶段可能是新建的（还没有 id），所以行标识用 id 兜底成位置键；
   * 键已经查不到（拖动途中清单被换过）时下标是 -1，由 `moveStageToIndex` 原样退回。
   */
  const stageKeys = draft.stages.map((s, i) => s.id ?? `new-${i}`)
  const drag = useRowDrag((fromKey, toKey) => {
    applyStageMove(stageKeys.indexOf(fromKey), stageKeys.indexOf(toKey))
  })

  /**
   * 抓手上的 ↑ / ↓：一次挪一格，与拖动共用同一个落点函数（越界在纯函数里挡）。
   */
  const moveStage = (i: number, dir: -1 | 1): void => {
    applyStageMove(i, i + dir)
  }

  /**
   * 保存：先就地校验（必填 / 悬空目标），再把 trim 过的草稿交给父级。
   *
   * 提交的是**整份阶段定义**（含四个内置阶段与它们的 `builtin` 键、既有 id）：内核据此认出
   * 内置阶段并锁名锁位，自己添加的阶段按 id 差量更新。
   *
   * 父级可能 rethrow（宿主拒收、桥接断开）：必须在这里 catch，否则 async 事件处理器
   * 只会产生一个无人接的拒绝 —— 界面上就是「点了保存什么都没发生」。
   * 失败时草稿原样留着，方便改完再提交。
   */
  const save = async (ev: React.FormEvent): Promise<void> => {
    ev.preventDefault()
    setSubmitError(null)
    const input: DraftWorkflow = {
      ...draft,
      name: draft.name.trim(),
      stages: draft.stages.map((stage) => ({
        ...pruneStage(stage),
        name: stage.name.trim(),
        builtin: stage.builtin ?? null,
      })),
    }
    const next = validateDraft(input, commandRuntimes)
    setErrors(next)
    if (Object.keys(next).length > 0) {
      // 出错的阶段要顺手展开，不然提示藏在看不见的右侧面板里
      if (next.stageIndex !== undefined) setSelected(next.stageIndex)
      return
    }

    setSaving(true)
    try {
      await onSave(input)
    } catch (e) {
      setSubmitError(`保存失败：${errMsg(e)}`)
    } finally {
      setSaving(false)
    }
  }

  /** 改了哪个字段就撤掉对应的红字：不必等到下一次提交 */
  const clearError = (key: keyof DraftErrors): void =>
    setErrors((prev) => {
      const next = { ...prev }
      delete next[key]
      return next
    })

  const targetOptions = draft.stages.map((s, i) => ({ i, name: s.name || `阶段${i + 1}` }))
  const index = Math.min(selected, draft.stages.length - 1)
  const stage = draft.stages[index]
  /** 当前阶段脚本（可能为空）；取出成 const 后，闭包里的 `script` 收窄一直有效 */
  const script = stage.script
  /** 当前阶段的派单清单：缺字段（老数据）按空数组，后续不再逐处兜底 */
  const handoffs = stage.handoffs ?? []
  /** 编辑器上的类别（未开始 / 进行中 / 已完成 / 已关闭）与它的配色 */
  const kindMeta = STAGE_KIND_META[stageKindOf(stage)]
  /** 内置阶段：名称 / 位置 / 类别由系统锁定，其它字段照常可编辑 */
  const builtin = stage.builtin != null
  /** 用户区块边界：新增、上移、下移、删除都只在这个区间里发生 */
  const range = userStageRange(draft.stages)
  /** 各下拉框的候选值：取值不在候选里时按空值展示（引用的对象已被删） */
  const targetValues = targetOptions.map((t) => String(t.i))
  const agentIds = agents.map((a) => a.id)
  const commandRuntimeIds = commandRuntimes.map((runtime) => runtime.id)
  /**
   * 所选脚本运行时的命令（只读展示）：阶段没有命令字段，脚本跑的就是运行时上的这一条，
   * 界面得把它写出来，否则「选了运行时」看不出到底会执行什么。
   */
  const scriptRuntimeCommand = ((): string => {
    const id = stage.script?.runtimeId ?? ''
    return (commandRuntimes.find((runtime) => runtime.id === id)?.command ?? '').trim()
  })()
  const handoffWorkflowIds = handoffWorkflows.map((w) => w.id)
  /**
   * 脚本块的刷新代号（M49）：`ScriptLinesField` 本地保留原文、只认首次 `initial`，
   * 整套复制配置后要让它重新挂载，否则输入框里还是旧参数。
   */
  const [scriptRevision, setScriptRevision] = useState(0)
  /**
   * 可复制的脚本来源（M49）：同一份草稿里其它已有步骤的脚本阶段。
   *
   * 只解决「同一套闸门命令在多个阶段各抄一遍」的重复；跨工作流复用留给以后的脚本实体。
   */
  const copySources = draft.stages
    .map((item, at) => ({ item, at }))
    .filter(
      (entry): entry is { item: NormalizedStage & { script: StageScript }; at: number } =>
        entry.at !== index &&
        entry.item.entryMode === 'script' &&
        (entry.item.script?.steps.length ?? 0) > 0,
    )
    .map(({ item, at }) => ({
      index: at,
      name: item.name.trim() === '' ? `阶段${at + 1}` : item.name.trim(),
      script: item.script,
    }))
  /** 复制脚本配置：步骤 / 目录 / 环境变量 / 超时 / 跑法整套拿过来，连接在不改变时保留（避免引用不存在的运行时）。 */
  const copyScriptFrom = (source: StageScript): void => {
    patchScript(index, {
      ...(commandRuntimeIds.includes(source.runtimeId) ? { runtimeId: source.runtimeId } : {}),
      steps: source.steps.map((step) => ({
        label: step.label,
        args: [...step.args],
        ...(step.acceptance === undefined ? {} : { acceptance: step.acceptance }),
      })),
      cwd: source.cwd,
      env: { ...source.env },
      timeoutMs: source.timeoutMs,
      runAll: source.runAll ?? true,
    })
    setScriptRevision((n) => n + 1)
  }
  const guardChoices = guardChoicesFor(stage)
  const subtaskStageIds = draft.stages.flatMap((s) => (s.id === undefined ? [] : [s.id]))
  /** 当前展开阶段的序号文案（aria-label 用，与阶段列表一致是 1 基） */
  const n = index + 1
  /** 当前阶段的进入方式：脚本两种类型（执行 / 闸门）共用一个口径 */
  const entryKind = entryKindOf(stage)
  /** 该阶段的字段级错误只在它被展开时展示（错误面板与字段同屏才有意义） */
  const stageErrors = errors.stageIndex === index ? errors : null
  /** 已填的验收条目（丢掉空行）：按 1 基序号展示，与提示词里给判定者的编号同口径 */
  const acceptanceItems = (stage.acceptance ?? [])
    .map((item) => item.trim())
    .filter((item) => item !== '')

  return (
    <form className="flex flex-col gap-5" onSubmit={save}>
      <div className="flex items-center gap-2">
        <WorkflowIcon className="text-brand" />
        <div className="flex flex-col">
          <h3 className="text-base font-medium text-foreground">工作流定义</h3>
        </div>
      </div>

      <div className="flex flex-wrap items-end gap-3">
        <Field label="名称" className="w-56" required error={errors.name}>
          <Input
            aria-label="工作流名称"
            value={draft.name}
            onChange={(e) => {
              clearError('name')
              setDraft((d) => ({ ...d, name: e.target.value }))
            }}
          />
        </Field>
        <Field label="描述" className="min-w-0 flex-1">
          <Input
            aria-label="工作流描述"
            value={draft.description ?? ''}
            onChange={(e) => setDraft((d) => ({ ...d, description: e.target.value }))}
          />
        </Field>
      </div>

      <div className="grid gap-4 md:grid-cols-[200px_minmax(0,1fr)]">
        {/* 左：阶段序列（抓手 + 序号 + 类别圆点 + 名字，点一条换右侧详情；拖动行重排） */}
        <div className="flex min-w-0 flex-col gap-2">
          <span className="text-xs font-medium text-faint-foreground">阶段</span>
          <ul className="flex flex-col gap-1" aria-label="阶段列表">
            {draft.stages.map((s, i) => {
              const isActive = i === index
              /** 内置阶段不给排序入口：位置由系统按类别排定，拖动也接不了落点 */
              const movable = s.builtin == null
              const key = stageKeys[i]
              return (
                <li
                  key={key}
                  {...(movable ? drag.rowProps(key) : {})}
                  className={cn(
                    'group flex items-center gap-1 rounded-lg transition-colors duration-150',
                    drag.draggingId === key ? 'opacity-40' : undefined,
                    // 落点只换底色不加边框：拖动过程中行高不能变，否则整份列表会跳
                    drag.overId === key && 'bg-primary/[0.08]',
                  )}
                >
                  <button
                    type="button"
                    aria-label={`阶段${i + 1}`}
                    aria-current={isActive ? 'true' : undefined}
                    className={cn(
                      'flex min-w-0 flex-1 items-center gap-2 rounded-lg px-2 py-1.5 text-left text-sm transition-colors duration-150 outline-none',
                      'focus-visible:ring-2 focus-visible:ring-ring/60',
                      isActive
                        ? 'bg-primary/15 text-foreground'
                        : 'text-muted-foreground hover:bg-accent hover:text-foreground',
                    )}
                    onClick={() => setSelected(i)}
                  >
                    <span
                      className={cn(
                        'grid size-5 shrink-0 place-items-center rounded-md text-xs font-medium',
                        isActive ? 'bg-primary/25 text-brand' : 'bg-accent text-faint-foreground',
                      )}
                    >
                      {i + 1}
                    </span>
                    <span
                      className={cn(
                        'size-1.5 shrink-0 rounded-full',
                        STAGE_KIND_META[stageKindOf(s)].dot,
                      )}
                      aria-hidden="true"
                    />
                    <span className="truncate">{s.name || `阶段${i + 1}`}</span>
                  </button>

                  {/* 抓手：鼠标按住行任意位置即可拖；键盘用户聚焦抓手按 ↑ / ↓ 挪一格。
                      内置阶段没有抓手（位置锁定），首尾用户阶段各自只能单向移动。 */}
                  {movable && (
                    <SortHandle
                      label={`拖动排序：阶段${i + 1}`}
                      onMoveUp={i > range.start ? () => moveStage(i, -1) : undefined}
                      onMoveDown={i < range.end - 1 ? () => moveStage(i, 1) : undefined}
                      className={cn(
                        'transition-opacity duration-150',
                        'opacity-0 group-focus-within:opacity-100 group-hover:opacity-100',
                        isActive && 'opacity-100',
                      )}
                    />
                  )}
                </li>
              )
            })}
          </ul>
          <Button type="button" variant="secondary" size="sm" onClick={addStage}>
            添加阶段
          </Button>
        </div>

        {/* 右：只展示选中的那个阶段 */}
        <div className="rounded-xl border border-border bg-card p-3">
          <div className="flex items-end gap-3">
            <span className="grid size-6 shrink-0 place-items-center rounded-lg bg-primary/15 text-xs font-medium text-brand">
              {n}
            </span>
            <Field label="名称" className="min-w-0 flex-1" required error={stageErrors?.stageName}>
              <Input
                aria-label={`阶段${n}名称`}
                value={stage.name}
                // 内置阶段的名称由系统锁定：只读（不是 disabled——值仍要能读、能聚焦、能被读屏取到）
                readOnly={builtin}
                aria-readonly={builtin ? true : undefined}
                onChange={(e) => {
                  clearError('stageName')
                  patchStage(index, { name: e.target.value })
                }}
              />
            </Field>
            <span
              className={cn(
                'mb-1.5 rounded-sm px-1.5 py-0.5 text-xs',
                kindMeta.chip,
                kindMeta.text,
              )}
            >
              {kindMeta.label}
            </span>
            {builtin && (
              <span className="mb-1.5 rounded-sm bg-accent px-1.5 py-0.5 text-xs text-muted-foreground">
                内置
              </span>
            )}
            {!builtin && (
              <Button type="button" variant="quiet-destructive" size="sm" onClick={removeSelected}>
                删除
              </Button>
            )}
          </div>

          <div className="mt-3 flex flex-wrap items-end gap-2">
            {/* 宽度按最长的类型文案（「智能体闸门」）留够：窄一档就会被 line-clamp 截掉 */}
            <Field label="类型" className="w-44">
              <Select
                value={entryKindOf(stage)}
                onValueChange={(v) => {
                  // 切到判定：自动交给智能体并给出默认护栏；切走则清掉判定者
                  if (v === 'gate') {
                    patchStage(index, {
                      entryMode: 'agent',
                      judge: { maxFails: 3 },
                      script: null,
                    })
                    return
                  }
                  // M40：脚本两种（判定 / 不判定）共用同一套脚本配置
                  if (v === 'script' || v === 'script-gate') {
                    toScript(index, v === 'script-gate')
                    return
                  }
                  patchStage(index, { entryMode: v as EntryMode, judge: null, script: null })
                }}
              >
                <SelectTrigger aria-label={`阶段${n}类型`} className="w-full">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="none">不交接</SelectItem>
                  <SelectItem value="agent">智能体</SelectItem>
                  <SelectItem value="script">执行脚本</SelectItem>
                  <SelectItem value="gate">智能体闸门</SelectItem>
                  <SelectItem value="script-gate">脚本闸门</SelectItem>
                  <SelectItem value="user">交给用户</SelectItem>
                </SelectContent>
              </Select>
            </Field>
            {stage.entryMode === 'agent' && (
              <Field label="智能体" className="min-w-0 flex-1">
                <Select
                  value={picked(stage.agentId, agentIds)}
                  onValueChange={(v) => patchStage(index, { agentId: v || null })}
                >
                  <SelectTrigger aria-label={`阶段${n}智能体`} className="w-full">
                    <SelectValue placeholder="选择" />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="">选择</SelectItem>
                    {agents.map((a) => (
                      <SelectItem key={a.id} value={a.id}>
                        {a.name}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </Field>
            )}
            {stage.entryMode === 'script' && script && (
              <div className="mt-3 flex w-full flex-col gap-2 rounded-md border border-border p-3">
                {/* 没有命令运行时 = 这个阶段类型暂时配不上：说清怎么补，别只留一个空下拉 */}
                {commandRuntimes.length === 0 && (
                  <p className="text-xs text-warning">
                    还没有「通用命令」运行时：到「运行时」页新建一条（执行器选「通用命令」），再回来选。
                  </p>
                )}
                {/* 命令不在阶段上：选了运行时就用这条运行时的命令，界面只把它读出来给人看 */}
                <div className="flex flex-wrap items-start gap-2">
                  <Field label="运行时" className="w-44">
                    <Select
                      value={picked(script.runtimeId, commandRuntimeIds)}
                      onValueChange={(v) => patchScript(index, { runtimeId: v })}
                    >
                      <SelectTrigger aria-label={`阶段${n}脚本运行时`} className="w-full">
                        <SelectValue placeholder="选择" />
                      </SelectTrigger>
                      <SelectContent>
                        {commandRuntimes.map((runtime) => (
                          <SelectItem key={runtime.id} value={runtime.id}>
                            {runtime.name}
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  </Field>
                </div>
                {/* 命令只读展示：整行铺开而不是塞进 176px 的列里，长路径也读得全 */}
                <p className="text-xs text-faint-foreground">
                  {!commandRuntimeIds.includes(script.runtimeId)
                    ? '先选一条命令运行时。'
                    : scriptRuntimeCommand === ''
                      ? '所选运行时没有命令，到「运行时」页补上。'
                      : `命令：${scriptRuntimeCommand}（用运行时上的那条）`}
                </p>
                {/* M49：从别的脚本阶段复制一份配置过来——同一套闸门命令不必手抄第三遍 */}
                {copySources.length > 0 && (
                  <Field label="复制自" className="w-44">
                    <Select
                      value=""
                      onValueChange={(v) => copyScriptFrom(copySources[Number(v)].script)}
                    >
                      <SelectTrigger aria-label={`阶段${n}复制脚本配置`} className="w-full">
                        <SelectValue placeholder="从其它阶段复制" />
                      </SelectTrigger>
                      <SelectContent>
                        {copySources.map((source, position) => (
                          <SelectItem key={source.index} value={String(position)}>
                            {source.name}
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  </Field>
                )}
                {/* M42：步骤列表——同一条连接上的多组 argv，一步一条证据 */}
                <div className="flex flex-col gap-2 border-t border-border pt-2">
                  <div className="flex items-center justify-between gap-2">
                    <p className="text-xs text-muted-foreground">
                      步骤（按顺序执行，退出码即证据）
                    </p>
                    <Button
                      type="button"
                      variant="quiet"
                      size="sm"
                      aria-label={`阶段${n}添加步骤`}
                      disabled={script.steps.length >= SCRIPT_MAX_STEPS}
                      onClick={() => patchScript(index, { steps: addStep(script.steps) })}
                    >
                      添加步骤
                    </Button>
                  </div>
                  {script.steps.map((step, at) => (
                    <div
                      key={`step-${stage.id ?? index}-${at}-${scriptRevision}`}
                      className="flex flex-col gap-2 rounded-md border border-border p-2"
                    >
                      <div className="flex flex-wrap items-end gap-2">
                        <Field label={`步骤 ${at + 1}`} className="min-w-0 flex-1">
                          <Input
                            aria-label={`阶段${n}步骤${at + 1}标签`}
                            value={step.label}
                            placeholder="这一步证明什么（留空 = 用命令 + 参数）"
                            onChange={(event) =>
                              patchScript(index, {
                                steps: patchStep(script.steps, at, {
                                  label: event.target.value,
                                }),
                              })
                            }
                          />
                        </Field>
                        {/* 验收序号只在脚本闸门上有消费者：把这条证据钉到某条验收上 */}
                        {entryKind === 'script-gate' && (
                          <Field label="对应验收" className="w-40">
                            <Select
                              value={step.acceptance == null ? 'none' : String(step.acceptance)}
                              onValueChange={(v) =>
                                patchScript(index, {
                                  steps: patchStep(script.steps, at, {
                                    acceptance: v === 'none' ? undefined : Number(v),
                                  }),
                                })
                              }
                            >
                              <SelectTrigger
                                aria-label={`阶段${n}步骤${at + 1}验收`}
                                className="w-full"
                              >
                                <SelectValue />
                              </SelectTrigger>
                              <SelectContent>
                                <SelectItem value="none">不与验收挂钩</SelectItem>
                                {acceptanceItems.map((_, order) => (
                                  <SelectItem key={order} value={String(order + 1)}>
                                    {`第 ${order + 1} 条`}
                                  </SelectItem>
                                ))}
                              </SelectContent>
                            </Select>
                          </Field>
                        )}
                        <Button
                          type="button"
                          variant="quiet"
                          size="sm"
                          aria-label={`阶段${n}删除步骤${at + 1}`}
                          disabled={script.steps.length <= 1}
                          onClick={() =>
                            patchScript(index, { steps: removeStep(script.steps, at) })
                          }
                        >
                          删除
                        </Button>
                      </div>
                      <ScriptLinesField
                        key={`args-${stage.id ?? index}-${at}-${scriptRevision}`}
                        label={`阶段${n}步骤${at + 1}参数`}
                        rows={2}
                        placeholder={'check\n--reporter=dot'}
                        initial={formatArgLines(step.args)}
                        parse={(text) => parseArgLines(text)}
                        onCommit={(parsed) =>
                          patchScript(index, {
                            steps: patchStep(script.steps, at, {
                              args: parsed as readonly string[],
                            }),
                          })
                        }
                      />
                    </div>
                  ))}
                  <Field label="跑法" className="w-52">
                    <Select
                      value={script.runAll === false ? 'stop' : 'all'}
                      onValueChange={(v) => patchScript(index, { runAll: v === 'all' })}
                    >
                      <SelectTrigger aria-label={`阶段${n}脚本跑法`} className="w-full">
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        <SelectItem value="all">全部跑完再判（证据全）</SelectItem>
                        <SelectItem value="stop">首个失败即停（省时间）</SelectItem>
                      </SelectContent>
                    </Select>
                  </Field>
                </div>
                <div className="flex flex-wrap items-end gap-2">
                  <Field label="工作目录" className="min-w-0 flex-1">
                    <Input
                      aria-label={`阶段${n}脚本工作目录`}
                      value={script.cwd ?? ''}
                      placeholder="留空 = 工作区文件夹"
                      onChange={(event) =>
                        patchScript(index, { cwd: event.target.value.trim() || null })
                      }
                    />
                  </Field>
                  <Field label="超时" className="w-36">
                    <Select
                      value={String(script.timeoutMs ?? SCRIPT_TIMEOUT_CHOICES[1].value)}
                      onValueChange={(v) => patchScript(index, { timeoutMs: Number(v) })}
                    >
                      <SelectTrigger aria-label={`阶段${n}脚本超时`} className="w-full">
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        {SCRIPT_TIMEOUT_CHOICES.map((choice) => (
                          <SelectItem key={choice.value} value={choice.value}>
                            {choice.label}
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  </Field>
                </div>
                <Field label="环境变量（一行一个 KEY=VALUE）">
                  <ScriptLinesField
                    key={`env-${stage.id ?? index}-${scriptRevision}`}
                    label={`阶段${n}脚本环境变量`}
                    rows={2}
                    placeholder="CI=1"
                    initial={formatEnvLines(script.env)}
                    parse={(text) => parseEnvLines(text)}
                    onCommit={(parsed) =>
                      patchScript(index, { env: parsed as Record<string, string> })
                    }
                  />
                </Field>
                <p className="text-xs text-faint-foreground">{SCRIPT_BLOCK_HINT}</p>
              </div>
            )}
          </div>

          {/* M58：最低档位——它与「派不派活」无关，所以放在 hasFlowDetail 分支之外：
              人肉阶段（none / user）同样要能配（模板给它们标 full） */}
          {canSetTier(stage) && (
            <Field label="最低档位" className="mt-3 w-56">
              <Select
                value={stage.minTier ?? 'quick'}
                onValueChange={(v) => patchStage(index, { minTier: v as WorkflowTier })}
              >
                <SelectTrigger aria-label={`阶段${n}最低档位`} className="w-full">
                  <SelectValue placeholder="所有任务" />
                </SelectTrigger>
                <SelectContent>
                  {STAGE_TIER_CHOICES.map((choice) => (
                    <SelectItem key={choice.value} value={choice.value}>
                      {choice.label}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </Field>
          )}

          {!hasFlowDetail(stage) ? (
            <p className="mt-3 text-xs text-faint-foreground">
              {stage.entryMode === 'user'
                ? '交给用户：进到本阶段就停下等人处理。'
                : '不交接：不派活，由你在看板上拖到下一阶段。'}
            </p>
          ) : (
            <>
              {/* M32：出口表——每个触发条件一条主去向；缺省由内核保存时补齐，界面上写明缺省是什么 */}
              <div className="mt-3 flex flex-col gap-2">
                <p className="text-xs text-muted-foreground">出口</p>
                {exitRowsFor(stage).map((guard) => {
                  const exit = exitOf(stage, guard)
                  const value = exit === undefined ? 'default' : exit.do
                  return (
                    <div key={guard} className="flex flex-wrap items-end gap-2">
                      {/* 宽度按最长缺省文案（「默认（停在这里等人）」）留够，别把去向截断 */}
                      <Field label={EXIT_ROW_META[guard].label} className="w-52">
                        <Select value={value} onValueChange={(v) => setExit(index, guard, v)}>
                          <SelectTrigger
                            aria-label={`阶段${n}${EXIT_ROW_META[guard].label}去向`}
                            className="w-full"
                          >
                            <SelectValue />
                          </SelectTrigger>
                          <SelectContent>
                            <SelectItem value="default">{EXIT_ROW_META[guard].fallback}</SelectItem>
                            <SelectItem value="goto">进入指定阶段</SelectItem>
                            <SelectItem value="await">停在这里等人</SelectItem>
                            <SelectItem value="close">结束并归档</SelectItem>
                          </SelectContent>
                        </Select>
                      </Field>
                      {exit?.do === 'goto' && (
                        <Field label="目标阶段" className="min-w-0 flex-1">
                          <Select
                            value={picked(
                              exit.stageIndex == null ? null : String(exit.stageIndex),
                              targetValues,
                            )}
                            onValueChange={(v) => setExitTarget(index, guard, v)}
                          >
                            <SelectTrigger
                              aria-label={`阶段${n}${EXIT_ROW_META[guard].label}目标阶段`}
                              className="w-full"
                            >
                              <SelectValue placeholder="选择阶段" />
                            </SelectTrigger>
                            <SelectContent>
                              {targetOptions.map((t) => (
                                <SelectItem key={t.i} value={String(t.i)}>
                                  {t.name}
                                </SelectItem>
                              ))}
                            </SelectContent>
                          </Select>
                        </Field>
                      )}
                    </div>
                  )
                })}
              </div>

              {stage.judge && (
                <div className="mt-3 flex flex-wrap items-end gap-2 border-t border-border pt-3">
                  <Field label="放行护栏" className="w-32">
                    <Select
                      value={stage.judge.maxFails == null ? 'none' : String(stage.judge.maxFails)}
                      onValueChange={(v) =>
                        patchStage(index, {
                          judge: { maxFails: v === 'none' ? null : Number(v) },
                        })
                      }
                    >
                      <SelectTrigger aria-label={`阶段${n}放行护栏`} className="w-full">
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        <SelectItem value="none">不设护栏</SelectItem>
                        {[1, 2, 3, 4, 5].map((times) => (
                          <SelectItem key={times} value={String(times)}>
                            {times} 次
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  </Field>
                  <p className="pb-2 text-xs text-faint-foreground">
                    连续未通过这么多次后放行并留痕；不设护栏 = 一直按未通过走
                  </p>
                </div>
              )}

              <p className="mt-1 text-xs text-faint-foreground">
                {!stage.judge
                  ? '「出错」= 崩溃、超时或失联；「结束并归档」= 工单走完。'
                  : entryKind === 'script-gate'
                    ? '按退出码判定（0 通过，非 0 未通过）；拿不到退出码就停下等人。'
                    : '跑完给「通过 / 未通过」判定；没证据就停下等人。'}
              </p>
            </>
          )}

          {/* 要干什么 / 单轮超时只对智能体有意义；验收归闸门（脚本闸门也展示） */}
          {hasFlowDetail(stage) && (
            <>
              {/* 阶段要干什么：这段文字会作为提示词的固定指令段交给智能体 */}
              {hasInstructions(stage) && (
                <Field label="要干什么" className="mt-3">
                  <Textarea
                    aria-label={`阶段${n}要干什么`}
                    className="min-h-24 resize-y"
                    placeholder={
                      '一句话写目标，别写操作清单。例如：\n### 目标\n让 <功能> 在主干上可运行，默认关闭\n\n### 产出\n- 代码：短分支 → PR\n\n### 边界\n- 不动 <模块>；参考做法（可跳过）：小步提交'
                    }
                    value={stage.instructions ?? ''}
                    onChange={(e) => patchStage(index, { instructions: e.target.value })}
                  />
                </Field>
              )}

              {/* M34 验收归闸门：执行阶段不给自己判分；M40 起脚本闸门与智能体闸门共用一份证据口径 */}
              {hasAcceptance(stage) && (
                <>
                  <p className="mt-3 text-xs text-muted-foreground">
                    {entryKind === 'script-gate'
                      ? '每条验收都要有步骤指向（步骤行的「对应验收」），漏一条保存被拒'
                      : '判定时逐条给证据（checks 带 acceptance 序号），漏一条算没结论'}
                  </p>
                  <Field label="验收（一条一行）" className="mt-2">
                    <Textarea
                      aria-label={`阶段${n}验收`}
                      className="min-h-20 resize-y"
                      placeholder={
                        '一条一句、可核对。例如：\n`pnpm verify:all` 退出码 0\n新增测试覆盖每条 Given/When/Then\n不改数据库 schema'
                      }
                      value={(stage.acceptance ?? []).join('\n')}
                      onChange={(e) =>
                        patchStage(index, {
                          acceptance: e.target.value.split('\n'),
                        })
                      }
                    />
                  </Field>
                  {acceptanceItems.length === 0 ? (
                    <p className="mt-1 text-xs text-faint-foreground">
                      {entryKind === 'script-gate'
                        ? '没有验收条目：只按退出码判。'
                        : '没有验收条目：只要求一条全 0 的 checks。'}
                    </p>
                  ) : (
                    // 与提示词同口径的 1 基序号：判定者的 checks 用这个号指回条目
                    <ol
                      aria-label={`阶段${n}验收序号`}
                      className="mt-1 flex flex-col gap-0.5 text-xs text-faint-foreground"
                    >
                      {acceptanceItems.map((item, order) => (
                        <li key={`${order}-${item}`} className="tabular-nums">
                          {`${order + 1}. ${item}`}
                        </li>
                      ))}
                    </ol>
                  )}
                </>
              )}

              {/* M26：本阶段一次 run 最长跑多久；到点宿主按超时收口（不再被全局常量掐死） */}
              {hasStageTimeout(stage) && (
                <Field label="单轮超时" className="mt-3 w-40">
                  <Select
                    value={stage.runTimeoutMs == null ? 'default' : String(stage.runTimeoutMs)}
                    onValueChange={(v) =>
                      patchStage(index, { runTimeoutMs: v === 'default' ? null : Number(v) })
                    }
                  >
                    <SelectTrigger aria-label={`阶段${n}单轮超时`} className="w-full">
                      <SelectValue placeholder="默认（60 分钟）" />
                    </SelectTrigger>
                    <SelectContent>
                      {STAGE_TIMEOUT_CHOICES.map((choice) => (
                        <SelectItem key={choice.value} value={choice.value}>
                          {choice.label}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </Field>
              )}

              {/* M55：进入这个阶段时喊人——人肉排队默认不打扰，打开后走停机卡那套通道 */}
              {canNotifyOnPark(stage) && (
                <div className="mt-3 flex items-center gap-3">
                  <Switch
                    aria-label={`阶段${n}进入时提醒我`}
                    checked={stage.notifyOnPark === true}
                    onCheckedChange={(checked) => patchStage(index, { notifyOnPark: checked })}
                  />
                  <div className="flex flex-col gap-0.5">
                    <span className="text-sm">进入这个阶段时提醒我</span>
                    <span className="text-xs text-faint-foreground">
                      任务被移进这里时发一条通知（飞书 /
                      桌面），点「我去处理」即停。默认关：人肉排队的提醒发多了，真告警会沉。
                    </span>
                  </div>
                </div>
              )}
            </>
          )}

          {/* 派单：会跑单的阶段都能配（跑完 / 出错），闸门另有通过 / 未通过两行；子任务只属于智能体阶段 */}
          {hasHandoffDetail(stage) && (
            <>
              {isTerminalStage(stage) ? (
                // 终态不许派单：内核会拒，界面上也不给这块，省得配了却存不下去
                <p className="mt-3 border-t border-border pt-3 text-xs text-faint-foreground">
                  已完成 / 已取消是终态，不派单。
                </p>
              ) : (
                <div className="mt-3 flex flex-col gap-2 border-t border-border pt-3">
                  <div className="flex items-center justify-between gap-2">
                    <p className="text-xs text-faint-foreground">
                      派单：在别的流程建一张新单，本单照常流转。
                    </p>
                    <Button
                      type="button"
                      variant="quiet"
                      size="sm"
                      disabled={handoffWorkflows.length === 0}
                      aria-label={`阶段${n}新增派单`}
                      onClick={() =>
                        patchHandoffs(index, [...handoffs, defaultHandoff(stage, handoffWorkflows)])
                      }
                    >
                      + 派单
                    </Button>
                  </div>
                  {handoffs.length === 0 && (
                    <p className="text-xs text-faint-foreground">不派单。</p>
                  )}
                  {handoffs.map((handoff, hi) => (
                    <div
                      key={`${handoff.on}-${hi}`}
                      className="flex flex-col gap-2 rounded-md border border-border p-2"
                    >
                      {/* 两行放：五个字段挤一行时，两个可伸缩字段各剩几十像素，工作流 / 阶段名字全被截断 */}
                      <div className="flex flex-wrap items-end gap-2">
                        <Field label="触发" className="w-32 shrink-0">
                          <Select
                            value={picked(
                              handoff.on,
                              guardChoices.map((choice) => choice.value),
                            )}
                            onValueChange={(v) =>
                              patchHandoffs(
                                index,
                                handoffs.map((item, k) =>
                                  k === hi ? { ...item, on: v as StageHandoffGuard } : item,
                                ),
                              )
                            }
                          >
                            <SelectTrigger
                              aria-label={`阶段${n}派单${hi + 1}触发`}
                              className="w-full"
                            >
                              <SelectValue placeholder="触发" />
                            </SelectTrigger>
                            <SelectContent>
                              {guardChoices.map((choice) => (
                                <SelectItem key={choice.value} value={choice.value}>
                                  {choice.label}
                                </SelectItem>
                              ))}
                            </SelectContent>
                          </Select>
                        </Field>
                        <Field label="目标工作流" className="min-w-0 grow basis-52">
                          <Select
                            value={picked(handoff.workflowId, handoffWorkflowIds)}
                            onValueChange={(v) =>
                              patchHandoffs(
                                index,
                                handoffs.map((item, k) =>
                                  k === hi
                                    ? {
                                        ...item,
                                        workflowId: v,
                                        // 换目标流程时一并落到新流程第一个会派活的阶段（与新建一致）
                                        stageId: landingStageIdOf(
                                          workflows.find((row) => row.id === v),
                                        ),
                                      }
                                    : item,
                                ),
                              )
                            }
                          >
                            <SelectTrigger
                              aria-label={`阶段${n}派单${hi + 1}目标工作流`}
                              className="w-full"
                            >
                              <SelectValue placeholder="选择工作流" />
                            </SelectTrigger>
                            <SelectContent>
                              {handoffWorkflows.map((item) => (
                                <SelectItem key={item.id} value={item.id}>
                                  {item.name}
                                </SelectItem>
                              ))}
                            </SelectContent>
                          </Select>
                        </Field>
                      </div>
                      <div className="flex flex-wrap items-end gap-2">
                        <Field label="目标阶段" className="min-w-0 grow basis-44">
                          <Select
                            value={picked(
                              handoff.stageId,
                              stagesOfWorkflow(handoff.workflowId).map((s) => s.id),
                            )}
                            onValueChange={(v) =>
                              patchHandoffs(
                                index,
                                handoffs.map((item, k) =>
                                  k === hi ? { ...item, stageId: v === '' ? null : v } : item,
                                ),
                              )
                            }
                          >
                            <SelectTrigger
                              aria-label={`阶段${n}派单${hi + 1}目标阶段`}
                              className="w-full"
                            >
                              <SelectValue placeholder="首阶段" />
                            </SelectTrigger>
                            <SelectContent>
                              <SelectItem value="">首阶段</SelectItem>
                              {stagesOfWorkflow(handoff.workflowId).map((item) => (
                                <SelectItem key={item.id} value={item.id}>
                                  {item.name}
                                </SelectItem>
                              ))}
                            </SelectContent>
                          </Select>
                        </Field>
                        <Field label="话题" className="w-36 shrink-0">
                          <Select
                            value={handoff.thread ?? 'inherit'}
                            onValueChange={(v) =>
                              patchHandoffs(
                                index,
                                handoffs.map((item, k) =>
                                  k === hi
                                    ? { ...item, thread: v as StageHandoffThreadPolicy }
                                    : item,
                                ),
                              )
                            }
                          >
                            <SelectTrigger
                              aria-label={`阶段${n}派单${hi + 1}话题`}
                              className="w-full"
                            >
                              <SelectValue placeholder="沿用来源话题" />
                            </SelectTrigger>
                            <SelectContent>
                              <SelectItem value="inherit">沿用来源话题</SelectItem>
                              <SelectItem value="new">新开话题</SelectItem>
                            </SelectContent>
                          </Select>
                        </Field>
                        <Button
                          type="button"
                          variant="quiet"
                          size="sm"
                          aria-label={`阶段${n}删除派单${hi + 1}`}
                          onClick={() =>
                            patchHandoffs(
                              index,
                              handoffs.filter((_, k) => k !== hi),
                            )
                          }
                        >
                          删除
                        </Button>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </>
          )}

          {hasRelayDetail(stage) && (
            <div className="mt-3 flex flex-wrap items-end gap-2 border-t border-border pt-3">
              <Field label="子任务落点阶段" className="min-w-0 flex-1">
                <Select
                  value={picked(stage.subtaskStageId, subtaskStageIds)}
                  onValueChange={(v) => patchStage(index, { subtaskStageId: v === '' ? null : v })}
                >
                  <SelectTrigger aria-label={`阶段${n}子任务落点阶段`} className="w-full">
                    <SelectValue placeholder="跟随当前阶段" />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="">跟随当前阶段</SelectItem>
                    {/* 候选跟着草稿走：改过的阶段名立刻反映，不用等保存后再打开 */}
                    {draft.stages.map((item, i) =>
                      item.id === undefined ? null : (
                        <SelectItem key={item.id} value={item.id}>
                          {item.name || `阶段${i + 1}`}
                        </SelectItem>
                      ),
                    )}
                  </SelectContent>
                </Select>
              </Field>
              <Field label="子任务完成后" className="min-w-0 flex-1">
                <Select
                  value={stage.onChildrenSettled ?? ''}
                  onValueChange={(v) =>
                    patchStage(index, {
                      onChildrenSettled: v === '' ? null : (v as OnChildrenSettled),
                    })
                  }
                >
                  <SelectTrigger aria-label={`阶段${n}子任务完成后`} className="w-full">
                    <SelectValue placeholder="按阶段推断" />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="">按阶段推断</SelectItem>
                    <SelectItem value="wake">唤醒父 Agent</SelectItem>
                    <SelectItem value="notify">仅通知</SelectItem>
                    <SelectItem value="complete">完成父任务</SelectItem>
                  </SelectContent>
                </Select>
              </Field>
              <Field label="允许拆子任务" className="min-w-0 flex-1">
                <Select
                  value={stage.spawnPolicy ?? ''}
                  onValueChange={(v) =>
                    patchStage(index, { spawnPolicy: v === '' ? null : (v as SpawnPolicy) })
                  }
                >
                  <SelectTrigger aria-label={`阶段${n}允许拆子任务`} className="w-full">
                    <SelectValue placeholder="允许" />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="">允许</SelectItem>
                    <SelectItem value="off">禁止</SelectItem>
                  </SelectContent>
                </Select>
              </Field>
            </div>
          )}
        </div>
      </div>

      {/* 悬空目标属于某个阶段：错误条跟着它所在的面板走，而不是只剩页脚一句 */}
      {stageErrors?.form !== undefined && <FormError message={stageErrors.form} />}
      {/* 保存被拒：表格级原因贴在提交按钮上方（阶段面板没展示时兜底） */}
      {errors.form !== undefined && stageErrors?.form === undefined && (
        <FormError message={errors.form} />
      )}
      <FormError message={submitError} />

      <div className="flex items-center gap-2 border-t border-border pt-4">
        <Button type="submit" variant="default" size="sm" disabled={saving} className="ml-auto">
          {saving ? '保存中…' : '保存'}
        </Button>
        <Button type="button" variant="quiet" size="sm" onClick={onCancel}>
          取消
        </Button>
      </div>
    </form>
  )
}
