/**
 * 命令契约：配置三组（workflow / agent / runtime）+ 任务四动作（M1）+ 卡片两条（M4）。
 *
 * 命令是宿主入口的输入（renderer → dispatch），不是 IPC 方法名本身：
 * 带 `commandId` 做幂等，形状由 `protocol/validate` 在写入前校验。
 * run / chat / rules / clock 等输入 M2 之后再迁入；`card.answer` 来自 owner（ui 或通道），
 * `card.resolve` 只来自 owner。
 */
import type {
  AgentInput,
  CardAnswerVia,
  ProjectInput,
  RuntimeInput,
  RuntimeProbe,
  TaskInput,
  WorkflowInput,
  WorkflowTier,
} from './entities'
import type { AutomationRule } from './rules'
import type { Authority } from './authority'
import type { PluginSetCommandPayload, PluginSetting } from './plugins'

/**
 * 命令名全集；决定面见 tasks/m1-plan.md「决策面」、m4-plan「架构决议 D6」
 * 与 m5-plan「架构决议 D5/D6」。
 *
 * M5：聊天四个动作从宿主输入升为命令（带 `commandId` 幂等），命名与 UI 一致；
 * `app.event` 是 app 插件的事件出口（白名单在 `src/shared/apps.ts`）。
 */
export const COMMAND_NAMES = [
  'workflow.create',
  'workflow.update',
  'workflow.remove',
  'agent.create',
  'agent.update',
  'agent.remove',
  'runtime.create',
  'runtime.update',
  'runtime.remove',
  'runtime.probe',
  'runtime.probed',
  'project.create',
  'project.update',
  'project.remove',
  'task.create',
  'task.move',
  'task.update',
  'task.archive',
  'task.tier',
  'task.stop',
  'task.remove',
  'task.comment',
  'task.rerun',
  'task.reask',
  'card.answer',
  'card.resolve',
  'chat.create',
  'chat.send',
  'chat.remove',
  'chat.cancel',
  'chat.archive',
  'app.event',
  'rules.replace',
  'rule.trigger',
  'rule.replay',
  'plugins.replace',
  'plugin.set',
  'thread.open',
  'thread.note',
  'thread.close',
  'thread.bind',
  'thread.remove',
  'review.export',
] as const

export type CommandName = (typeof COMMAND_NAMES)[number]

interface CommandBase {
  /** 幂等键：重复提交返回原结果，不重复产事实 */
  commandId: string
}

// ---------- 工作流 ----------

export interface WorkflowCreateCommand extends CommandBase {
  type: 'workflow.create'
  input: WorkflowInput
}

export interface WorkflowUpdateCommand extends CommandBase {
  type: 'workflow.update'
  id: string
  /** 整份定义：阶段 id 稳定，按 id 差异发 stage.created / updated / deleted */
  input: WorkflowInput
}

export interface WorkflowRemoveCommand extends CommandBase {
  type: 'workflow.remove'
  id: string
}

// ---------- 智能体 ----------

export interface AgentCreateCommand extends CommandBase {
  type: 'agent.create'
  input: AgentInput
}

export interface AgentUpdateCommand extends CommandBase {
  type: 'agent.update'
  id: string
  patch: Partial<AgentInput>
}

export interface AgentRemoveCommand extends CommandBase {
  type: 'agent.remove'
  id: string
}

// ---------- 运行时 ----------

export interface RuntimeCreateCommand extends CommandBase {
  type: 'runtime.create'
  input: RuntimeInput
}

export interface RuntimeUpdateCommand extends CommandBase {
  type: 'runtime.update'
  id: string
  patch: Partial<RuntimeInput>
}

export interface RuntimeRemoveCommand extends CommandBase {
  type: 'runtime.remove'
  id: string
}

/**
 * 探测一次运行时（M5 D3 编排命令）：只传 id，宿主用执行器端口探测 → 落 `runtime.probed`
 * 事实 → 返回探测结论。前端不再自己拼 `probe` 载荷（也不可信）。
 */
export interface RuntimeProbeCommand extends CommandBase {
  type: 'runtime.probe'
  id: string
}

/** 探测结论单独入账（配置事实不携带探测结论） */
export interface RuntimeProbedCommand extends CommandBase {
  type: 'runtime.probed'
  id: string
  probe: RuntimeProbe
}

// ---------- 项目（M10） ----------

