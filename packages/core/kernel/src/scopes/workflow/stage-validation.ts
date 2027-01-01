import type { ScriptStep, StageExitGuard, StageInput } from '@workbench/protocol/entities'
import { WORKFLOW_TIERS, duplicateStageNameMessage } from '@workbench/protocol/entities'

/** errored 只表示执行出错（崩溃/超时）；业务未通过走判定的 failed。 */
const EXIT_LABELS: Record<StageExitGuard, string> = {
  done: '完成后进入',
  errored: '出错时进入',
  passed: '闸门通过时进入',
  failed: '闸门未通过时进入',
}

export function validateStageSet(
  stages: StageInput[],
  defaultTier: (typeof WORKFLOW_TIERS)[number] = 'quick',
): string | null {
  if (!stages.length) return '工作流至少需要一个阶段'
  const n = stages.length
  const seenNames = new Set<string>()
  for (let i = 0; i < stages.length; i += 1) {
    const s = stages[i]
    const name = s.name?.trim() ?? ''
    if (!name) return `第 ${i + 1} 个阶段名称必填`
    // 阶段名是选项去向的契约：重名会让 goto 目标有歧义，保存时即拒收
    if (seenNames.has(name)) return duplicateStageNameMessage(name)
    seenNames.add(name)
    if (s.entryMode === 'agent' && !s.agentId) {
      return `阶段「${s.name}」设为交给智能体时必须选择智能体`
    }
    // M40 / M42：脚本阶段必须带步骤；非脚本阶段上残留的脚本由内核归一清空（不报错）
    if (s.entryMode === 'script' && (s.script === undefined || s.script === null)) {
      return `阶段「${s.name}」设为执行脚本时必须配置步骤`
    }
    // 判定必须有判定者：结论来自回执（智能体）或退出码（脚本）
    if (s.judge) {
      if (s.entryMode !== 'agent' && s.entryMode !== 'script') {
        return `阶段「${s.name}」设为判定时必须交给智能体或脚本`
      }
      const maxFails = s.judge.maxFails ?? null
      if (maxFails !== null && (!Number.isInteger(maxFails) || maxFails < 1)) {
        return `阶段「${s.name}」的放行护栏必须是不设或 ≥1 的整数`
      }
    }
    // 验收只属于闸门阶段——执行阶段不给自己判分。
    // 脚本闸门与智能体闸门共用 `checks[].acceptance` 证据口径，条数不单独设限（总上限看 ACCEPTANCE_LIMITS）
    if (!s.judge && (s.acceptance?.length ?? 0) > 0) {
      return `阶段「${s.name}」不是判定阶段：验收条目只能配在闸门阶段`
    }
    // 脚本闸门的每条验收都要有一组步骤兜住，否则闸门永远拿不到逐条证据
    if (s.judge && s.entryMode === 'script' && s.script) {
      const error = validateScriptAcceptance(s, s.script.steps)
      if (error) return error
    }
    // 判定者不能同时是被验阶段的执行者，否则又变成自己判自己
    if (s.judge) {
      const reviewed = reviewedStage(stages, i)
      if (reviewed !== null && reviewed.agentId !== null && reviewed.agentId === s.agentId) {
        return `阶段「${s.name}」的判定者不能与被验阶段「${reviewed.name}」是同一个智能体`
      }
    }
    const error = validateExits(s, i, n)
    if (error) return error
  }
  return validateTiers(stages, defaultTier)
}

/** 默认档及以上每档都须有可进入的执行阶段，否则任务会被全部过滤而直接结束；内置阶段不参与过滤。 */
function validateTiers(
  stages: StageInput[],
  defaultTier: (typeof WORKFLOW_TIERS)[number],
): string | null {
  // 纯人工工作流（没有可执行阶段）不放档位校验：档位只决定「跳不跳执行阶段」，
  // 一个执行阶段都没有时它没有意义，拦下来只会挡住「只有内置阶段」的老配置。
  const executable = stages.filter(
    (stage) => stage.entryMode === 'agent' || stage.entryMode === 'script',
  )
  if (executable.length === 0) return null
  const floor = WORKFLOW_TIERS.indexOf(defaultTier)
  for (const tier of WORKFLOW_TIERS.slice(floor)) {
    const reachable = executable.some(
      (stage) =>
        (stage.builtin ?? null) === null &&
        // 任务档位 `tier` 进得去 ⇔ 阶段最低档位不高于它
        WORKFLOW_TIERS.indexOf(stage.minTier ?? 'quick') <= WORKFLOW_TIERS.indexOf(tier),
    )
    if (!reachable) {
      return `没有任何可执行的阶段接受「${tier}」档：请把至少一个阶段的「最低档位」调到 ${tier}`
    }
  }
  return null
}

/** 脚本闸门每条约验收都须有步骤指向，否则永远拿不到证据只能停住等人，保存时即拒收。 */
function validateScriptAcceptance(stage: StageInput, steps: readonly ScriptStep[]): string | null {
  const items = stage.acceptance ?? []
  // 先查「指向不存在的验收」：那种步骤本身是错的，报「验收没人指向」会把人引向错误的方向
  const extra = steps.find(
    (step) => step.acceptance !== undefined && step.acceptance > items.length,
  )
  if (extra !== undefined) {
    return `阶段「${stage.name}」的脚本步骤指向了不存在的验收（第 ${extra.acceptance} 条）`
  }
  const mapped = new Set(
    steps.flatMap((step) => (step.acceptance === undefined ? [] : [step.acceptance])),
  )
  const missing = items.findIndex((_, index) => !mapped.has(index + 1))
  if (missing >= 0) {
    return `阶段「${stage.name}」的第 ${missing + 1} 条验收没有脚本步骤指向它`
  }
  return null
}

/** 单个阶段的出口表：每组的唯一性、判定互斥、`goto` 目标合法性。 */
function validateExits(stage: StageInput, index: number, count: number): string | null {
  const seen = new Set<StageExitGuard>()
  for (const exit of stage.exits ?? []) {
    const label = EXIT_LABELS[exit.on]
    if (seen.has(exit.on)) return `阶段「${stage.name}」的${label}只能配一条去向`
    seen.add(exit.on)
    // 判定阶段跑完没结论不构成去向；非判定阶段没有「通过 / 未通过」
    if (stage.judge && exit.on === 'done') {
      return `阶段「${stage.name}」是判定阶段，没有「完成后进入」`
    }
    if (!stage.judge && (exit.on === 'passed' || exit.on === 'failed')) {
      return `阶段「${stage.name}」不是判定阶段，没有「${label}」`
    }
    if (exit.do !== 'goto') continue
    const target = exit.stageIndex
    if (target === null || target === undefined) {
      return `阶段「${stage.name}」的${label}必须指定目标阶段`
    }
    if (!Number.isInteger(target) || target < 0 || target >= count) {
      return `阶段「${stage.name}」的${label}目标越界`
    }
    if (target === index) return `阶段「${stage.name}」的${label}不能指向自己`
  }
  return null
}

/** 被验阶段向前找最近执行阶段并跳过其它闸门，使串联判定仍验原始执行产出而非上一闸门结论。 */
function reviewedStage(stages: StageInput[], index: number): StageInput | null {
  for (let i = index - 1; i >= 0; i -= 1) {
    const candidate = stages[i]
    if (candidate.entryMode === 'agent' && !candidate.judge) return candidate
  }
  return null
}
