import { describe, expect, it } from 'vitest'
import {
  cronFromScheduleForm,
  DEFAULT_SCHEDULE_FORM,
  scheduleFormFromCron,
  scheduleLabel,
  WEEKDAY_OPTIONS,
} from '@workbench/client-app-ai-workflow/model/schedule-time'

describe('scheduleFormFromCron', () => {
  it('每天 / 工作日 / 每周（含周日 0 与 7）还原为友好字段', () => {
    expect(scheduleFormFromCron('0 9 * * *')).toEqual({
      ...DEFAULT_SCHEDULE_FORM,
      mode: 'daily',
      time: '09:00',
    })
    expect(scheduleFormFromCron('30 10 * * 1-5')).toEqual({
      ...DEFAULT_SCHEDULE_FORM,
      mode: 'weekdays',
      time: '10:30',
    })
    expect(scheduleFormFromCron('5 7 * * 1')).toEqual({
      ...DEFAULT_SCHEDULE_FORM,
      mode: 'weekly',
      time: '07:05',
      weekday: '1',
    })
    expect(scheduleFormFromCron('0 9 * * 0')).toMatchObject({ mode: 'weekly', weekday: '0' })
    expect(scheduleFormFromCron('0 9 * * 7')).toMatchObject({ mode: 'weekly', weekday: '0' })
  })

  it('非标准表达式原样落到自定义 cron', () => {
    for (const cron of ['0 9 * *', 'bad', '99 9 * * *', '0 24 * * *', '0 9 1 * *', '0 9 * 1 *']) {
      expect(scheduleFormFromCron(cron)).toEqual({
        ...DEFAULT_SCHEDULE_FORM,
        mode: 'custom',
        cron,
      })
    }
    expect(scheduleFormFromCron('0 9 * * x')).toMatchObject({ mode: 'custom' })
    expect(scheduleFormFromCron('0 9 * * 9')).toMatchObject({ mode: 'custom' })
  })
})

describe('cronFromScheduleForm', () => {
  it('四种模式转成 5 段 cron', () => {
    expect(cronFromScheduleForm({ ...DEFAULT_SCHEDULE_FORM, mode: 'daily', time: '09:00' })).toBe(
      '0 9 * * *',
    )
    expect(
      cronFromScheduleForm({ ...DEFAULT_SCHEDULE_FORM, mode: 'weekdays', time: '10:30' }),
    ).toBe('30 10 * * 1-5')
    expect(
      cronFromScheduleForm({
        ...DEFAULT_SCHEDULE_FORM,
        mode: 'weekly',
        time: '07:05',
        weekday: '1',
      }),
    ).toBe('5 7 * * 1')
    expect(
      cronFromScheduleForm({ ...DEFAULT_SCHEDULE_FORM, mode: 'custom', cron: '  15 4 * * 2  ' }),
    ).toBe('15 4 * * 2')
  })

  it('时间非法时回落到自定义 cron 原值，不抛异常', () => {
    expect(cronFromScheduleForm({ ...DEFAULT_SCHEDULE_FORM, mode: 'daily', time: '25:00' })).toBe(
      '',
    )
    expect(cronFromScheduleForm({ ...DEFAULT_SCHEDULE_FORM, mode: 'daily', time: '9' })).toBe('')
    expect(
      cronFromScheduleForm({
        ...DEFAULT_SCHEDULE_FORM,
        mode: 'daily',
        time: 'bad',
        cron: '0 8 * * *',
      }),
    ).toBe('0 8 * * *')
  })
})

describe('scheduleLabel', () => {
  it('把常见 cron 展示为可读时间，其余标自定义', () => {
    expect(scheduleLabel('0 9 * * *')).toBe('每天 09:00')
    expect(scheduleLabel('30 10 * * 1-5')).toBe('工作日 10:30')
    expect(scheduleLabel('5 7 * * 1')).toBe('每周一 07:05')
    expect(scheduleLabel('0 9 * * 0')).toBe('每周日 09:00')
    expect(scheduleLabel('0 9 1 * *')).toBe('自定义 · 0 9 1 * *')
    expect(scheduleLabel('')).toBe('自定义')
  })

  it('星期选项覆盖周一到周日', () => {
    expect(WEEKDAY_OPTIONS.map((item) => item.label)).toEqual([
      '周一',
      '周二',
      '周三',
      '周四',
      '周五',
      '周六',
      '周日',
    ])
  })
})
