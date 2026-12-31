/**
 * Workbench 语义工具契约（纯函数，不碰 IO）：
 * - 把回执键拆成模型易懂的具名工具，参数经 schema 与 receipt-fields 双层校验；
 * - 本轮开放哪些工具由宿主按阶段/评审/权限算好放进环境变量 WORKBENCH_MCP_TOOLS；
 * - 工具结果先落本轮暂存文件，run 正常结束时由宿主一次性转成 Receipt 字段走 run.receipt。
 */
import type { ReceiptBlock, ReceiptParse } from './receipt-fields'
import { receiptFromObject } from './receipt-fields'
import {
  ACCEPTANCE_LIMITS,
  DELIVERABLE_LIMITS,
  OPTION_ACTION_KINDS,
} from '@workbench/protocol/entities'
import { REVIEW_LIMITS, REVIEW_SEVERITIES, FINDING_DISPOSITIONS } from '@workbench/protocol/review'
import { COMMAND_LIMITS } from '@workbench/protocol/validate'
import { THREAD_LIMITS } from '@workbench/protocol/thread'

export const MCP_SERVER_NAME = 'workbench'

/** 环境变量名：非 workbench 托管进程拉起的 MCP 子进程拿不到它们，tools/list 返回空。 */
export const MCP_ENV_RUN_ID = 'WORKBENCH_RUN_ID'
export const MCP_ENV_LEASE_ID = 'WORKBENCH_LEASE_ID'
export const MCP_ENV_TOOLS = 'WORKBENCH_MCP_TOOLS'
export const MCP_ENV_STAGED_FILE = 'WORKBENCH_MCP_STAGED_FILE'

export const MCP_TOOL_NAMES = [
  'ask_user',
  'create_notice',
  'resolve_cards',
  'schedule_recheck',
  'emit_event',
  'spawn_tasks',
  'add_note',
  'pass_gate',
  'fail_gate',
  'report_deliverables',
  'report_findings',
  'submit_addresses',
] as const

export type McpToolName = (typeof MCP_TOOL_NAMES)[number]

export interface McpToolDefinition {
  name: string
  description: string
  inputSchema: Record<string, unknown>
  /** 调用只写本轮暂存文件、不直接改内核或外部系统（宿主在 run 成功结束时统一提交），故声明只读提示。 */
  annotations: { readOnlyHint: true; destructiveHint: false }
}

/** 带 MCP 前缀的完整工具名（Claude --allowed-tools 与权限放行用）。 */
export const fullMcpToolName = (name: McpToolName): string => `mcp__${MCP_SERVER_NAME}__${name}`

export const ALL_FULL_MCP_TOOL_NAMES: readonly string[] = MCP_TOOL_NAMES.map(fullMcpToolName)

/** 暂存文件名只由 leaseId 派生：`<runId>:<attempt>` 安全字符化，不依赖模型传路径。 */
export const stagedFileNameForLease = (leaseId: string): string =>
  `${leaseId.replace(/[^A-Za-z0-9_-]/g, '_')}.json`

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value)

const str = (maxLength: number, description?: string): Record<string, unknown> => ({
  type: 'string',
  maxLength,
  ...(description === undefined ? {} : { description }),
})

const listOf = (
  items: Record<string, unknown>,
  maxItems: number,
  minItems = 0,
): Record<string, unknown> => ({
  type: 'array',
  items,
  maxItems,
  ...(minItems > 0 ? { minItems } : {}),
})

const obj = (properties: Record<string, unknown>, required: string[]): Record<string, unknown> => ({
  type: 'object',
  additionalProperties: false,
  properties,
  required,
})

const CHECK_ITEM_SCHEMA = obj(
  {
    cmd: str(COMMAND_LIMITS.gateCmd, '实际执行过的命令（逐字）'),
    exitCode: { type: 'integer', minimum: -1_000_000, maximum: 1_000_000, description: '退出码' },
    acceptance: {
      type: 'integer',
      minimum: 1,
      maximum: ACCEPTANCE_LIMITS.maxItems,
      description: '对应的验收条目序号（1 基）；与验收无关的环境检查可省略',
    },
  },
  ['cmd', 'exitCode'],
)

interface ToolSpec {
  name: McpToolName
  description: string
  schema: Record<string, unknown>
  /** 参数到回执块的映射；null 表示该调用不产生任何新字段（不应发生，全部工具都有产出）。 */
  toBlock: (args: Record<string, unknown>) => unknown
}

