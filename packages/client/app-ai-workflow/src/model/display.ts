/** 面向用户的统一显示映射：原始枚举与毫秒数不直接上屏 */
import type { PluginKind } from '@workbench/protocol/manifest'
import type { PluginStatus } from '@workbench/protocol/plugins'
import type { SystemDependencyStatus } from '@workbench/protocol/system-deps'
import type { BadgeTone } from '@workbench/client-ui-kit/badge'

/** 错误对象转面向用户文案：Error 取 message，其余原样转字符串 */
export function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

/** 来源统一文案：任务 origin 与线程 source 共用；未知来源（如外部事件 source 原值）原样展示 */
const SOURCE_LABEL: Record<string, string> = {
  manual: '手工创建',
  rule: '规则创建',
  handoff: '跨工作流交接',
  spawn: 'Agent 派生',
  github: 'GitHub',
  mail: '邮件',
}

export function sourceLabel(source: string): string {
  return SOURCE_LABEL[source] ?? source
}

/** 插件状态显示与语义徽标色共用同一份映射，设置各页同形同义 */
export const PLUGIN_STATUS_META: Record<PluginStatus, { label: string; tone: BadgeTone }> = {
  ready: { label: '可用', tone: 'success' },
  disabled: { label: '已停用', tone: 'neutral' },
  unauthorized: { label: '未授权', tone: 'info' },
  error: { label: '异常', tone: 'danger' },
  manifest_error: { label: '清单不合法', tone: 'danger' },
}

export const PLUGIN_KIND_LABELS: Record<PluginKind, string> = {
  source: '来源',
  executor: '执行器',
  channel: '通道',
  app: '应用',
}

/** 系统依赖状态显示与语义徽标色共用同一份映射 */
export const DEPENDENCY_STATUS_META: Record<
  SystemDependencyStatus,
  { label: string; tone: BadgeTone }
> = {
  ok: { label: '可用', tone: 'success' },
  missing: { label: '未安装', tone: 'danger' },
  needs_login: { label: '未登录', tone: 'danger' },
}

/**
 * 耗时可读格式：
 * - 1 秒内：`350 毫秒`
 * - 1 分钟内：`1.5 秒` / `3.97 秒`
 * - 1 小时内：`15 分 06 秒`
 * - 1 小时及以上：`1 小时 05 分`
 */
export function formatDuration(ms: number): string {
  if (ms < 1000) return `${ms} 毫秒`
  if (ms < 60_000) return `${Number((ms / 1000).toFixed(2))} 秒`
  const totalMinutes = Math.floor(ms / 60_000)
  const seconds = Math.floor((ms % 60_000) / 1000)
  if (totalMinutes < 60) return `${totalMinutes} 分 ${String(seconds).padStart(2, '0')} 秒`
  const hours = Math.floor(totalMinutes / 60)
  const minutes = totalMinutes % 60
  return `${hours} 小时 ${String(minutes).padStart(2, '0')} 分`
}
