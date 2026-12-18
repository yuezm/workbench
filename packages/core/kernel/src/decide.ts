/** 唯一决策入口：纯函数，非法输入统一 reject，不抛异常；now、id 与视图由边界注入。 */
import type { Input } from '@workbench/protocol/inputs'
import type { Decision, Environment, Iso, View } from './core/types'
import * as agent from './scopes/commands/agent'
import * as automation from './scopes/commands/automation'
import * as card from './scopes/commands/card'
import * as chat from './scopes/commands/chat'
import * as runtime from './scopes/commands/runtime'
import * as run from './scopes/commands/run'
import * as review from './scopes/commands/review'
import * as task from './scopes/commands/task'
import * as thread from './scopes/commands/thread'
import * as workflow from './scopes/commands/workflow'
import { closeCardsOnFinish } from './scopes/cards'
import { parkNoticesOnEnter } from './scopes/stall'

type HandlerOf<T extends Input['type']> = (
  view: View,
  input: Extract<Input, { type: T }>,
  now: Iso,
  env: Environment,
) => Decision

/** 表由 satisfies 逐键校验；少项、多项或签名不符都会在编译期报错。 */
const HANDLERS = {
  'runtime.create': runtime.createRuntime,
  'runtime.update': runtime.updateRuntime,
  'runtime.probe': runtime.probeRuntimeUnsupported,
  'runtime.probed': runtime.probedRuntime,
  'runtime.remove': runtime.removeRuntime,
  'project.create': runtime.createProject,
  'project.update': runtime.updateProject,
  'project.remove': runtime.removeProject,
  'agent.create': agent.createAgent,
  'agent.update': agent.updateAgent,
  'agent.remove': agent.removeAgent,
  'workflow.create': workflow.createWorkflow,
  'workflow.update': workflow.updateWorkflow,
  'workflow.remove': workflow.removeWorkflow,
  'task.create': task.createTask,
  'task.move': task.moveTaskCommand,
  'task.update': task.updateTask,
  'task.archive': task.archiveTaskCommand,
  'task.tier': task.tierTaskCommand,
  'task.stop': task.stopTask,
  'task.remove': task.removeTask,
  'task.comment': task.commentTask,
  'task.rerun': task.rerunTask,
  'task.reask': task.reaskGate,
  'card.answer': card.answerCard,
  'card.resolve': card.resolveCard,
  'card.delivered': card.deliveredCard,
  'card.delivery_failed': card.failedCardDelivery,
  'run.claim': run.claimRun,
  'run.heartbeat': run.heartbeatRun,
  'run.frames': run.recordRunFrames,
  'run.receipt': run.receiveRun,
  'run.cancel': run.cancelRun,
  'run.host_settled': run.settleRunByHost,
  // clock.tick 的 handler 不收 input（时钟没有命令载荷）：补一个忽略位保持表形状统一
  'clock.tick': (_view, _input, now, env) => run.tickClock(_view, now, env),
  'chat.create': chat.createConversation,
  'chat.send': chat.sendChat,
  'chat.remove': chat.removeConversation,
  'chat.cancel': chat.cancelChat,
  'chat.archive': chat.archiveChat,
  'app.event': automation.receiveAppEvent,
  'event.received': automation.receiveExternalEvent,
  'rules.replace': automation.replaceRules,
  'rule.trigger': automation.triggerRule,
  'rule.replay': automation.replayRuleCommand,
  'plugins.replace': automation.replacePluginSettings,
  'plugin.set': automation.setPluginUnsupported,
  'thread.open': thread.openThread,
  'thread.note': thread.noteThread,
  'thread.close': thread.closeThread,
  'thread.remove': thread.removeThread,
  'thread.bind': thread.bindThread,
  'review.export': review.exportReview,
} satisfies { [T in Input['type']]: HandlerOf<T> }

/** 统一收口停机卡与结束卡，确保回执、兜底、取消、完成、人工拖拽等路径都覆盖。 */
export function decide(view: View, input: Input, now: Iso, env: Environment): Decision {
  const handler = HANDLERS[input.type] as HandlerOf<typeof input.type>
  const parked = parkNoticesOnEnter(view, handler(view, input, now, env), now, env)
  return closeCardsOnFinish(view, parked, now)
}