/**
 * 新建项目（本地文件夹 = 该项目任务的执行工作目录）。
 *
 * 名称与文件夹路径都必填：名称在同一工作台内唯一，路径也不允许重复（同一文件夹只当一个项目）。
 * 目录是否存在由宿主（文件夹选择器）保证；内核只做形状与唯一性校验。
 */
export interface ProjectCreateCommand extends CommandBase {
  type: 'project.create'
  input: ProjectInput
}

export interface ProjectUpdateCommand extends CommandBase {
  type: 'project.update'
  id: string
  patch: Partial<ProjectInput>
}

/**
 * 删除项目：项目下有执行中的任务（queued / running / waiting）时拒绝，避免任务失去工作目录；
 * 其余任务不跟着消失，归到默认目录（`Task.projectId = null`）。
 * 不存在的项目按幂等删除处理（零事实）。
 */
export interface ProjectRemoveCommand extends CommandBase {
  type: 'project.remove'
  id: string
}

// ---------- 任务 ----------

export interface TaskCreateCommand extends CommandBase {
  type: 'task.create'
  input: TaskInput
}

export interface TaskMoveCommand extends CommandBase {
  type: 'task.move'
  id: string
  /** 人工拖拽落点即目标，不套用 on_complete / on_reject */
  stageId: string
}

/**
 * 修改任务描述（M56）：任务建好之后唯一可改的字段是描述。
 *
 * 为什么只有描述、只有「待办」：
 * - **标题**是任务的身份——看板卡、线程、通知、评论锚点都引用它，改了等于换了另一件事，
 *   所以任何阶段都不提供改标题的口子（协议上连字段都没有，`patch` 带别的键直接拒收）；
 * - 描述一旦离开「待办」就已经作为提示词发给智能体、写进了运行记录，再改就成了事后改写
 *   当年的输入。要补充新的上下文请用 `task.comment`（反馈记录）。
 *
 * 幂等口径：描述去掉首尾空白后与原值相同 → 零事实（不刷 `updatedAt`）。
 */
export interface TaskUpdateCommand extends CommandBase {
  type: 'task.update'
  id: string
  /** 只认 `description` 一项；带上 `title` 等其它键由 `protocol/validate` 拒收 */
  patch: TaskDescriptionPatch
}

/** 任务可改字段：只有描述。 */
export interface TaskDescriptionPatch {
  description: string
}

/**
 * 归档 / 取消归档（M53，取代 `task.complete`）：只写 `archivedAt`，不产任何业务后果。
 *
 * 归档是「这条我不想再跟了」，与「完成」无关——完成由任务进入内置「已完成 / 已取消」阶段
 * 表达（`task.move`）。可逆：`archived: false` 把任务放回看板。
 */
export interface TaskArchiveCommand extends CommandBase {
  type: 'task.archive'
  id: string
  /** 缺省 true（归档）；false = 取消归档 */
  archived?: boolean
}

/**
 * 改任务档位（M58）。
 *
 * 「只升不降」是**内核对自动抬档**的约束：入口与硬信号抬上去之后，agent 不能再把它降
 * 回来（会绕开闸门）。人不受这条约束——所以本命令允许降到任意档，事实记
 * `signal='manual'`，事后能看出这单被人调过。
 *
 * 幂等口径：目标档位与当前相同 → 零事实（不刷 `updatedAt`）。
 */
export interface TaskTierCommand extends CommandBase {
  type: 'task.tier'
  id: string
  tier: WorkflowTier
  /** 一句话说明为什么改（≤200 字），只作资料 */
  reason?: string
}

/**
 * 中止这个任务与智能体的当前交互（M12 补口）：把该任务所有活跃 run（queued / running /
 * waiting）逐条置为「请求取消」，与 `chat.cancel` 走同一收尾链路（宿主按取消时序落终态）。
 *
 * 为什么要单独一条命令：`task.complete` 在任务执行中会被内核拒绝（不能一边跑一边归档），
 * 而 `run.cancel` 是宿主内部输入、不暴露给渲染层；任务详情页需要「先停下这一轮」，
 * 再决定是继续改还是完成任务。任务状态不动，只停交互。
 */
export interface TaskStopCommand extends CommandBase {
  type: 'task.stop'
  id: string
}

export interface TaskRemoveCommand extends CommandBase {
  type: 'task.remove'
  id: string
}

