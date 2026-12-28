import { Component, type ErrorInfo, type ReactNode } from 'react'
import { Button } from '@workbench/client-ui-primitives/button'

export interface ErrorBoundaryProps {
  children: ReactNode
  title?: string
}

interface ErrorBoundaryState {
  error: Error | null
}

export class ErrorBoundary extends Component<ErrorBoundaryProps, ErrorBoundaryState> {
  state: ErrorBoundaryState = { error: null }

  static getDerivedStateFromError(error: unknown): ErrorBoundaryState {
    return { error: error instanceof Error ? error : new Error(String(error)) }
  }

  componentDidCatch(error: Error, info: ErrorInfo): void {
    // 只记异常与组件栈，不落提示词、正文等业务数据。
    console.error('[workbench] 渲染失败', error, info.componentStack)
  }

  private readonly reload = (): void => {
    window.location.reload()
  }

  render(): ReactNode {
    const error = this.state.error
    if (error === null) return this.props.children
    return (
      <div role="alert" className="grid h-full place-items-center p-6">
        <div className="flex w-full max-w-md flex-col gap-2 rounded-xl border border-destructive/30 bg-destructive/10 p-5">
          <h2 className="text-base font-semibold text-foreground">
            {this.props.title ?? '界面出错了'}
          </h2>
          <p className="text-sm break-words text-destructive">{error.message}</p>
          <p className="text-xs text-muted-foreground">
            数据没有丢：界面由事实日志重建，重新加载后继续。反复出现请记下上面的文案。
          </p>
          <div className="mt-1 flex justify-end">
            <Button variant="secondary" size="sm" onClick={this.reload}>
              重新加载
            </Button>
          </div>
        </div>
      </div>
    )
  }
}
