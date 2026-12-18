/** 知会经 SSE 推给在线页面，不写事实日志；标题/正文截断防推送过载，页面关闭时由飞书通道负责提醒。 */
import type { NoticeEvent, ServerEvent } from '@workbench/protocol/http'
import type { NotifyTarget } from '@workbench/protocol/ipc'

/** 与渲染层 AppPlugin.id 同名：知会只落到发通知的那个 app。 */
export const NOTIFY_APP_ID = 'ai-workflow'
export const MAX_NOTICE_CHARS = 400

export interface NotifierDeps {
  publish(event: ServerEvent): void
  /** 诊断日志只记“推了一条知会”，不记正文。 */
  log?(line: string): void
}

const clamp = (text: string, max: number): string =>
  text.length <= max ? text : `${text.slice(0, Math.max(0, max - 1))}…`

/** 与 sdk 的 NotifyFn 同形，但正文可省：/api/notify 常常只给标题。 */
export interface NotifierFn {
  (title: string, body?: string, target?: NotifyTarget): void
}

export function createNotifier(deps: NotifierDeps): NotifierFn {
  return (title, body, target?: NotifyTarget) => {
    const cleanTitle = clamp(title.trim(), MAX_NOTICE_CHARS)
    if (cleanTitle === '') return
    const event: NoticeEvent = {
      kind: 'notice',
      title: cleanTitle,
      body: clamp((body ?? '').trim(), MAX_NOTICE_CHARS),
      ...(target === undefined ? {} : { target: { appId: NOTIFY_APP_ID, ...target } }),
    }
    deps.publish(event)
    deps.log?.(`[notify] ${cleanTitle}`)
  }
}
