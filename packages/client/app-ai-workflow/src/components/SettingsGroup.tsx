import type { ReactElement, ReactNode } from 'react'
import { Panel } from '@workbench/client-ui-kit/panel'

interface SettingsGroupProps {
  title: string
  description?: string
  action?: ReactNode
  children: ReactNode
}

/** 设置页分组：标题与说明在上，按组分隔的列表或控件放在下面一张面板里。 */
export function SettingsGroup({
  title,
  description,
  action,
  children,
}: SettingsGroupProps): ReactElement {
  return (
    <section className="flex flex-col gap-2">
      <div className="flex items-start gap-3 px-0.5">
        <div className="flex min-w-0 flex-1 flex-col gap-1">
          <h3 className="text-sm font-semibold text-foreground">{title}</h3>
          {description !== undefined && (
            <p className="text-xs text-muted-foreground">{description}</p>
          )}
        </div>
        {action}
      </div>
      <Panel className="animate-rise">{children}</Panel>
    </section>
  )
}
