/** 命令是宿主入口输入而非 IPC 方法；`commandId` 幂等，形状在写入前校验。 */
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

/** 只需运行时 id；宿主探测并落 `runtime.probed`，不再信任前端拼载荷。 */
export interface RuntimeProbeCommand extends CommandBase {
  type: 'runtime.probe'
  id: string
}

export interface RuntimeProbedCommand extends CommandBase {
  type: 'runtime.probed'
  id: string
  probe: RuntimeProbe
}

/** 名称与文件夹路径均必填且各自唯一；目录是否存在由宿主保证，内核只校验形状与唯一性。 */
export interface ProjectCreateCommand extends CommandBase {
  type: 'project.create'
  input: ProjectInput
}

export interface ProjectUpdateCommand extends CommandBase {
  type: 'project.update'
  id: string
  patch: Partial<ProjectInput>
}

/** 有执行中任务时拒绝；其余任务归默认目录；不存在时幂等删除。 */
export interface ProjectRemoveCommand extends CommandBase {
  type: 'project.remove'
  id: string
}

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

/** 仅「待办」可改描述；标题是身份，离开待办后的描述已进入提示词，补充上下文用评论。 */
export interface TaskUpdateCommand extends CommandBase {
  type: 'task.update'
  id: string
  /** 只认 `description`，其它键拒收。 */
  patch: TaskDescriptionPatch
}

export interface TaskDescriptionPatch {
  description: string
}

/** 只改 `archivedAt`，不产生完成等业务后果；`archived:false` 可恢复。 */
export interface TaskArchiveCommand extends CommandBase {
  type: 'task.archive'
  id: string
  /** 缺省为 true（归档）；false 取消归档。 */
  archived?: boolean
}

/** 自动抬档只升不降；人可降到任意档并记 `signal='manual'`。 */
export interface TaskTierCommand extends CommandBase {
  type: 'task.tier'
  id: string
  tier: WorkflowTier
  /** 一句话说明为什么改（≤200 字），只作资料 */
  reason?: string
}

/** 只请求取消该任务所有活跃 run，任务状态不变；补足渲染层无法直接发 `run.cancel` 的入口。 */
export interface TaskStopCommand extends CommandBase {
  type: 'task.stop'
  id: string
}

export interface TaskRemoveCommand extends CommandBase {
  type: 'task.remove'
  id: string
}

/** 正文只作资料；`rerun` 仅当任务处于 `agent` 阶段且无活跃 run 时才再跑一轮，否则只记评论。 */
export interface TaskCommentCommand extends CommandBase {
  type: 'task.comment'
  taskId: string
  /** ≤2000 字 */
  text: string
  rerun?: boolean
}

/** 原地重排当前阶段且不追加正文；任务行、阶段与闸门预算不变。 */
export interface TaskRerunCommand extends CommandBase {
  type: 'task.rerun'
  id: string
}

/** 只在同一会话补 `verdict` / `checks`，每次访问闸门仅补一轮，仍无结论则交人。 */
export interface TaskReaskCommand extends CommandBase {
  type: 'task.reask'
  id: string
}

/** `note` 只作资料进续接提示词，不进指令段；空白视为未写，`via` 缺省为 `ui`。 */
export interface CardAnswerCommand extends CommandBase {
  type: 'card.answer'
  cardId: string
  /** 选项下标（0 基，须在卡片 `options` 范围内） */
  optionIndex: number
  via?: CardAnswerVia
  /** 通道回传的操作人标识；UI 回答不带。 */
  byRef?: string
  note?: string
}

/** 手动关闭一张卡片（悬空卡兜底）；不改变 run 状态。 */
export interface CardResolveCommand extends CommandBase {
  type: 'card.resolve'
  cardId: string
}

/** `agentId` 必须存在（内核校验）。 */
export interface ChatCreateCommand extends CommandBase {
  type: 'chat.create'
  agentId: string
  /** 首条消息可顺带给标题；缺省用「新对话」 */
  title?: string
  /** 给了就必须存在；省略或 null 表示默认目录。 */
  projectId?: string | null
  /** 给了就必须存在；省略或 null 表示没有话题。 */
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

/** 只改 `archivedAt`，不删消息、不动 run；状态已一致时零事实。 */
export interface ChatArchiveCommand extends CommandBase {
  type: 'chat.archive'
  conversationId: string
  archived?: boolean
}

/** 宿主先按 `APP_EVENTS` 白名单校验，再由内核记一条 `source='app'` 的 `event.received`。 */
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
  /** 稳定去重键（规则任务用） */
  dedupeKey?: string
}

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

/** 整批替换，版本由内核递增；任一条非法则整批拒绝，旧版继续生效。 */
export interface RulesReplaceCommand extends CommandBase {
  type: 'rules.replace'
  rules: AutomationRule[]
  /** 省略保持现值，`null` 清除回兼容模式，对象整块替换（`mode` 必填）。 */
  authority?: Authority | null
}

/** 直接按规则建任务，不产 `rule.fired`；规则不存在或已停用时拒绝。 */
export interface RuleTriggerCommand extends CommandBase {
  type: 'rule.trigger'
  ruleId: string
}

/** 规则须先恢复；`since` / `until` 按 `receivedAt` 圈定范围，每条只补一次。 */
export interface RuleReplayCommand extends CommandBase {
  type: 'rule.replay'
  ruleId: string
  since?: string
  until?: string
}

/** 整批替换，版本由内核递增；非法则整批拒绝；secret 不进此命令，由宿主私有表处理。 */
export interface PluginsReplaceCommand extends CommandBase {
  type: 'plugins.replace'
  settings: PluginSetting[]
}

/** 宿主读快照、合并 patch 后转 `plugins.replace`；内核不认识插件目录，磁盘存在性不在此校验。 */
export interface PluginSetCommand extends CommandBase, PluginSetCommandPayload {
  type: 'plugin.set'
}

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
  /** 缺省导出定位到的最新一份报告。 */
  reportId?: string
}
/** 用于先有人说话、后派生任务的入口；同一 `(source, externalRef)` 已被占用时拒绝。 */
export interface ThreadOpenCommand extends CommandBase {
  type: 'thread.open'
  /** 来源标识（小写，如 `feishu` / `manual` / `app:my-app`） */
  source: string
  /** 外部入口键；省略 = 隐式话题（之后可用 `thread.bind` 绑上去） */
  externalRef?: string | null
  /** 缺省用 source。 */
  title?: string
}

/** owner 补录笔记；agent 笔记只能经回执 `notes[]`。 */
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

/** 将隐式线程绑定到 `(source, externalRef)`；目标键已被占用时拒绝。 */
export interface ThreadBindCommand extends CommandBase {
  type: 'thread.bind'
  threadId: string
  source: string
  externalRef: string
}

/** 连同任务与执行记录一起删除；有活跃 run 时拒绝，不存在时幂等。 */
export interface ThreadRemoveCommand extends CommandBase {
  type: 'thread.remove'
  threadId: string
}
