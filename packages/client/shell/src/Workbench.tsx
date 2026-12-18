import type { ReactElement } from 'react'
import type { AppPlugin } from './types'
import { appPlugins as registeredApps } from './registry'
import { selectApp, useActiveAppId } from './openTarget'
import { ErrorBoundary } from '@workbench/client-ui-kit/error-boundary'
import { ToastHost } from '@workbench/client-ui-kit/toast'
import { TopBar } from './components/TopBar'

interface WorkbenchProps {
  apps?: AppPlugin[]
}

export function Workbench({ apps = registeredApps }: WorkbenchProps): ReactElement {
  // 当前 app 放在导航 store，避免 effect 校正引发级联渲染或与落点消费互相覆盖。
  const chosenId = useActiveAppId()
  const activeId =
    chosenId !== null && apps.some((app) => app.id === chosenId) ? chosenId : (apps[0]?.id ?? '')
  const active = apps.find((a) => a.id === activeId) ?? apps[0]

  return (
    <div className="relative flex h-screen flex-col overflow-hidden bg-background text-foreground">
      <TopBar apps={apps} activeId={active?.id ?? ''} onSelect={selectApp} />
      {/* 按 app 重建兜底，隔离崩溃；容器撑满内容槽，app 无需再写 w-full。 */}
      <main className="flex min-h-0 min-w-0 flex-1 overflow-hidden [&>*]:min-w-0 [&>*]:flex-1">
        <ErrorBoundary key={active?.id ?? 'none'}>
          {active ? <active.component /> : null}
        </ErrorBoundary>
      </main>
      {/* 提示队列挂在根上，切换 app 不中断正在退场的提示。 */}
      <ToastHost />
    </div>
  )
}
