/** 启动前停用外部通道，避免经真实登录态向外部系统投递消息。 */
import { openDatabase } from '@workbench/host-store/db'
import { createStore } from '@workbench/host-store/index'
import { decide } from '@workbench/kernel/decide'
import { nextWakeAt } from '@workbench/kernel/core/next-wake'
import { project } from '@workbench/kernel/scopes/project'
import { viewSpec } from '@workbench/kernel/scopes/view-spec'
import type { KernelPort } from '@workbench/kernel/core/types'
import type { PluginSetting } from '@workbench/protocol/plugins'

const kernel: KernelPort = { decide, project, viewSpec, nextWakeAt }

/** 内置通道中声明了 `net` / `spawn` 等外部能力的都要停用（守卫 scripts/check/test-isolation.mjs 校验）。 */
export const ISOLATED_CHANNEL_IDS = ['feishu', 'webhook-channel'] as const

/** 固定 commandId：同一份 userData 反复 prepare 只落一条事实（命令幂等）。 */
export const ISOLATION_COMMAND_ID = 'e2e-isolate-external-channels'

export function isolatedPluginSettings(
  existing: readonly PluginSetting[],
  ids: readonly string[] = ISOLATED_CHANNEL_IDS,
): PluginSetting[] {
  const isolated = new Set(ids)
  const kept = existing.map((setting) =>
    isolated.has(setting.id) ? { ...setting, enabled: false } : { ...setting },
  )
  const present = new Set(kept.map((setting) => setting.id))
  for (const id of ids) {
    if (present.has(id)) continue
    kept.push({ id, kind: 'channel', enabled: false, granted: [], config: {} })
  }
  return kept
}

/** 必须在应用启动前写入：通道启动时只读一次设置。 */
export function writePluginSettings(
  dbPath: string,
  settings: readonly PluginSetting[],
  commandId: string,
): void {
  const db = openDatabase(dbPath)
  try {
    const store = createStore({ db, kernel })
    store.dispatch({ type: 'plugins.replace', commandId, settings: [...settings] })
  } finally {
    db.close()
  }
}

export function seedChannelIsolation(
  dbPath: string,
  ids: readonly string[] = ISOLATED_CHANNEL_IDS,
): void {
  const db = openDatabase(dbPath)
  let settings: PluginSetting[]
  try {
    settings = isolatedPluginSettings(
      createStore({ db, kernel }).query('plugins.settings').settings,
      ids,
    )
  } finally {
    db.close()
  }
  writePluginSettings(dbPath, settings, ISOLATION_COMMAND_ID)
}
