import type { Input } from '@workbench/protocol/inputs'
import { normalizeAuthority } from '@workbench/protocol/authority'
import type { Decision, Environment, Iso, View } from '../../core/types'
import { validatePluginSettings, replacedPluginSettings } from '../plugins'
import { manualTriggerFacts, replayRule, validateRuleBatch } from '../rules'
import { done, HOST_SCHEDULER, OWNER, ownerDraft, receivedEventFacts, reject } from './common'

export function replaceRules(
  view: View,
  input: Extract<Input, { type: 'rules.replace' }>,
  now: Iso,
): Decision {
  // 任一条非法整批拒绝并保留旧版；版本由内核递增。
  const result = validateRuleBatch(view, input.rules)
  if ('error' in result) return reject('invalid_input', result.error)
  // A1：省略 = 保持现值（只改规则的调用方不清空准入）；显式 null = 清除（回兼容模式）。
  const authority =
    input.authority === undefined
      ? (view.authority ?? undefined)
      : input.authority === null
        ? undefined
        : normalizeAuthority(input.authority)
  return done([
    ownerDraft(
      'rules.replaced',
      {
        ruleSet: {
          id: 'current',
          version: result.version,
          replacedAt: now,
          rules: result.rules,
          ...(authority === undefined ? {} : { authority }),
        },
      },
      now,
    ),
  ])
}

export function replayRuleCommand(
  view: View,
  input: Extract<Input, { type: 'rule.replay' }>,
  now: Iso,
  env: Environment,
): Decision {
  return replayRule(view, input, now, env)
}

export function triggerRule(
  view: View,
  input: Extract<Input, { type: 'rule.trigger' }>,
  now: Iso,
  env: Environment,
): Decision {
  // 立即运行直接按规则建任务，不依赖事件也不写 rule.fired。
  return manualTriggerFacts(view, input.ruleId, now, env)
}

export function replacePluginSettings(
  view: View,
  input: Extract<Input, { type: 'plugins.replace' }>,
  now: Iso,
): Decision {
  // 任一条设置非法整批拒绝并保留旧版；版本由内核递增。
  const result = validatePluginSettings(input.settings)
  if ('error' in result) return reject('invalid_input', result.error)
  return done([
    ownerDraft(
      'plugins.replaced',
      {
        pluginSettings: replacedPluginSettings(
          result.settings,
          view.pluginSettingsVersion + 1,
          now,
        ),
      },
      now,
    ),
  ])
}

export function setPluginUnsupported(): Decision {
  return reject('unsupported', 'plugin.set 由宿主编排（合并后落 plugins.replaced）')
}

export function receiveAppEvent(
  view: View,
  input: Extract<Input, { type: 'app.event' }>,
  now: Iso,
  env: Environment,
): Decision {
  // A1：app 事件没有外部发起者，身份恒为 system（准入按「手工 / 系统」口径放行）。
  return done(
    receivedEventFacts(
      view,
      {
        source: 'app',
        type: input.eventType,
        subject: input.subject,
        summary: input.summary,
        detailRef: null,
        link: input.link ?? null,
        hops: 1,
        originRunId: null,
        dedupeKey: input.dedupeKey ?? null,
      },
      now,
      env,
      OWNER,
    ),
  )
}

export function receiveExternalEvent(
  view: View,
  input: Extract<Input, { type: 'event.received' }>,
  now: Iso,
  env: Environment,
): Decision {
  // A1：发起者身份随事件进入准入判定；缺失时按 system 处理（老宿主）。
  return done(
    receivedEventFacts(
      view,
      {
        source: input.event.source,
        type: input.event.type,
        subject: input.event.subject,
        summary: input.event.summary,
        detailRef: input.detailRef ?? null,
        link: input.event.link ?? null,
        hops: input.hops ?? 1,
        originRunId: input.originRunId ?? null,
        dedupeKey: input.event.dedupeKey ?? null,
        identity: input.event.identity,
      },
      now,
      env,
      HOST_SCHEDULER,
    ),
  )
}
