export type ScheduleMode = 'daily' | 'weekdays' | 'weekly' | 'custom'

export interface ScheduleForm {
  mode: ScheduleMode
  /** HH:mm；仅每天 / 工作日 / 每周使用 */
  time: string
  /** 0–6，0 = 周日；仅每周使用 */
  weekday: string
  /** 自定义 cron；仅自定义模式使用 */
  cron: string
}

export const WEEKDAY_OPTIONS = [
  { value: '1', label: '周一' },
  { value: '2', label: '周二' },
  { value: '3', label: '周三' },
  { value: '4', label: '周四' },
  { value: '5', label: '周五' },
  { value: '6', label: '周六' },
  { value: '0', label: '周日' },
] as const

const WEEKDAY_LABELS: Readonly<Record<string, string>> = {
  '0': '周日',
  '1': '周一',
  '2': '周二',
  '3': '周三',
  '4': '周四',
  '5': '周五',
  '6': '周六',
}

export const DEFAULT_SCHEDULE_FORM: ScheduleForm = {
  mode: 'daily',
  time: '09:00',
  weekday: '1',
  cron: '',
}

const pad = (value: number): string => String(value).padStart(2, '0')

const intField = (value: string): number | null => (/^\d+$/.test(value) ? Number(value) : null)

export function scheduleFormFromCron(cron: string): ScheduleForm {
  const custom: ScheduleForm = { ...DEFAULT_SCHEDULE_FORM, mode: 'custom', cron }
  const parts = cron.trim().split(/\s+/)
  if (parts.length !== 5) return custom
  const [minuteText, hourText, dom, month, dow] = parts as [string, string, string, string, string]
  const minute = intField(minuteText)
  const hour = intField(hourText)
  if (minute === null || hour === null || minute > 59 || hour > 23) return custom
  if (dom !== '*' || month !== '*') return custom
  const time = `${pad(hour)}:${pad(minute)}`
  if (dow === '*') return { ...DEFAULT_SCHEDULE_FORM, mode: 'daily', time }
  if (dow === '1-5') return { ...DEFAULT_SCHEDULE_FORM, mode: 'weekdays', time }
  const day = intField(dow)
  if (day === null || day > 7) return custom
  return {
    ...DEFAULT_SCHEDULE_FORM,
    mode: 'weekly',
    time,
    weekday: day === 7 ? '0' : String(day),
  }
}

export function cronFromScheduleForm(form: ScheduleForm): string {
  if (form.mode === 'custom') return form.cron.trim()
  const match = /^(\d{1,2}):(\d{1,2})$/.exec(form.time)
  if (match === null) return form.cron.trim()
  const hour = Number(match[1])
  const minute = Number(match[2])
  if (hour > 23 || minute > 59) return form.cron.trim()
  const head = `${minute} ${hour} * *`
  if (form.mode === 'daily') return `${head} *`
  if (form.mode === 'weekdays') return `${head} 1-5`
  return `${head} ${form.weekday}`
}

export function scheduleLabel(cron: string): string {
  const form = scheduleFormFromCron(cron)
  if (form.mode === 'daily') return `每天 ${form.time}`
  if (form.mode === 'weekdays') return `工作日 ${form.time}`
  if (form.mode === 'weekly') return `每${WEEKDAY_LABELS[form.weekday]} ${form.time}`
  const trimmed = form.cron.trim()
  return trimmed === '' ? '自定义' : `自定义 · ${trimmed}`
}
