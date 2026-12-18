import React from 'react'
import ReactDOM from 'react-dom/client'
import { ErrorBoundary } from '@workbench/client-ui-kit/error-boundary'
import { toast } from '@workbench/client-ui-kit/toast'
import { StartupFailure } from '@workbench/client-shell/components/StartupFailure'
import { Workbench } from '@workbench/client-shell/Workbench'
import { configureKernel } from '@workbench/client-kernel-store'
import { pushOpenTarget } from '@workbench/client-shell/openTarget'
import { setServerInfo } from '@workbench/client-shell/server-info'
import { createWebBridge } from '@workbench/client-bridge'
import { initTheme } from '@workbench/client-ui-kit/theme'
import '@workbench/client-shell/styles/global.css'

/** 先探服务再渲染，服务未起时给启动失败提示，避免只呈现空白卡片。 */
const container = document.getElementById('root') as HTMLElement
const root = ReactDOM.createRoot(container)
const bridge = createWebBridge()
window.workbench = bridge

// 主题先落地再渲染：`<html>` 上的 light/dark 类要在首帧前挂好，避免闪一下默认主题。
initTheme()

const errorText = (error: unknown): string =>
  error instanceof Error ? error.message : String(error)

async function boot(): Promise<void> {
  try {
    // 探一次服务，并把读数存进 shell store：顶部栏的版本号与设置页的「服务」一栏都读它
    setServerInfo(await bridge.info())
  } catch (error) {
    root.render(<StartupFailure message={`无法连接工作台服务：${errorText(error)}`} />)
    return
  }

  configureKernel(bridge)
  // 订阅发生在渲染前，服务端在页面加载期间推来的知会也进得来。
  bridge.onNotice((notice) => {
    toast(notice.body === '' ? notice.title : `${notice.title}：${notice.body}`, 'info')
    if (notice.target !== undefined) pushOpenTarget(notice.target)
  })

  root.render(
    <React.StrictMode>
      <ErrorBoundary>
        <Workbench />
      </ErrorBoundary>
    </React.StrictMode>,
  )
}

void boot()
