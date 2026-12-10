/**
 * 档位（M58/M59）：任务按「走错的代价」分三档，档位决定**流转时跳过哪些阶段**。
 *
 * 三条不变量，改这里之前先读：
 *
 * 1. **内置阶段永远可进入**。`待办 / 已阻塞 / 已完成 / 已取消` 不参与过滤——快档任务
 *    走完最后一个执行阶段后必须能落到「已完成」，否则它会卡在最后一步，表现为「跑完了
 *    却不结束」。
 * 2. **被过滤的目标沿 position 往后找**，直到找到可进入的阶段。停住不是选项：出口表里
 *    的缺省 fallback 在保存时就落成了具体 stageId，那个阶段可能刚好被过滤掉。
 * 3. **只过滤自动流转**。人工拖拽（`moveTaskToStage`）不看档位——人放哪就是哪。
 */
import type {
  TierSignal,
  WorkflowStage,
  WorkflowTier,
  WorkflowWithStages,
} from '@workbench/protocol/entities'
import { WORKFLOW_TIERS } from '@workbench/protocol/entities'

/** 档位高低（`quick` < `standard` < `full`）。 */
export function tierRank(tier: WorkflowTier): number {
  return WORKFLOW_TIERS.indexOf(tier)
}

/** 任务的当前档位；老事实缺字段时按 `quick`（不过滤任何阶段）。 */
export function taskTier(task: { tier?: WorkflowTier }): WorkflowTier {
  return task.tier ?? 'quick'
}

/** 阶段的最低档位；缺省 `quick`（所有档都能进）。 */
export function stageTier(stage: { minTier?: WorkflowTier }): WorkflowTier {
  return stage.minTier ?? 'quick'
}

/**
 * 任务能否进入这个阶段：内置阶段恒可进入，自己添加的阶段要求
 * 「阶段最低档位 ≤ 任务档位」。
 */
export function enterable(stage: WorkflowStage, tier: WorkflowTier): boolean {
  if (stage.builtin !== null && stage.builtin !== undefined) return true
  return tierRank(stageTier(stage)) <= tierRank(tier)
}

/**
 * 从 `fromStageId` 起（含）沿 position 往后找第一个可进入的阶段。
 *
 * - 目标阶段不存在（脏投影 / 已删） → `null`，调用方原地停住（不猜去向）；
 * - 目标可进入 → 就是它；
 * - 目标被过滤 → 继续往后，通常落在自己添加的下一个阶段或内置「已完成」。
 */
export function firstEnterableStage(
  workflow: WorkflowWithStages,
  fromStageId: string,
  tier: WorkflowTier,
): WorkflowStage | null {
  const index = workflow.stages.findIndex((stage) => stage.id === fromStageId)
  if (index < 0) return null
  return workflow.stages.slice(index).find((stage) => enterable(stage, tier)) ?? null
}

/**
 * 抬档规则（M58）：哪些路径算「受保护」、哪些动词算「不可逆」、波及面阈值多大。
 *
 * 三样都是配置而不是判断：判据里没有一个字段需要模型理解语义——命中的是字符串与计数。
 * 误判的代价是「多走一道闸门」，比漏判（跳过闸门）便宜得多，所以词表宁宽勿窄。
 */
export interface TierRules {
  /** 命中的路径片段：动 schema / 迁移 / 公共契约即升到 `full` */
  protectedPaths: readonly string[]
  /** 不可逆动作词：发布 / 删数据 / 花钱这类做了就回不去的事 */
  irreversibleWords: readonly string[]
  /** 本轮回执声明的文件数达到它即算波及面大 */
  fileLimit: number
  /** 跨几个一级目录算「散」 */
  directoryLimit: number
  /** 本轮回执派生的子任务数达到它即算「拆得太碎」 */
  spawnLimit: number
}

/** 缺省规则：按个人工作台的实际仓库形状给的保守值。 */
export const DEFAULT_TIER_RULES: TierRules = {
  protectedPaths: ['migrations', 'schema', 'appdefinition', 'preload', '公共契约'],
  irreversibleWords: [
    '发布',
    '上线',
    '生产',
    'force push',
    'force-push',
    '支付',
    '删库',
    '删数据',
    '迁移',
  ],
  fileLimit: 10,
  directoryLimit: 3,
  spawnLimit: 3,
}

/** 一次抬档的结论：到哪个档、凭什么。 */
export interface TierFloor {
  tier: WorkflowTier
  signal: TierSignal
  /** 一句话说明（命中的词 / 计数），只作资料 */
  reason: string
}

