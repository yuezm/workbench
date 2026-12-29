import type { PluginManifest } from '@workbench/protocol/manifest'

export const inAppManifest: PluginManifest = {
  id: 'in-app',
  kind: 'channel',
  category: 'notifications',
  name: '应用内',
  version: '1.0.0',
  description: '在应用内接收需要你拍板的卡片：待审批消息直接显示在工作台界面里',
  capabilities: [],
}
