import type { ReactElement } from 'react'
import { Panel } from '@workbench/client-ui-kit/panel'
import { GeneralIcon } from './icons'

/** 通用设置本期只放空态说明：语言、开机启动等后续提供，不放禁用假开关。 */
export function GeneralSettings(): ReactElement {
  return (
    <Panel className="flex animate-rise flex-col items-center gap-3 px-6 py-10 text-center">
      <span
        aria-hidden="true"
        className="grid size-9 place-items-center rounded-xl bg-accent text-faint-foreground"
      >
        <GeneralIcon className="size-4" />
      </span>
      <p className="text-sm font-medium text-foreground">语言、开机启动等通用设置将在后续提供</p>
      <p className="text-xs text-muted-foreground">后续版本会在这里集中提供通用类设置。</p>
    </Panel>
  )
}
