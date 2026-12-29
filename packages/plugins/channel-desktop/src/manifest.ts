/**
 * desktop 通道插件清单（`src/plugins/channels/desktop/manifest.ts`）。
 *
 * 桌面通道只做系统通知提醒：标题/正文来自卡片字段，只作为 `notify(title, body)`
 * 的参数，不拼 HTML/脚本/命令行（SPEC-plugins-接口-channel与app.md「channel」）。
 */
import type { PluginManifest } from '@workbench/protocol/manifest'

export const desktopManifest: PluginManifest = {
  id: 'desktop',
  kind: 'channel',
  category: 'notifications',
  name: '桌面通知',
  version: '1.0.0',
  description: '用系统通知提醒需要你拍板的卡片：每张卡提醒一次，点开回到工作台处理',
  capabilities: ['notify'],
}