const singleOrWrap = (key: string, value: unknown): Record<string, unknown> => ({ [key]: [value] })

const SPECS: Record<McpToolName, ToolSpec> = {
  ask_user: {
    name: 'ask_user',
    description:
      '向人发起拍板卡（发出去后本任务本轮结束时挂起等人回答；本轮多次调用只保留最后一次）。需要人做决定、方案有歧义或不可逆操作前必须先问时使用，只提一个问题，多个待定项写进 text 分行。选项二选一或给明确候选。可选 optionActions 与 options 等长，给选项附去向：goto 阶段名 / retry 原地重跑 / await 原地等待 / close 结束归档；带任何去向的卡不过期。',
    schema: obj(
      {
        title: str(COMMAND_LIMITS.title, '要人拍板的问题标题'),
        text: str(COMMAND_LIMITS.description, '背景与需要人知道的取舍说明（可空）'),
        options: listOf(str(COMMAND_LIMITS.title, '一个候选选项'), COMMAND_LIMITS.askOptions, 1),
        optionActions: listOf(
          {
            anyOf: [
              { type: 'null' },
              obj(
                {
                  do: { type: 'string', enum: [...OPTION_ACTION_KINDS] },
                  stage: str(COMMAND_LIMITS.optionStage, '仅 goto 使用：目标阶段名'),
                },
                ['do'],
              ),
            ],
          },
          COMMAND_LIMITS.askOptions,
        ),
        key: str(COMMAND_LIMITS.id, '同一决策的稳定标识（可选）'),
      },
      ['title', 'options'],
    ),
    toBlock: (args) => ({
      ask: [
        {
          title: args.title,
          ...(args.text !== undefined ? { text: args.text } : {}),
          options: args.options,
          ...(args.optionActions !== undefined ? { optionActions: args.optionActions } : {}),
          ...(args.key !== undefined ? { key: args.key } : {}),
        },
      ],
    }),
  },
  create_notice: {
    name: 'create_notice',
    description:
      '留一条不阻塞任务、不弹桌面系统通知的知会卡（显示在工作台应用内通知区）。只写会改变人判断的重要信息，过程与待办写进最终回复正文；可多次调用记录多条知会。',
    schema: obj({ text: str(COMMAND_LIMITS.description, '一句话知会内容') }, ['text']),
    toBlock: (args) => singleOrWrap('notices', args.text),
  },
  resolve_cards: {
    name: 'resolve_cards',
    description: '关闭本运行此前开出、现已不需要人处理的旧卡片（传卡片 id 列表）。',
    schema: obj(
      { cardIds: listOf(str(COMMAND_LIMITS.id, '卡片 id'), COMMAND_LIMITS.receiptItems, 1) },
      ['cardIds'],
    ),
    toBlock: (args) => ({ resolves: args.cardIds }),
  },
  schedule_recheck: {
    name: 'schedule_recheck',
    description:
      '本轮工作已完成，约定一个 ISO 8601 时刻让工作台稍后自动重新跑一轮复查（同轮不要与 ask_user / create_notice 一起使用）。参数为 ISO 8601 时间字符串（UTC 或带时区）。',
    schema: obj({ at: str(COMMAND_LIMITS.iso, 'ISO 8601 时刻，例如 2026-11-06T09:00:00.000Z') }, [
      'at',
    ]),
    toBlock: (args) => ({ later: args.at }),
  },
  emit_event: {
    name: 'emit_event',
    description:
      '向工作台派生一个外部事件信号，命中规则时由内核决定是否建新任务（派给谁、目录由规则决定，不由你指定）。可多次调用发送多个事件。',
    schema: obj(
      {
        source: str(COMMAND_LIMITS.name, '事件来源标识'),
        type: str(COMMAND_LIMITS.name, '事件类型，例如 issues.opened'),
        subject: str(COMMAND_LIMITS.title, '事件主体'),
        summary: str(COMMAND_LIMITS.summary, '一句话摘要'),
        link: str(COMMAND_LIMITS.workdir, '相关链接'),
        dedupeKey: str(COMMAND_LIMITS.id, '去重键（相同去重键不会重复触发）'),
      },
      ['source', 'type', 'subject'],
    ),
    toBlock: (args) => ({
      events: [
        {
          source: args.source,
          type: args.type,
          subject: args.subject,
          ...(args.summary !== undefined ? { summary: args.summary } : {}),
          ...(args.link !== undefined ? { link: args.link } : {}),
          ...(args.dedupeKey !== undefined ? { dedupeKey: args.dedupeKey } : {}),
        },
      ],
    }),
  },
  spawn_tasks: {
    name: 'spawn_tasks',
    description:
      '在当前任务所属工作流与线程内派生子任务。只写拆成哪件事，派给谁与目录由工作台决定；本轮结束后才生效。可多次追加。',
    schema: obj(
      {
        tasks: listOf(
          obj(
            {
              subject: str(COMMAND_LIMITS.title, '子任务标题'),
              summary: str(COMMAND_LIMITS.description, '子任务说明与验收预期'),
              stageId: str(COMMAND_LIMITS.id, '指定阶段 id（可选）'),
              key: str(COMMAND_LIMITS.id, '幂等/归并键（可选）'),
              batch: {
                type: 'integer',
                minimum: 1,
                maximum: COMMAND_LIMITS.spawnBatchMax,
                description: '同批次标识（可选）',
              },
            },
            ['subject'],
          ),
          COMMAND_LIMITS.spawnItems,
          1,
        ),
      },
      ['tasks'],
    ),
    toBlock: (args) => ({ spawn: args.tasks }),
  },
  add_note: {
    name: 'add_note',
    description:
      '往当前任务所在线程写一条笔记（留给后续阶段或协作者读的结论/提醒，一条一句）。可多次追加。',
    schema: obj({ text: str(THREAD_LIMITS.noteText, '笔记内容') }, ['text']),
    toBlock: (args) => singleOrWrap('notes', args.text),
  },
  pass_gate: {
    name: 'pass_gate',
    description:
      '闸门判定为通过。只在闸门阶段结束前调用：必须给真跑过的证据 checks，每条 cmd 非空、exitCode 为整数（通过判定要求全为 0），有验收清单时每条验收对应一条带 acceptance 序号的记录。提交后用文字总结复核结论，不要再改代码。',
    schema: obj({ checks: listOf(CHECK_ITEM_SCHEMA, COMMAND_LIMITS.gateChecks, 1) }, ['checks']),
    toBlock: (args) => ({ verdict: 'pass', checks: args.checks }),
  },
  fail_gate: {
    name: 'fail_gate',
    description:
      '闸门判定为不通过（fail），把闸门阶段的工作打回修复。判 fail 前必须先用 report_findings 报出至少一条 blocker / high 阻断项，否则内核拒收（按无结论补回执）；在最终回复正文写清哪条验收没过、附什么证据。调用后结束本轮，不要自行修改代码。',
    schema: obj(
      { reason: str(COMMAND_LIMITS.description, '未通过的验收条目与原因摘要（可选）') },
      [],
    ),
    toBlock: () => ({ verdict: 'fail' }),
  },
  report_deliverables: {
    name: 'report_deliverables',
    description:
      '汇报本阶段交付给下游的坐标（分支、基线、工作树、提交、改动文件与门禁结果）。使用独立 git worktree 交付时务必写 worktree 绝对路径，供下游脚本阶段切入。',
    schema: obj(
      {
        branch: str(DELIVERABLE_LIMITS.maxChars, '交付分支'),
        base: str(DELIVERABLE_LIMITS.maxChars, '基线分支'),
        worktree: str(DELIVERABLE_LIMITS.maxChars, '工作树绝对路径'),
        commits: listOf(str(DELIVERABLE_LIMITS.maxChars), DELIVERABLE_LIMITS.maxCommits),
        files: listOf(str(DELIVERABLE_LIMITS.maxChars), DELIVERABLE_LIMITS.maxFiles),
        gates: listOf(CHECK_ITEM_SCHEMA, COMMAND_LIMITS.gateChecks),
      },
      [],
    ),
    toBlock: (args) => {
      const deliverables: Record<string, unknown> = {}
      for (const key of ['branch', 'base', 'worktree', 'commits', 'files', 'gates'] as const) {
        if (args[key] !== undefined) deliverables[key] = args[key]
      }
      return { deliverables }
    },
  },
  report_findings: {
    name: 'report_findings',
    description:
      '汇报评审发现的问题清单（供后续修复阶段逐条处理）。blocker / high 是阻断项，不处置不推进；medium / low 仅留痕。评审严重度映射：Critical→blocker、Required→high、Optional→medium、Nit→low。requiredAction 写清「复跑什么、看到什么算修好」。至少给一项；无问题则不调用。多次调用以最后一次完整清单为准。',
    schema: obj(
      {
        findings: listOf(
          obj(
            {
              key: str(REVIEW_LIMITS.key, '小标，例如 R1（不得重复）'),
              severity: { type: 'string', enum: [...REVIEW_SEVERITIES] },
              location: str(REVIEW_LIMITS.location, '文件与行号位置'),
              claim: str(REVIEW_LIMITS.claim, '问题描述'),
              evidence: str(REVIEW_LIMITS.evidence, '证据（复现输出或代码片段）'),
              requiredAction: str(REVIEW_LIMITS.requiredAction, '要求的修复动作与验收方式'),
            },
            ['key', 'severity', 'claim', 'requiredAction'],
          ),
          REVIEW_LIMITS.maxFindings,
          1,
        ),
      },
      ['findings'],
    ),
    toBlock: (args) => ({ findings: args.findings }),
  },
  submit_addresses: {
    name: 'submit_addresses',
    description:
      '逐条回应评审报告中的问题：fixed 必须带 checkRef（指向退出码为 0 的检查命令，与历史或本轮 checks 中某条 cmd 完全一致）；rejected / deferred 必须写 note 理由。阻断项漏回应任务不会推进。',
    schema: obj(
      {
        addresses: listOf(
          obj(
            {
              findingId: str(COMMAND_LIMITS.id, '问题 id（<报告id>#<key>）'),
              disposition: { type: 'string', enum: [...FINDING_DISPOSITIONS] },
              checkRef: str(COMMAND_LIMITS.gateCmd, 'fixed 必填：验证通过的命令原文'),
              note: str(REVIEW_LIMITS.note, 'rejected / deferred 必填：处置理由'),
            },
            ['findingId', 'disposition'],
          ),
          REVIEW_LIMITS.maxAddresses,
          1,
        ),
      },
      ['addresses'],
    ),
    toBlock: (args) => ({ addresses: args.addresses }),
  },
}

