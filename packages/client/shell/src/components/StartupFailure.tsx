import type { ReactElement } from 'react'

export interface StartupFailureProps {
  message?: string
}

export function StartupFailure({
  message = '无法连接工作台服务（/api/info 无响应）',
}: StartupFailureProps): ReactElement {
  return (
    <div role="alert" className="grid h-screen place-items-center bg-background p-6">
      <div className="flex w-full max-w-md flex-col gap-2 rounded-xl border border-destructive/30 bg-destructive/10 p-5">
        <h1 className="text-base font-semibold text-foreground">界面没有加载成功</h1>
        <p className="text-sm break-words text-destructive">{message}</p>
        <p className="text-xs text-muted-foreground">
          确认服务进程在跑（`pnpm start`），并核对地址与端口。
        </p>
      </div>
    </div>
  )
}
