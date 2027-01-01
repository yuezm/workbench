import { useState, type ReactElement, type ReactNode } from 'react'
import { numberedAcceptance } from '@workbench/protocol/acceptance'
import {
  stageKindOf,
  type Agent,
  EntryMode,
  OnChildrenSettled,
  Runtime,
  SpawnPolicy,
  StageExitGuard,
  StageHandoff,
  StageHandoffGuard,
  StageHandoffThreadPolicy,
  StageInput,
  StageScript,
  WorkflowTier,
  WorkflowWithStages,
} from '@workbench/protocol/entities'
import { Button } from '@workbench/client-ui-primitives/button'
import { Field } from '@workbench/client-ui-kit/field'
import { Input } from '@workbench/client-ui-primitives/input'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@workbench/client-ui-primitives/select'
import { Switch } from '@workbench/client-ui-primitives/switch'
import { Textarea } from '@workbench/client-ui-primitives/textarea'
import { cn } from '@workbench/client-ui-kit/cn'
import { STAGE_KIND_META } from '../model/stage-kinds'
import {
  EXIT_ROW_META,
  SCRIPT_BLOCK_HINT,
  STAGE_TIER_CHOICES,
  STAGE_TIMEOUT_CHOICES,
  canNotifyOnPark,
  canSetTier,
  defaultHandoff,
  entryKindOf,
  exitOf,
  exitRowsFor,
  guardChoicesFor,
  hasAcceptance,
  hasFlowDetail,
  hasHandoffDetail,
  hasInstructions,
  hasRelayDetail,
  hasStageTimeout,
  landingStageIdOf,
  picked,
} from '../model/stage-form'
import {
  addStep,
  applyScriptPatch,
  defaultScript,
  formatArgLines,
  formatEnvLines,
  parseArgLines,
  parseEnvLines,
  patchStep,
  removeStep,
  SCRIPT_MAX_STEPS,
  SCRIPT_TIMEOUT_CHOICES,
} from '../model/stage-script'
import {
  isTerminalStage,
  setExitTarget,
  setExitValue,
  type NormalizedStage,
} from '../model/stage-draft'
import { ScriptLinesField } from './ScriptLinesField'

/** 属性面板需要的外层可选项（都由调用方传入，面板本身不读全局状态） */
export interface StagePanelOptions {
  /** 草稿里的全部阶段：出口目标、子任务落点与复制脚本候选的来源 */
  stages: readonly NormalizedStage[]
  agents: readonly Agent[]
  /** 可选的命令执行器（调用方已按启用且命令执行器过滤） */
  commandRuntimes: readonly Runtime[]
  /** 派单候选工作流（不含当前工作流） */
  handoffWorkflows: readonly WorkflowWithStages[]
  /** 全部工作流（解析派单目标工作流的阶段） */
  workflows: readonly WorkflowWithStages[]
}

export interface StagePanelProps {
  stage: NormalizedStage
  /** 当前阶段在草稿阶段列表中的下标（显示序号 = index + 1） */
  index: number
  options: StagePanelOptions
  nameError?: string
  /** 字段改动的草稿补丁：由调用方写回草稿模型 */
  onPatch: (patch: Partial<StageInput>) => void
  /** 删除当前阶段（仅自建阶段显示入口） */
  onDelete: () => void
}

/** 阶段详情里的小节标题：把十多个控件分成「谁来做 / 出口 / 验收 / 派单 / 子任务」 */
function SectionTitle({
  children,
  className,
  section,
}: {
  children: ReactNode
  className?: string
  section?: 'who' | 'exit' | 'acceptance'
}): ReactElement {
  return (
    <p
      data-stage-section={section}
      tabIndex={section === undefined ? undefined : -1}
      className={cn(
        'text-sm font-semibold text-foreground outline-none focus-visible:ring-2 focus-visible:ring-ring/60',
        className,
      )}
    >
      {children}
    </p>
  )
}

