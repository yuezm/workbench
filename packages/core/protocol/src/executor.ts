/**
 * 执行器端口契约（M2）：宿主领取一个 run 后，按运行时的执行器调用一轮执行。
 *
 * 分层：`kernel` 只认事实；`host/scheduler` 只认本文件的 `ExecutorPort`；
 * 具体协议适配（dsh 的 stdio JSONL）在 `main/ai-workflow/runtime/**`，M3 搬进插件。
 * 端口是窄接口：**执行器不领活、不写库、不决定派给谁**（SPEC-plugins-接口-source与executor.md「executor」）。
 *
 * `Turn` 与 `Receipt` 是这个边界的两端：`Turn` 由宿主按模板拼好（提示词、目录、
 * 权限、超时都已确定），`Receipt` 原样带回 `leaseId` 与 `turn`（D15），
 * 内核据此拒绝迟到尝试。`Receipt` 定义在 `protocol/inputs.ts`（它同时是
 * `run.receipt` 输入的载荷），这里 re-export 保持单一真相。
 */
import type {
  Access,
  RunEvent,
  RunPurpose,
  Runtime,
  RuntimeModelOption,
  RuntimeProbe,
} from './entities'
import type { Receipt } from './inputs'

export type { Receipt } from './inputs'

/** 端口形状变化时递增，manifest 与运行时能力探测按它判断兼容性。 */
export const EXECUTOR_PORT_VERSION = 2

export interface TurnStep {
  /** 证据标签（落 `checks[].cmd`）；空串 = 执行器用「命令 + 参数」拼 */
  label: string
  /** 逐项原样传参，不展开占位符 */
  args: readonly string[]
  /** 指向第 n 条验收（1 基）；省略 = 与验收无关 */
  acceptance?: number
}

export interface Turn {
  runId: string
  /** 本次领取凭证 `<runId>:<attempt>`，回执原样带回 */
  leaseId: string
  /** 第几轮（续接递增，1 基） */
  turn: number
  purpose: RunPurpose
  /** 宿主按模板拼好的提示词（不拼进命令行，走 stdin 或 argv 元素） */
  prompt: string
  /** 执行目录（项目文件夹 > 智能体工作目录 > 空串 = 宿主默认目录） */
  cwd: string
  /** 缺省时按运行时的 `argsTemplate` 展开；可执行文件由连接对应的 `runtime.command` 决定。 */
  steps?: readonly TurnStep[]
  /** 全部步骤跑完再判（缺省 true）；false = 首个非 0 退出即停 */
  runAll?: boolean
  /** 访问权限（来自智能体的 `permissionMode`） */
  access: Access
  /** 模型覆盖（来自智能体配置）；null / 缺省 = CLI 默认 */
  model?: { provider: string; id: string } | null
  /** 思考强度（来自智能体配置）；null / 缺省 = 模型默认 */
  effort?: string | null
  /** 追加给子进程的环境变量（来自智能体配置；只覆盖，不清空宿主基线） */
  env?: Record<string, string>
  /** 子进程继承宿主环境时必须剔除的键名（宿主平台凭据等；执行器转成 envPatch.unset） */
  envUnset?: readonly string[]
  /** 仅传给回执 MCP server 的轮次上下文（runId / leaseId / 工具集 / 暂存文件），不进入智能体进程环境。 */
  mcpEnv?: Record<string, string>
  /** 上一轮的协议会话 id；首轮为 null */
  resumeSessionId?: string | null
  /** 聊天续接被拒时重发完整历史；续接轮 `prompt` 只含新消息。 */
  fallbackPrompt?: string | null
  /** 单轮超时（宿主按 `runTimeoutMs` 传入） */
  timeoutMs: number
  /** 资料文件路径（不是指令，执行器只读） */
  contextFile?: string | null
  /** 取消 / 超时信号：宿主 abort，执行器按自己的时序终止进程 */
  signal: AbortSignal
}

/** 两个方法都是旁路数据；权威来源仍是 `run.frames` 与回执事实。 */
export interface ExecutorIO {
  /** 发一条运行事件；宿主按批入账 `run.frames`，并转 renderer 实时显示 */
  emit(event: RunEvent): void
  /** 协议会话 id 变化；回执缺 `sessionId` 时宿主用它兜底 */
  session?(id: string): void
  /** 子进程 pid，宿主据此在崩溃重启时清理残留进程树；无法提供时省略。 */
  process?(pid: number): void
}

export type ExecutorModelOption = RuntimeModelOption

export interface ExecutorPort {
  probe?(runtime: Runtime): Promise<RuntimeProbe>
  models?(runtime: Runtime): Promise<ExecutorModelOption[]>
  run(turn: Turn, io: ExecutorIO): Promise<Receipt>
}
