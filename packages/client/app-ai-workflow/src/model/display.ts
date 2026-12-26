/** 面向用户的统一显示映射：原始枚举与毫秒数不直接上屏 */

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