/** 声明只写暂存、不改外部世界，避免 Claude plan 模式（read-only 轮）把回执工具误判为副作用调用。 */
export const MCP_READONLY_NOTE =
  '本工具只暂存工作台回执，不修改代码或外部系统，只读阶段也可直接调用。'

/** 去掉模型未传的 undefined 字段，保证 zod/JSON schema 层面 optional 与校验层一致。 */
export function listMcpToolDefinitions(names: readonly string[]): McpToolDefinition[] {
  const wanted = new Set(names)
  return MCP_TOOL_NAMES.filter((name) => wanted.has(name)).map((name) => ({
    name: SPECS[name].name,
    description: `${SPECS[name].description} ${MCP_READONLY_NOTE}`,
    inputSchema: SPECS[name].schema,
    annotations: { readOnlyHint: true, destructiveHint: false },
  }))
}

/** 解析环境变量 WORKBENCH_MCP_TOOLS（逗号分隔的工具名），忽略未知与重复项。 */
export function parseMcpToolNames(raw: string | undefined): McpToolName[] {
  if (raw === undefined || raw.trim() === '') return []
  const tokens = raw.split(',').map((token) => token.trim())
  return MCP_TOOL_NAMES.filter((name) => tokens.includes(name))
}

/**
 * 把一次工具调用参数映射成回执字段并复用 receipt-fields 做完整语义校验。
 * 返回 block 为 null 表示参数不合法（dropped 带可读原因），调用方必须回 isError 且不写暂存。
 */
