/** app 事件声明供 renderer 注册表与宿主白名单共用；renderer 入参不可信，未登记的 appId/eventType 一律拒绝。 */
export interface AppEventDeclaration {
  id: string
  /** 可发事件类型全集：小写点分，形如 <appId>.<event>。 */
  events: readonly string[]
}

/** 内置 app 事件白名单，与 renderer 注册表同批维护；当前均无事件出口，宿主按字符串精确匹配。 */
export const APP_EVENTS: readonly AppEventDeclaration[] = [{ id: 'ai-workflow', events: [] }]

export function isDeclaredAppEvent(appId: string, eventType: string): boolean {
  return APP_EVENTS.some((entry) => entry.id === appId && entry.events.includes(eventType))
}