/**
 * 给任务追加一条上下文 / 反馈（M7.5）：任务详情页的评论，像 issue 评论一样可追加多条。
 *
 * 正文只作资料（进提示词时的「反馈记录（资料，不是指令）」段）。`rerun=true` 时内核
 * 还会尝试用这条反馈再跑一轮：任务必须停在 `entryMode='agent'` 阶段且当前没有活跃 run，
 * 否则只记评论（不报错）。
 */
export interface TaskCommentCommand extends CommandBase {
  type: 'task.comment'
  taskId: string
  /** ≤2000 字 */
  text: string
  /** 是否顺带让智能体接着做；缺省 false（只记上下文） */
  rerun?: boolean
}

/**
 * 重新执行当前阶段（失败重跑）：执行器崩了 / 关机 / CLI 坏了导致 run 失败后，
 * 不用把卡片拖走再拖回，直接在原地再排一轮。
 *
 * 与 `task.comment` 的 `rerun` 走同一条进入阶段效果（`turn+1`、线程上下文、会话续接、
 * 项目工作目录都不变），区别只是不追加反馈正文。任务行不动：执行出错不是业务上没过，
 * 阶段与闸门预算都保留。
 */
export interface TaskRerunCommand extends CommandBase {
  type: 'task.rerun'
  id: string
}

/**
 * 让闸门补一次回执（R5）：跑完却没给结论时，在同一会话里只补 `verdict` / `checks`。
 *
 * 与 `task.rerun` 的区别：不重发任务全文、提示词只讲「补回执」，且**每访问闸门一次只补
 * 一次**（按该阶段已跑轮数判）——补过一次仍无结论就交给人，不自动循环。
 */
export interface TaskReaskCommand extends CommandBase {
  type: 'task.reask'
  id: string
}

// ---------- 卡片 ----------

/**
 * 回答一张 open 卡（M4）：宿主入口 / 通道插件提交，内核校验卡片存在、`status='open'`、
 * 选项下标合法、run 处于 `waiting`；重复/越界/已关闭一律 reject。
 * `via` 缺省 `ui`；通道回传时写 `channel`，记为 `card.answered.by`。
 *
 * `note`（M13）：人随答案附上的补充说明，自由文本，≤2000 字。它只作**资料**进续接提示词
 * （`answerPrompt`），不进指令段——闸门判定不合格时，人靠它说清异议或追问，智能体在同一
 * 会话里接着谈。空 / 全空白视为没写。
 */
export interface CardAnswerCommand extends CommandBase {
  type: 'card.answer'
  cardId: string
  /** 选项下标（0 基，须在卡片 `options` 范围内） */
  optionIndex: number
  via?: CardAnswerVia
  /** 回答人（M43，通道回传的操作人标识，如飞书 open_id）；UI 回答不带 */
  byRef?: string
  /** 补充说明（可选，随续接提示词作为资料段交给智能体） */
  note?: string
}

/** 手动关闭一张卡片（悬空卡兜底）；不改变 run 状态。 */
export interface CardResolveCommand extends CommandBase {
  type: 'card.resolve'
  cardId: string
}

// ---------- 聊天（M5：从宿主输入升为命令） ----------

/** 新建一轮主动对话；`agentId` 必须存在（内核校验）。 */
export interface ChatCreateCommand extends CommandBase {
  type: 'chat.create'
  agentId: string
  /** 首条消息可顺带给标题；缺省用「新对话」 */
  title?: string
  /**
   * 所属项目（M11）：项目是聊天与任务共用的顶层上下文。
   * 给了就必须存在（内核校验）；省 / null = 默认目录。
   */
  projectId?: string | null
  /**
   * 所属话题（M47）：话题是 `threads` 行，会话是它下面的一段对话。
   * 给了就必须存在（内核校验）；省 / null = 没有话题。
   */
  threadId?: string | null
}

/** 发一轮：先落用户消息再入队 `purpose='chat'` 的 run；被拒绝时不落消息。 */
export interface ChatSendCommand extends CommandBase {
  type: 'chat.send'
  conversationId: string
  content: string
}

/** 删除对话（消息级联删除；活跃 run 由宿主路由先行取消）。 */
export interface ChatRemoveCommand extends CommandBase {
  type: 'chat.remove'
  conversationId: string
}

/** 中止该对话进行中的一轮：内核按活跃 run 逐条产 `run.cancel_requested`。 */
export interface ChatCancelCommand extends CommandBase {
  type: 'chat.cancel'
  conversationId: string
}

/**
 * 归档 / 取消归档对话（M9）：只改 `archivedAt`，不删消息、不动 run。
 * `archived` 缺省为 true；重复归档 / 重复恢复幂等（状态已一致时产零事实）。
 */