export function stagedToolInput(name: string, args: unknown): ReceiptParse {
  const spec = isMcpToolName(name) ? SPECS[name] : undefined
  if (spec === undefined) return { block: null, dropped: [] }
  if (!isRecord(args)) {
    return { block: null, dropped: [{ key: receiptKeyOf(spec.name), reason: '参数必须是对象' }] }
  }
  if (spec.name === 'pass_gate' && (!Array.isArray(args.checks) || args.checks.length === 0)) {
    return {
      block: null,
      dropped: [
        { key: 'checks', reason: 'checks: 至少给一条 { cmd, exitCode } 证据（不能空数组）' },
      ],
    }
  }
  const mapped = spec.toBlock(args)
  const result = receiptFromObject(mapped)
  if (
    spec.name === 'pass_gate' &&
    result.block?.checks?.some((check) => check.exitCode !== 0) === true
  ) {
    return {
      block: null,
      dropped: [
        {
          key: 'checks',
          reason: 'pass_gate: 判 pass 时 checks 每条的 exitCode 必须为 0；未通过请改用 fail_gate',
        },
      ],
    }
  }
  if (result.block !== null && result.dropped.length === 0) return result

  if (result.dropped.length > 0) return { block: null, dropped: result.dropped }
  return {
    block: null,
    dropped: [{ key: receiptKeyOf(spec.name), reason: `${spec.name}: 参数不合法` }],
  }
}

