import type { PluginManifest } from '@workbench/protocol/manifest'

export const inAppManifest: PluginManifest = {
  id: 'in-app',
  kind: 'channel',
  name: '应用内',
  version: '1.0.0',
  description: '投影即送达：卡片进入 cards 投影后由应用内界面直接展示',
  capabilities: [],
}