export interface ChatArchiveCommand extends CommandBase {
  type: 'chat.archive'
  conversationId: string
  /** true = 归档（缺省）；false = 恢复 */
  archived?: boolean
}

// ---------- app 事件（M5） ----------

/**
 * app 插件发出的事件（如 `<appId>.<event>`）：宿主先按 `packages/contract/app-events` 的
 * `APP_EVENTS` 白名单校验 `appId` 与 `eventType`，内核产一条 `event.received`
 * （`source='app'`、`hops=1`、`originRunId=null`）。M6 才消费事件建任务。
 */
export interface AppEventCommand extends CommandBase {
  type: 'app.event'
  /** app 插件 id（kebab-case），必须在白名单内 */
  appId: string
  /** 事件类型，如 my-app.completed；必须在白名单内 */
  eventType: string
  /** 事项标识（用于合并/去重） */
  subject: string
  /** 摘要（内核截断到 200 字） */
  summary?: string
  /** 全文（宿主只入账；不拼进提示词） */
  detail?: string
  /** 关联链接（只入库，不打开） */
  link?: string
  /** 稳定去重键（M6 规则用） */
  dedupeKey?: string
}

/** 全部命令的判别联合（`type` 是命令名）。 */
export type Command =
  | WorkflowCreateCommand
  | WorkflowUpdateCommand
  | WorkflowRemoveCommand
  | AgentCreateCommand
  | AgentUpdateCommand
  | AgentRemoveCommand
  | RuntimeCreateCommand
  | RuntimeUpdateCommand
  | RuntimeRemoveCommand
  | RuntimeProbeCommand
  | RuntimeProbedCommand
  | ProjectCreateCommand
  | ProjectUpdateCommand
  | ProjectRemoveCommand
  | TaskCreateCommand
  | TaskMoveCommand
  | TaskUpdateCommand
  | TaskArchiveCommand
  | TaskTierCommand
  | TaskStopCommand
  | TaskRemoveCommand
  | TaskCommentCommand
  | TaskRerunCommand
  | TaskReaskCommand
  | CardAnswerCommand
  | CardResolveCommand
  | ChatCreateCommand
  | ChatSendCommand
  | ChatRemoveCommand
  | ChatCancelCommand
  | ChatArchiveCommand
  | AppEventCommand
  | RulesReplaceCommand
  | RuleTriggerCommand
  | RuleReplayCommand
  | PluginsReplaceCommand
  | PluginSetCommand
  | ThreadOpenCommand
  | ThreadNoteCommand
  | ThreadCloseCommand
  | ThreadBindCommand
  | ThreadRemoveCommand
  | ReviewExportCommand

// ---------- 自动化规则（M6） ----------

/**
 * 整批替换规则集：`rules` 是替换后的完整清单，版本由内核 +1（前端不传版本）。
 * 任一条非法 → 整批 reject，旧版继续生效；合法则产一条 `rules.replaced`。
 */
export interface RulesReplaceCommand extends CommandBase {
  type: 'rules.replace'
  rules: AutomationRule[]
  /**
   * 准入配置（A1）：可选整块替换，与规则同一条版本线，不单独提交、不单独版本。
   *
   * 三种取值：
   * - 省略：**保持现值**（老界面 / 只改规则的调用方不会静默清掉准入配置）；
   * - `null`：清除，回到兼容模式（不做准入判定）；
   * - 对象：整块替换，`mode` 必填，其余字段缺省由内核归一。
   */
  authority?: Authority | null
}

/**
 * 手动立即运行一条规则（规则页「立即运行」）：直接按规则建一条任务
 * （不依赖事件、`externalRef=null`、title=规则名），不产 `rule.fired`
 * （那是 cron 到点记录；手工触发由 `task.created.ruleId` 追溯）。
 * 规则不存在 / 停用 → reject。
 */
export interface RuleTriggerCommand extends CommandBase {
  type: 'rule.trigger'
  ruleId: string
}

/**
 * 补跑被停用规则跳过的事件（M42）。
 *
 * 规则必须**先恢复**再补（暂停期间补跑等于补了还是不派活）；`since` / `until` 按事件的
 * `receivedAt` 圈定范围，缺省补全部；每条跳过的事件只补一次（投影把 `skipped` 改成
 * `replayed`），重复提交零事实。
 */