export function isMcpToolName(name: string): name is McpToolName {
  return (MCP_TOOL_NAMES as readonly string[]).includes(name)
}

const receiptKeyOf = (name: McpToolName): keyof ReceiptBlock => {
  switch (name) {
    case 'ask_user':
      return 'ask'
    case 'create_notice':
      return 'notices'
    case 'resolve_cards':
      return 'resolves'
    case 'schedule_recheck':
      return 'later'
    case 'emit_event':
      return 'events'
    case 'spawn_tasks':
      return 'spawn'
    case 'add_note':
      return 'notes'
    case 'pass_gate':
      return 'checks'
    case 'fail_gate':
      return 'verdict'
    case 'report_deliverables':
      return 'deliverables'
    case 'report_findings':
      return 'findings'
    case 'submit_addresses':
      return 'addresses'
  }
}

const dedupeStrings = (items: readonly string[]): string[] => [...new Set(items)]

/**
 * 同一工具重复调用的合并口径：
 * - 单值槽位（ask_user、schedule_recheck、pass_gate/fail_gate、report_deliverables、report_findings）后写覆盖前写；
 * - 累积槽位（create_notice、resolve_cards、emit_event、spawn_tasks、add_note、submit_addresses）追加并去重；
 * - pass_gate 覆盖 checks 并设 verdict=pass；fail_gate 设 verdict=fail 且清掉旧 checks。
 */
export function mergeToolReceiptBlock(
  existing: ReceiptBlock,
  name: McpToolName,
  incoming: ReceiptBlock,
): ReceiptBlock {
  const next: ReceiptBlock = { ...existing }
  switch (name) {
    case 'ask_user':
      next.ask = incoming.ask
      break
    case 'create_notice':
      next.notices = dedupeStrings([...(existing.notices ?? []), ...(incoming.notices ?? [])])
      break
    case 'resolve_cards':
      next.resolves = dedupeStrings([...(existing.resolves ?? []), ...(incoming.resolves ?? [])])
      break
    case 'schedule_recheck':
      next.later = incoming.later
      break
    case 'emit_event': {
      const merged = [...(existing.events ?? []), ...(incoming.events ?? [])]
      const seen = new Set<string>()
      next.events = merged.filter((event) => {
        const fingerprint = JSON.stringify(event)
        if (seen.has(fingerprint)) return false
        seen.add(fingerprint)
        return true
      })
      break
    }
    case 'spawn_tasks':
      next.spawn = [...(existing.spawn ?? []), ...(incoming.spawn ?? [])].slice(
        0,
        COMMAND_LIMITS.spawnItems,
      )
      break
    case 'add_note':
      next.notes = dedupeStrings([...(existing.notes ?? []), ...(incoming.notes ?? [])])
      break
    case 'pass_gate':
      next.verdict = 'pass'
      next.checks = incoming.checks
      break
    case 'fail_gate':
      next.verdict = 'fail'
      delete next.checks
      break
    case 'report_deliverables':
      next.deliverables = incoming.deliverables
      break
    case 'report_findings':
      next.findings = incoming.findings
      break
    case 'submit_addresses': {
      const merged = [...(existing.addresses ?? []), ...(incoming.addresses ?? [])]
      const byId = new Map<string, (typeof merged)[number]>()
      for (const entry of merged) byId.set(entry.findingId, entry)
      next.addresses = [...byId.values()]
      break
    }
  }
  return next
}

/** 暂存文件中的形状守卫：非对象/空对象一律视为没有暂存。 */
export function parseStagedBlock(value: unknown): ReceiptBlock | null {
  const result = receiptFromObject(value)
  return result.dropped.length === 0 ? result.block : null
}

export const STAGED_RECEIPT_NOTE = '已暂存，本轮正常结束时提交给工作台生效。'
