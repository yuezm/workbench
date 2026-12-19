import type { ReactElement, ReactNode } from 'react'
import { Button } from '@workbench/client-ui-primitives/button'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@workbench/client-ui-primitives/dialog'

export interface ConfirmDialogProps {
  title: string
  description: ReactNode
  onConfirm: () => void
  onCancel: () => void
}

/** 不可撤销动作的二次确认：确认按钮只负责放行，命令由调用方在 onConfirm 里发起。 */
export function ConfirmDialog({
  title,
  description,
  onConfirm,
  onCancel,
}: ConfirmDialogProps): ReactElement {
  return (
    <Dialog
      open
      onOpenChange={() => {
        // Radix 受控弹窗无 Trigger：dismiss 只会发 false，故直接收口
        onCancel()
      }}
    >
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>{title}</DialogTitle>
          <DialogDescription>{description}</DialogDescription>
        </DialogHeader>
        <DialogFooter>
          <Button type="button" variant="quiet" size="sm" onClick={onCancel}>
            取消
          </Button>
          <Button type="button" variant="destructive" size="sm" onClick={onConfirm}>
            删除
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
