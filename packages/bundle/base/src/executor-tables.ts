import type { ExecutorRegistryEntry } from '@workbench/plugins-registry'
import type { RuntimeExecutorChoice, RuntimeInput } from '@workbench/protocol/entities'

export function manifestDefaultOf(entry: ExecutorRegistryEntry, fieldKey: string): string {
  const field = (entry.manifest.config ?? []).find((candidate) => candidate.key === fieldKey)
  if (field === undefined) return ''
  const value = 'default' in field ? field.default : undefined
  return typeof value === 'string' ? value : ''
}

export function executorEntryOf(
  executors: readonly ExecutorRegistryEntry[],
  key: string | undefined,
): ExecutorRegistryEntry {
  const entry =
    key === undefined ? executors[0] : executors.find((candidate) => candidate.key === key)
  if (entry === undefined) throw new Error('执行器插件未注册: ' + String(key))
  return entry
}

export function executorDefaultsOf(
  executors: readonly ExecutorRegistryEntry[],
  key: string | undefined,
): Required<Pick<RuntimeInput, 'executorKey' | 'command' | 'profile'>> {
  const entry = executorEntryOf(executors, key)
  return {
    executorKey: entry.key,
    command: manifestDefaultOf(entry, 'command'),
    profile: manifestDefaultOf(entry, 'profile'),
  }
}

export function executorChoicesOf(
  executors: readonly ExecutorRegistryEntry[],
): RuntimeExecutorChoice[] {
  return executors.map((entry) => ({
    key: entry.key,
    label: entry.label,
    command: manifestDefaultOf(entry, 'command'),
    profile: manifestDefaultOf(entry, 'profile'),
  }))
}
