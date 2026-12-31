/** 内核与协议存 UTC，界面按本机时区展示；用 Intl 支持显式时区，便于测试固定输出。 */

/** 缓存 formatter，避免活动流大量重复构造 Intl.DateTimeFormat。 */
const formatters = new Map<string, Intl.DateTimeFormat>()

const pad = (value: string): string => String(value).padStart(2, '0')

function formatter(timeZone: string): Intl.DateTimeFormat {
  const cached = formatters.get(timeZone)
  if (cached !== undefined) return cached
  const created = new Intl.DateTimeFormat('en-CA', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hourCycle: 'h23',
  })
  formatters.set(timeZone, created)
  return created
}

interface ClockParts {
  year: string
  month: string
  day: string
  hour: string
  minute: string
  second: string
}

/** 解析失败返回 null，由调用方回显原值，避免把坏数据悄悄换成今天。 */
function readParts(iso: string, timeZone: string | undefined): ClockParts | null {
  const trimmed = iso.trim()
  if (trimmed === '') return null
  const ms = Date.parse(trimmed)
  if (Number.isNaN(ms)) return null
  const zone =
    timeZone === undefined || timeZone === ''
      ? Intl.DateTimeFormat().resolvedOptions().timeZone
      : timeZone
  let parts: Intl.DateTimeFormatPart[]
  try {
    parts = formatter(zone).formatToParts(new Date(ms))
  } catch {
    // 时区名不合法时同样返回 null，不编造时刻。
    return null
  }
  const pick = (type: Intl.DateTimeFormatPartTypes): string =>
    parts.find((part) => part.type === type)?.value ?? ''
  return {
    year: pick('year'),
    month: pad(pick('month')),
    day: pad(pick('day')),
    hour: pad(pick('hour')),
    minute: pad(pick('minute')),
    second: pad(pick('second')),
  }
}

export function formatLocalDateTime(iso: string, timeZone?: string): string {
  const parts = readParts(iso, timeZone)
  if (parts === null) return iso
  return `${parts.year}-${parts.month}-${parts.day} ${parts.hour}:${parts.minute}:${parts.second}`
}

/** 近未来读数用紧凑格式，省下年份与规则名并排。 */
export function formatLocalShort(iso: string, timeZone?: string): string {
  const parts = readParts(iso, timeZone)
  if (parts === null) return iso
  return `${parts.month}-${parts.day} ${parts.hour}:${parts.minute}:${parts.second}`
}
