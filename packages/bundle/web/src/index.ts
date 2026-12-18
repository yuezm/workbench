/** Web 装配只决定是否挂界面，不做 IO；服务端装配不依赖它也能运行。 */
import type { WebUiMode, WebUiResolution } from '@workbench/host-frontend-static'
import { resolveWebUi } from '@workbench/host-frontend-static'

export { resolveWebUi }
export type { WebUiMode, WebUiResolution }

/** 用 / 前缀分隔后缀，e2e 与运维按 <url> 取地址时不受影响。 */
export function uiStartupSuffix(resolution: WebUiResolution): string {
  return resolution.dir === null ? ` (api only; ${resolution.reason})` : ` (ui: ${resolution.dir})`
}