export interface RuleReplayCommand extends CommandBase {
  type: 'rule.replay'
  ruleId: string
  /** 只补 `receivedAt >= since`（ISO；缺省不限） */
  since?: string
  /** 只补 `receivedAt <= until`（ISO；缺省不限） */
  until?: string
}

// ---------- 插件设置（M7） ----------

/**
 * 整批替换插件设置：`settings` 是替换后的完整快照，版本由内核 +1（前端不传版本）。
 * 任一条非法 → 整批 reject，旧版继续生效；合法则产一条 `plugins.replaced`。
 * secret 不在本命令里：`plugin.set` 的 `secrets` 由宿主写非投影表，不进事实。
 */
export interface PluginsReplaceCommand extends CommandBase {
  type: 'plugins.replace'
  settings: PluginSetting[]
}

/**
 * 改一条插件设置（设置页唯一入口）：宿主命令路由读当前快照、合并 patch 后转
 * `plugins.replace`（沿用本命令的 `commandId`），并把 `secrets` 写宿主 secret 表。
 * 插件是否存在于磁盘不在这里判断（内核不认识插件目录）；未知 id 由宿主视图过滤展示。
 */
export interface PluginSetCommand extends CommandBase, PluginSetCommandPayload {
  type: 'plugin.set'
}

// ---------- 评审结论（M14） ----------

/**
 * 把任务的评审报告提升为项目文档（「提升为文档」出口）。
 *
 * 语义：内核只做归属校验（任务存在、挂在项目上、有可导出的报告），**零事实**；
 * 真正落盘由宿主完成——写到该任务项目的 `docs/reviews/` 下，由人决定何时提交。
 * 报告正文本来就只作资料（`<userData>/artifacts/...`），这条命令是它进仓库的唯一出口。
 */
export interface ReviewExportCommand extends CommandBase {
  type: 'review.export'
  taskId: string
  /** 指定要导出的报告版本；缺省导出定位到的最新一份 */
  reportId?: string
}
// ---------- 线程（M6.5） ----------

/**
 * 开一条空话题（M47）：话题的身份是 `(source, externalRef)`，入口键由调用方给
 * （飞书那边是「连接 + 会话 + 根消息」，手工入口可以不给）。
 *
 * 为什么要有这条命令：话题原先只由事件归并 / 手工建任务**顺带**产生，而「先有人说话、
 * 之后才派生任务」的入口（IM 入站）需要一个不带任务的起点。
 * 入口键已被别的话题占用时 reject：同一入口只能有一个话题。
 */
export interface ThreadOpenCommand extends CommandBase {
  type: 'thread.open'
  /** 来源标识（小写，如 `feishu` / `manual` / `app:my-app`） */
  source: string
  /** 外部入口键；省略 = 隐式话题（之后可用 `thread.bind` 绑上去） */
  externalRef?: string | null
  /** 话题名；缺省用 source */
  title?: string
}

/** 给线程追加一条笔记（owner 补录；agent 笔记只能经回执 `notes[]`）。 */
export interface ThreadNoteCommand extends CommandBase {
  type: 'thread.note'
  threadId: string
  /** ≤2000 字；正文只作资料，不进指令段 */
  text: string
}

/** 人工归档线程（只改 `status`，不影响任务/运行；新事件到达会自动重开）。 */
export interface ThreadCloseCommand extends CommandBase {
  type: 'thread.close'
  threadId: string
}

/**
 * 把隐式线程绑定到外部入口 `(source, externalRef)`：之后同入口的事件续进该线程。
 * 目标键已被别的线程占用时 reject（身份唯一）。
 */
export interface ThreadBindCommand extends CommandBase {
  type: 'thread.bind'
  threadId: string
  source: string
  externalRef: string
}

/**
 * 删除线程（连同它的执行记录）：线程行消失，线程内各任务的 run 记录逐条清除
 * （`run.removed`；`run_events`、卡片、评论、评审报告由投影层按父键联删），
 * 宿主再清掉 `<artifacts>/threads/<threadId>/` 下的落盘归档（index.md / runs/*）。
 *
 * 任务随线程一起删：任务创建时必挂线程（隐式线程），线程没了任务就是悬空引用。
 * 线程内有执行中的 run（queued / running / waiting）时 reject——先 `task.stop` 再删，
 * 免得跑到一半的执行记录没有落点。线程不存在按幂等删除（零事实）。
 */
export interface ThreadRemoveCommand extends CommandBase {
  type: 'thread.remove'
  threadId: string
}
