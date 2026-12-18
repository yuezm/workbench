/** secret 值只进宿主私有加密表，绝不得进入事实、视图或日志；密文解不开只跳过该键。 */
import type { DatabaseSync } from 'node:sqlite'
import type { Capability, ConfigField, PluginManifest } from '@workbench/protocol/manifest'
import { isPluginId } from '@workbench/protocol/plugin-host'
import { PLUGIN_SETTING_LIMITS, type PluginSetting } from '@workbench/protocol/plugins'

/** 只允许主进程持有；available=false 必须拒绝写入，避免明文落库。 */
export interface SecretCipher {
  available(): boolean
  encrypt(plain: string): string
  decrypt(cipher: string): string
}

export interface PluginSecretsOptions {
  db: DatabaseSync
  cipher: SecretCipher
  now?: () => string
  /** 诊断日志只记插件 id 与键名，不记值。 */
  log?: (line: string) => void
}

export interface PluginSecrets {
  listSecretKeys(pluginId: string): string[]
  hasSecret(pluginId: string, key: string): boolean
  /** 仅供 welcome 组装使用；调用方不得回显或落日志。 */
  readSecrets(pluginId: string): Record<string, string>
  setSecret(pluginId: string, key: string, plain: string): void
  removeSecret(pluginId: string, key: string): void
}

const errMsg = (error: unknown): string => (error instanceof Error ? error.message : String(error))

const assertPluginId = (pluginId: string): void => {
  if (!isPluginId(pluginId)) throw new Error(`secret_invalid_plugin: ${String(pluginId)}`)
}

const assertSecretKey = (key: string): void => {
  if (typeof key !== 'string' || key.length === 0 || key.length > PLUGIN_SETTING_LIMITS.configKey) {
    throw new Error(`secret_invalid_key: ${String(key)}`)
  }
}

interface SecretRow {
  key: string
  value_cipher: string
}

export function createPluginSecrets(options: PluginSecretsOptions): PluginSecrets {
  const { db, cipher } = options
  const now = options.now ?? (() => new Date().toISOString())
  const log = options.log ?? ((line: string): void => console.warn(line))

  return {
    listSecretKeys(pluginId) {
      assertPluginId(pluginId)
      const rows = db
        .prepare('SELECT key FROM plugin_secrets WHERE plugin_id = ? ORDER BY key')
        .all(pluginId) as unknown as Array<{ key: string }>
      return rows.map((row) => row.key)
    },

    hasSecret(pluginId, key) {
      assertPluginId(pluginId)
      assertSecretKey(key)
      const row = db
        .prepare('SELECT 1 AS hit FROM plugin_secrets WHERE plugin_id = ? AND key = ?')
        .get(pluginId, key) as unknown as { hit: number } | undefined
      return row !== undefined
    },

    readSecrets(pluginId) {
      assertPluginId(pluginId)
      const rows = db
        .prepare('SELECT key, value_cipher FROM plugin_secrets WHERE plugin_id = ? ORDER BY key')
        .all(pluginId) as unknown as SecretRow[]
      const secrets: Record<string, string> = {}
      for (const row of rows) {
        try {
          secrets[row.key] = cipher.decrypt(row.value_cipher)
        } catch (error) {
          // 旧密文 / 换机后密钥失效：跳过该键，其它键照常可用
          log(`[plugin:${pluginId}] secret 解密失败（${row.key}）：${errMsg(error)}`)
        }
      }
      return secrets
    },

    setSecret(pluginId, key, plain) {
      assertPluginId(pluginId)
      assertSecretKey(key)
      if (typeof plain !== 'string' || plain.length === 0) {
        throw new Error(`secret_invalid_value: ${key}`)
      }
      if (plain.length > PLUGIN_SETTING_LIMITS.configValue) {
        throw new Error(`secret_value_too_long: ${key}`)
      }
      if (!cipher.available()) {
        throw new Error('secret_cipher_unavailable: 宿主未提供安全存储，拒绝明文落库')
      }
      let valueCipher: string
      try {
        valueCipher = cipher.encrypt(plain)
      } catch (error) {
        // 加密失败：错误文案不含明文；保留 cause 供诊断，调用方按 unsupported 处理
        log(`[plugin:${pluginId}] secret 加密失败（${key}）：${errMsg(error)}`)
        throw new Error(`secret_encrypt_failed: ${key}`, { cause: error })
      }
      db.prepare(
        `INSERT INTO plugin_secrets (plugin_id, key, value_cipher, updated_at) VALUES (?, ?, ?, ?)
         ON CONFLICT(plugin_id, key) DO UPDATE SET value_cipher = excluded.value_cipher, updated_at = excluded.updated_at`,
      ).run(pluginId, key, valueCipher, now())
    },

    removeSecret(pluginId, key) {
      assertPluginId(pluginId)
      assertSecretKey(key)
      db.prepare('DELETE FROM plugin_secrets WHERE plugin_id = ? AND key = ?').run(pluginId, key)
    },
  }
}

/** 运行期只认三种标量：投影里的 JSON 可能带进对象/数组/空值，下游承担不起这种形状。 */
const isConfigScalar = (value: unknown): value is string | number | boolean =>
  typeof value === 'string' || typeof value === 'number' || typeof value === 'boolean'

const matchesFieldType = (field: ConfigField, value: string | number | boolean): boolean => {
  switch (field.type) {
    case 'number':
      return typeof value === 'number' && Number.isFinite(value)
    case 'boolean':
      return typeof value === 'boolean'
    default:
      return typeof value === 'string'
  }
}

/** 外部插件是否满足启动授权：启用且声明能力全部授权（内置插件恒可信）。 */
const isAuthorized = (
  manifest: PluginManifest,
  setting: PluginSetting | null,
  builtin: boolean,
): boolean => {
  if (builtin) return true
  if (setting === null || !setting.enabled) return false
  const granted = new Set<Capability>(setting.granted)
  return manifest.capabilities.every((capability) => granted.has(capability))
}

/** 内置插件可透传 manifest 未声明的面板独占标量键；外部插件必须按 manifest 白名单收。 */
export function resolvePluginConfig(
  manifest: PluginManifest,
  setting: PluginSetting | null,
  secrets: Record<string, string>,
  builtin: boolean,
): Record<string, string | number | boolean> {
  const config: Record<string, string | number | boolean> = {}
  const fields = manifest.config ?? []
  for (const field of fields) {
    if (field.type === 'secret') continue
    if (field.default !== undefined) config[field.key] = field.default
    const value = setting?.config?.[field.key]
    if (value !== undefined && matchesFieldType(field, value)) config[field.key] = value
  }
  if (builtin) {
    for (const [key, value] of Object.entries(setting?.config ?? {})) {
      if (key in config) continue
      if (isConfigScalar(value)) config[key] = value
    }
  }
  if (!isAuthorized(manifest, setting, builtin)) return config
  for (const field of fields) {
    if (field.type !== 'secret') continue
    const value = secrets[field.key]
    if (typeof value === 'string' && value.length > 0) config[field.key] = value
  }
  return config
}