export function StagePanel({
  stage,
  index,
  options,
  nameError,
  onPatch,
  onDelete,
}: StagePanelProps): ReactElement {
  const { stages, agents, commandRuntimes, handoffWorkflows, workflows } = options
  const [scriptRevision, setScriptRevision] = useState(0)

  const patchScript = (patch: Partial<StageScript>): void =>
    onPatch({ script: applyScriptPatch(stage.script, patch) })

  const patchHandoffs = (next: readonly StageHandoff[]): void => onPatch({ handoffs: [...next] })

  const toScript = (gated: boolean): void => {
    onPatch({
      entryMode: 'script',
      agentId: null,
      judge: gated ? { maxFails: 3 } : null,
      script: stage.script ?? defaultScript(commandRuntimes[0]?.id ?? ''),
    })
  }

  const changeExit = (guard: StageExitGuard, value: string): void =>
    onPatch({ exits: setExitValue(stage.exits, guard, value) })

  const changeExitTarget = (guard: StageExitGuard, value: string): void =>
    onPatch({ exits: setExitTarget(stage.exits, guard, Number(value)) })

  const stagesOfWorkflow = (workflowId: string): WorkflowWithStages['stages'] =>
    workflows.find((item) => item.id === workflowId)?.stages ?? []

  const script = stage.script
  const handoffs = stage.handoffs ?? []
  const kind = stageKindOf(stage)
  const kindMeta = STAGE_KIND_META[kind]
  const builtin = stage.builtin != null
  const targetOptions = stages.map((s, i) => ({ i, name: s.name || `阶段${i + 1}` }))
  const targetValues = targetOptions.map((t) => String(t.i))
  const agentIds = agents.map((a) => a.id)
  const commandRuntimeIds = commandRuntimes.map((runtime) => runtime.id)
  /** 命令来自所选运行时；界面只读展示实际会执行什么 */
  const scriptRuntimeCommand = ((): string => {
    const id = stage.script?.runtimeId ?? ''
    return (commandRuntimes.find((runtime) => runtime.id === id)?.command ?? '').trim()
  })()
  const handoffWorkflowIds = handoffWorkflows.map((w) => w.id)
  /** 复制脚本配置后递增刷新代号，强制本地保留原文的输入框重新挂载 */
  const copySources = stages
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
  const copyScriptFrom = (source: StageScript): void => {
    patchScript({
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
  const subtaskStageIds = stages.flatMap((s) => (s.id === undefined ? [] : [s.id]))
  const n = index + 1
  const entryKind = entryKindOf(stage)
  const acceptanceItems = numberedAcceptance(
    (stage.acceptance ?? []).map((item) => item.trim()).filter((item) => item !== ''),
  )

  return (
    <div className="rounded-xl border border-border bg-card p-3">
      <div className="flex items-end gap-3">
        <span className="grid size-6 shrink-0 place-items-center rounded-lg bg-primary/15 text-xs font-medium text-brand">
          {n}
        </span>
        <Field label="名称" className="min-w-0 flex-1" required error={nameError}>
          <Input
            aria-label={`阶段${n}名称`}
            value={stage.name}
            // 内置阶段的名称由系统锁定：只读（不是 disabled——值仍要能读、能聚焦、能被读屏取到）
            readOnly={builtin}
            aria-readonly={builtin ? true : undefined}
            onChange={(e) => onPatch({ name: e.target.value })}
          />
        </Field>
        {/* 自建阶段一律是「进行中」，在阶段画布里这个徽标只会让人误以为阶段正在运行 */}
        {kind !== 'active' && (
          <span
            className={cn('mb-1.5 rounded-sm px-1.5 py-0.5 text-xs', kindMeta.chip, kindMeta.text)}
          >
            {kindMeta.label}
          </span>
        )}
        {builtin && (
          <span className="mb-1.5 rounded-sm bg-accent px-1.5 py-0.5 text-xs text-muted-foreground">
            内置
          </span>
        )}
        {!builtin && (
          <Button type="button" variant="quiet-destructive" size="sm" onClick={onDelete}>
            删除
          </Button>
        )}
      </div>

      <div className="mt-3 border-t border-border pt-3">
        <SectionTitle section="who">谁来做</SectionTitle>
        <div className="mt-2 flex flex-wrap items-end gap-2">
          <Field label="类型" className="w-44">
            <Select
              value={entryKindOf(stage)}
              onValueChange={(v) => {
                // 切到判定：自动交给智能体并给出默认护栏；切走则清掉判定者
                if (v === 'gate') {
                  onPatch({
                    entryMode: 'agent',
                    judge: { maxFails: 3 },
                    script: null,
                  })
                  return
                }
                if (v === 'script' || v === 'script-gate') {
                  toScript(v === 'script-gate')
                  return
                }
                onPatch({ entryMode: v as EntryMode, judge: null, script: null })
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
                onValueChange={(v) => onPatch({ agentId: v || null })}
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
                  还没有「通用命令」运行时：到「设置 →
                  Harness」页新建一条（执行器选「通用命令」），再回来选。
                </p>
              )}
              {/* 命令不在阶段上：选了运行时就用这条运行时的命令，界面只把它读出来给人看 */}
              <div className="flex flex-wrap items-start gap-2">
                <Field label="运行时" className="w-44">
                  <Select
                    value={picked(script.runtimeId, commandRuntimeIds)}
                    onValueChange={(v) => patchScript({ runtimeId: v })}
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
                    ? '所选运行时没有命令，到「设置 → Harness」页补上。'
                    : `命令：${scriptRuntimeCommand}（用运行时上的那条）`}
              </p>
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
              <div className="flex flex-col gap-2 border-t border-border pt-2">
                <div className="flex items-center justify-between gap-2">
                  <p className="text-xs text-muted-foreground">步骤（按顺序执行，退出码即证据）</p>
                  <Button
                    type="button"
                    variant="quiet"
                    size="sm"
                    aria-label={`阶段${n}添加步骤`}
                    disabled={script.steps.length >= SCRIPT_MAX_STEPS}
                    onClick={() => patchScript({ steps: addStep(script.steps) })}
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
                            patchScript({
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
                              patchScript({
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
                        onClick={() => patchScript({ steps: removeStep(script.steps, at) })}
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
                        patchScript({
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
                    onValueChange={(v) => patchScript({ runAll: v === 'all' })}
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
                    onChange={(event) => patchScript({ cwd: event.target.value.trim() || null })}
                  />
                </Field>
                <Field label="超时" className="w-36">
                  <Select
                    value={String(script.timeoutMs ?? SCRIPT_TIMEOUT_CHOICES[1].value)}
                    onValueChange={(v) => patchScript({ timeoutMs: Number(v) })}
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
                  onCommit={(parsed) => patchScript({ env: parsed as Record<string, string> })}
                />
              </Field>
              <p className="text-xs text-faint-foreground">{SCRIPT_BLOCK_HINT}</p>
            </div>
          )}
        </div>
      </div>

      {/* 最低档位与是否派活无关，须放在 hasFlowDetail 外让人肉阶段也能配 */}
      {canSetTier(stage) && (
        <Field label="最低档位" className="mt-3 w-56">
          <Select
            value={stage.minTier ?? 'quick'}
            onValueChange={(v) => onPatch({ minTier: v as WorkflowTier })}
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
          <div className="mt-3 flex flex-col gap-2 border-t border-border pt-3">
            <SectionTitle section="exit">出口</SectionTitle>
            {exitRowsFor(stage).map((guard) => {
              const exit = exitOf(stage, guard)
              const value = exit === undefined ? 'default' : exit.do
              return (
                <div key={guard} className="flex flex-wrap items-end gap-2">
                  {/* 宽度按最长缺省文案（「默认（进入已阻塞）」）留够，别把去向截断 */}
                  <Field label={EXIT_ROW_META[guard].label} className="w-52">
                    <Select value={value} onValueChange={(v) => changeExit(guard, v)}>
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
                        onValueChange={(v) => changeExitTarget(guard, v)}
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
                    onPatch({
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
                onChange={(e) => onPatch({ instructions: e.target.value })}
              />
            </Field>
          )}

          {hasAcceptance(stage) && (
            <>
              <SectionTitle section="acceptance" className="mt-3 border-t border-border pt-3">
                验收
              </SectionTitle>
              <p className="mt-1 text-xs text-faint-foreground">
                {entryKind === 'script-gate'
                  ? '每条验收都要有步骤指向（步骤行的「对应验收」），漏一条保存被拒'
                  : '判定时逐条给证据（checks 带 acceptance 序号），漏一条算没结论'}
              </p>
              <Field label="验收（一条一行）" className="mt-2">
                <Textarea
                  aria-label={`阶段${n}验收`}
                  className="min-h-20 resize-y"
                  placeholder={
                    '一条一句、可核对。例如：\n`pnpm gate:pr` 退出码 0\n新增测试覆盖每条 Given/When/Then\n不改数据库 schema'
                  }
                  value={(stage.acceptance ?? []).join('\n')}
                  onChange={(e) =>
                    onPatch({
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
                      {item}
                    </li>
                  ))}
                </ol>
              )}
            </>
          )}

          {hasStageTimeout(stage) && (
            <Field label="单轮超时" className="mt-3 w-40">
              <Select
                value={stage.runTimeoutMs == null ? 'default' : String(stage.runTimeoutMs)}
                onValueChange={(v) => onPatch({ runTimeoutMs: v === 'default' ? null : Number(v) })}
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

          {canNotifyOnPark(stage) && (
            <div className="mt-3 flex items-center gap-3">
              <Switch
                aria-label={`阶段${n}进入时提醒我`}
                checked={stage.notifyOnPark === true}
                onCheckedChange={(checked) => onPatch({ notifyOnPark: checked })}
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
                <div className="flex flex-col gap-1">
                  <SectionTitle>派单</SectionTitle>
                  <p className="text-xs text-faint-foreground">
                    在别的流程建一张新单，本单照常流转。
                  </p>
                </div>
                <Button
                  type="button"
                  variant="quiet"
                  size="sm"
                  disabled={handoffWorkflows.length === 0}
                  aria-label={`阶段${n}新增派单`}
                  onClick={() =>
                    patchHandoffs([...handoffs, defaultHandoff(stage, handoffWorkflows)])
                  }
                >
                  + 派单
                </Button>
              </div>
              {handoffs.length === 0 && <p className="text-xs text-faint-foreground">不派单。</p>}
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
                            handoffs.map((item, k) =>
                              k === hi ? { ...item, on: v as StageHandoffGuard } : item,
                            ),
                          )
                        }
                      >
                        <SelectTrigger aria-label={`阶段${n}派单${hi + 1}触发`} className="w-full">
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
                            handoffs.map((item, k) =>
                              k === hi ? { ...item, thread: v as StageHandoffThreadPolicy } : item,
                            ),
                          )
                        }
                      >
                        <SelectTrigger aria-label={`阶段${n}派单${hi + 1}话题`} className="w-full">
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
                      onClick={() => patchHandoffs(handoffs.filter((_, k) => k !== hi))}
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
        <div className="mt-3 border-t border-border pt-3">
          <SectionTitle>子任务</SectionTitle>
          <div className="mt-2 flex flex-wrap items-end gap-2">
            <Field label="子任务落点阶段" className="min-w-0 flex-1">
              <Select
                value={picked(stage.subtaskStageId, subtaskStageIds)}
                onValueChange={(v) => onPatch({ subtaskStageId: v === '' ? null : v })}
              >
                <SelectTrigger aria-label={`阶段${n}子任务落点阶段`} className="w-full">
                  <SelectValue placeholder="跟随当前阶段" />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="">跟随当前阶段</SelectItem>
                  {/* 候选跟着草稿走：改过的阶段名立刻反映，不用等保存后再打开 */}
                  {stages.map((item, i) =>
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
                  onPatch({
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
                  onPatch({ spawnPolicy: v === '' ? null : (v as SpawnPolicy) })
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
        </div>
      )}
    </div>
  )
}