/** 参与判定的信号：全部来自任务文本、本轮回执与历史计数，没有一个是语义判断。 */
export interface TierSignalInput {
  /** 标题 + 描述（人在入口写的原文）：只用于词表命中 */
  text: string
  /** 描述正文：判「有没有可判定的验收条件」只看它（标题是一句话，不该单独算数） */
  description: string
  /** 本轮回执 `deliverables.files` */
  files: readonly string[]
  /** 任一闸门的连续未通过次数（取最大值） */
  gateFails: number
  /** 同阶段连续执行失败次数 */
  runFails: number
  /** 本轮派生的子任务数 */
  spawnCount: number
}

/**
 * 描述里有没有可判定的验收条件（M58「缺验收」信号）。
 *
 * 只认机器能核的形状：命令、URL、期望输出、`当…应…` 句式。认不出就说明这单进来时
 * 没人写下「怎么算做完」，那它至少要走 `standard`——让闸门去逼出一份验收清单。
 */
export function hasVerifiableAcceptance(text: string): boolean {
  const body = text.toLowerCase()
  if (/(^|\s)(pnpm|npm|yarn|node|git|curl|make|cargo|go|pytest|vitest)\s/.test(body)) return true
  if (/https?:\/\//.test(body)) return true
  if (/(应|应该|期望|预期|expected|会输出|返回)\s*[0-9一-龥"'`]/.test(text)) return true
  if (/当.+时|when\s.+then|given\s.+when/i.test(text)) return true
  if (/退出码|exit\s*code|0\s*$|通过率|覆盖率/.test(body)) return true
  return false
}

/** 一级目录数（`src/a/b.ts` → `src`）；没有分隔符时按文件名算一层。 */
function topDirectories(files: readonly string[]): Set<string> {
  const tops = new Set<string>()
  for (const file of files) {
    const parts = file.split(/[\\/]/).filter((part) => part !== '')
    tops.add(parts.length > 1 ? parts[0] : '.')
  }
  return tops
}

/**
 * 按可机检信号算出**绝对下限档**；返回 `null` = 不用抬。
 *
 * 顺序即优先级：越靠前的信号越硬（不可逆 > 触受保护路径 > 波及面 > 缺验收 > 计数类）。
 * 同时命中多条时只报最强的那条，理由里写清是哪一条——审计要能回答「为什么这单变重了」。
 */
export function tierFloorFromSignals(
  input: TierSignalInput,
  rules: TierRules = DEFAULT_TIER_RULES,
): TierFloor | null {
  const text = input.text.toLowerCase()
  const hitIrreversible = rules.irreversibleWords.find((word) => text.includes(word.toLowerCase()))
  if (hitIrreversible !== undefined) {
    return { tier: 'full', signal: 'irreversible', reason: `命中不可逆动作：${hitIrreversible}` }
  }
  const files = input.files.map((file) => file.toLowerCase())
  const hitPath = rules.protectedPaths.find(
    (path) => text.includes(path) || files.some((file) => file.includes(path)),
  )
  if (hitPath !== undefined) {
    return { tier: 'full', signal: 'protected-path', reason: `触受保护路径：${hitPath}` }
  }
  const directories = topDirectories(input.files)
  if (input.files.length >= rules.fileLimit || directories.size >= rules.directoryLimit) {
    return {
      tier: 'full',
      signal: 'scope',
      reason: `波及面：${input.files.length} 个文件 / ${directories.size} 个一级目录`,
    }
  }
  // 空描述不算「缺验收」：那是信息不足，靠 `ask` 问清，抬档只多一道闸门，救不了没写清的需求。
  // 写了一大段却没有一处可核的形状，才说明「怎么算做完」缺席——这种单至少要过一道闸门。
  const described = input.description.trim()
  if (described.length >= 20 && !hasVerifiableAcceptance(described)) {
    return { tier: 'standard', signal: 'no-acceptance', reason: '描述里没有可判定的验收条件' }
  }
  if (input.gateFails >= 1) {
    return {
      tier: 'standard',
      signal: 'gate-fails',
      reason: `闸门已连续未通过 ${input.gateFails} 次`,
    }
  }
  if (input.runFails >= 2) {
    return {
      tier: 'standard',
      signal: 'run-fails',
      reason: `同阶段已连续执行失败 ${input.runFails} 次`,
    }
  }
  if (input.spawnCount >= rules.spawnLimit) {
    return {
      tier: 'standard',
      signal: 'spawn-expand',
      reason: `本轮派生 ${input.spawnCount} 个子任务`,
    }
  }
  return null
}
