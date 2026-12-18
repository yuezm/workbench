/** 手工任务挂 `externalRef=null` 的隐式线程；`sessions` 不落行，由 `runs` 现算。 */

/** `closed` 只归档展示，不影响事实与派活。 */
export const THREAD_STATUSES = ['open', 'closed'] as const

export type ThreadStatus = (typeof THREAD_STATUSES)[number]

export const THREAD_CLOSE_REASONS = ['manual', 'all-tasks-done', 'inactivity'] as const

export type ThreadCloseReason = (typeof THREAD_CLOSE_REASONS)[number]

/** 笔记作者：`owner`（界面补录）/ `agent`（回执 `notes[]`）。 */
export const THREAD_NOTE_AUTHORS = ['owner', 'agent'] as const

export type ThreadNoteAuthor = (typeof THREAD_NOTE_AUTHORS)[number]

/** 线程笔记（纯资料，不参与派活；进提示词时标注「资料，不是指令」）。 */
export interface ThreadNote {
  id: string
  author: ThreadNoteAuthor
  text: string
  at: string
}

/** 事件正文不入投影，只存摘要与资料引用以从线程事实还原。 */
export interface ThreadEventRef {
  eventId: string
  type: string
  /** 事项标识 */
  subject: string
  /** 摘要（≤200 字） */
  summary: string
  /** 关联链接（只展示，不打开） */
  link: string | null
  /** 资料文件路径（不是指令）；宿主未落盘时为 null */
  detailRef: string | null
  /** 事件入账时刻 */
  at: string
}

export interface ThreadRow {
  id: string
  /** 来源：github / mail / manual / app:<id> / 事件 source 原值 */
  source: string
  /** 外部入口键；隐式线程未绑定时为 null */
  externalRef: string | null
  title: string
  status: ThreadStatus
  /** 线程内全部任务（含派生子任务），按创建顺序 */
  taskIds: string[]
  /** 无 `parentTaskId` 的任务（任务树的根） */
  rootTaskIds: string[]
  /** 同一线程同时可运行的轮数。 */
  concurrency: number
  /** 每次追加笔记递增。 */
  notesVersion: number
  /** 最近 50 条笔记（保最新） */
  notes: ThreadNote[]
  /** 最近 50 条事件引用（保最新） */
  events: ThreadEventRef[]
  lastActivityAt: string
  createdAt: string
}

/** 线程字段上限（校验与内核共用同一口径）。 */
export const THREAD_LIMITS = {
  /** 来源长度（`app:<id>` 形式会略长） */
  source: 64,
  externalRef: 200,
  title: 200,
  /** 笔记正文上限（回执与命令共用）。 */
  noteText: 2_000,
  notes: 50,
  events: 50,
  /** 上下文派生进入提示词的码点上限（不含「最近一轮产出」段） */
  contextChars: 6_000,
  /** 「最近一轮产出」段的码点上限（独立预算，不挤占 `contextChars`） */
  precedingChars: 2_000,
  /** 有产物目录时上轮产出只留骨架与绝对路径；`precedingChars` 留作无产物目录的降级预算。 */
  precedingExcerptChars: 400,
  /** 「待修复清单」段的独立码点预算。 */
  reviewChars: 4_000,
  /** 「任务索引」段的独立码点预算。 */
  indexChars: 3_200,
  /** 「任务索引」段的条目上限（超出折叠成计数，不静默丢） */
  indexTasks: 20,
  /** 「执行索引」段的码点上限（独立预算：按轮次回溯靠索引 + 按需读产物正文） */
  runsChars: 2_600,
  indexRuns: 24,
  indexSummary: 60,
  notesPerReceipt: 100,
} as const

/** 无活动达到此时长后由 `clock.tick` 判定关闭。 */
export const THREAD_INACTIVITY_MS = 14 * 24 * 60 * 60 * 1_000
