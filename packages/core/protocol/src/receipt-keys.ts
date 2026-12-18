/** 回执键、提示词顺序与解析白名单共用此定义，避免三处漂移。 */

export const RECEIPT_KEYS = [
  'ask',
  'notices',
  'resolves',
  'later',
  'events',
  'spawn',
  'notes',
  'verdict',
  'checks',
  'deliverables',
  'findings',
  'addresses',
] as const

export type ReceiptKey = (typeof RECEIPT_KEYS)[number]

export interface ReceiptKeyDoc {
  text: string
  shape: string
}

export const RECEIPT_KEY_DOCS: Record<ReceiptKey, ReceiptKeyDoc> = {
  ask: {
    text: '要人拍板。发出去即挂起等回答；一轮只发一张，同一决策的多个待定项写进 `text` 分行。',
    shape: '[{"title":"选一个","text":"用 A 还是 B？","options":["A","B"],"key":"plan"}]',
  },
  notices: {
    text: '不弹通知的知会。只写会改变判断的一句话，过程与待办写正文。',
    shape: '["已完成依赖安装"]',
  },
  resolves: {
    text: '关掉不再需要的旧卡片。填卡片 id。',
    shape: '["card-id"]',
  },
  later: {
    text: '约一个 ISO 8601 时刻再跑一轮。同块出现 `ask` / `notices` 时不生效。',
    shape: '"2026-11-06T09:00:00.000Z"',
  },
  events: {
    text: '派生事件。`source` / `type` / `subject` 必填，命中规则才建任务。',
    shape: '[{"source":"agent","type":"issues.opened","subject":"issue-1","summary":"发现新问题"}]',
  },
  spawn: {
    text: '派子任务。只写拆成哪件事，派给谁、放哪个目录由内核定。',
    shape: '[{"subject":"实现登录页","summary":"含表单与校验","stageId":"st-2","key":"login"}]',
  },
  notes: {
    text: '线程笔记。一条一句。',
    shape: '["先跑测试再提交"]',
  },
  verdict: {
    text: '闸门结论：`pass` 或 `fail`。`pass` 必须带全 0 的 `checks`；`fail` 不需要证据（失败本身就是要修），在正文写清哪条没过。',
    shape: '{"verdict":"pass","checks":[{"cmd":"pnpm check","exitCode":0}]}',
  },
  checks: {
    text: '闸门证据：**真的执行过**的命令与退出码（不许编造）。`verdict` 为 `pass` 时每条 `exitCode` 必须是 0。',
    shape: '[{"cmd":"pnpm check","exitCode":0,"acceptance":1}]',
  },
  deliverables: {
    text: '阶段交付物：交给下游的坐标（分支 / 基线 / 工作树 / 提交 / 文件 / 门禁）。用 git worktree 交付时务必写 `worktree`（绝对路径），下游脚本阶段会切到该树执行；没有产出的项省略或写 null，别把过程写进来。',
    shape:
      '{"branch":"feat/x","base":"develop","worktree":"D:\\\\repo\\\\.worktrees\\\\feat-x","commits":["57be895"],"files":["src/a.ts"],"gates":[{"cmd":"pnpm check","exitCode":0}]}',
  },
  findings: {
    text: '评审待改项。`severity` 只接受 blocker / high / medium / low（Critical→blocker、Required→high、Optional→medium、Nit→low；写别的词该键被忽略，不影响同块其它键）。**blocker / high 是阻断项**（不处置就不推进）；medium / low 只留痕，不要求处置。`requiredAction` 写成「复跑什么、看到什么算修好」。',
    shape:
      '[{"key":"R1","severity":"blocker","location":"src/a.ts:42","claim":"...","requiredAction":"..."}]',
  },
  addresses: {
    text: '对上轮 `findings` 逐条回应。`fixed` 带 `checkRef`（指向退出码 0 的 `checks` 命令：本块里的，或该报告此前入行的），`rejected` / `deferred` 写 `note`；**阻断项（blocker / high）漏回应不推进**，建议项（medium / low）可回可不回。',
    shape:
      '[{"findingId":"<报告id>#R1","disposition":"fixed","checkRef":"pnpm check","note":"..."}]',
  },
}

export const RECEIPT_LIMITS_LINE =
  '上限：`ask` / `notices` / `resolves` / `events` / `notes` 各 100 项，`findings` / `addresses` 各 200 项，`spawn` 32 项，`checks` 32 条，`deliverables` 的 `commits` 20 项 / `files` 40 项 / `gates` 32 条，`options` 最多 20 项；`title` ≤200、`text` / `evidence` ≤2000、`summary` ≤200、`claim` / `requiredAction` / `note` ≤500、`key` ≤32 字。'

export const BASE_RECEIPT_KEYS: readonly ReceiptKey[] = [
  'ask',
  'notices',
  'resolves',
  'later',
  'events',
  'spawn',
]

/** 聊天轮没有阶段与线程，只开放通用出口，避免诱导模型填无效键。 */
export const CHAT_RECEIPT_KEYS: readonly ReceiptKey[] = BASE_RECEIPT_KEYS
