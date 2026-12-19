import { useCallback, useEffect, useState, type ReactElement } from 'react'
import type { DirListing } from '@workbench/protocol/http'
import { Button } from '@workbench/client-ui-primitives/button'
import {
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@workbench/client-ui-primitives/dialog'
import { Tooltip, TooltipContent, TooltipTrigger } from '@workbench/client-ui-primitives/tooltip'
import { FormError } from './form-error'

export interface FolderPickerDialogProps {
  start?: string
  /** 由调用方注入目录读取，便于多个入口复用及单测喂假目录树。 */
  list: (path?: string) => Promise<DirListing>
  onPick(path: string): void
  onCancel(): void
}

const errorText = (error: unknown): string =>
  error instanceof Error ? error.message : String(error)

export function FolderPickerDialog({
  start,
  list,
  onPick,
  onCancel,
}: FolderPickerDialogProps): ReactElement {
  const [listing, setListing] = useState<DirListing | null>(null)
  const [error, setError] = useState<string | null>(null)

  const load = useCallback(
    async (path?: string): Promise<void> => {
      try {
        setListing(await list(path))
        setError(null)
      } catch (e) {
        setError(errorText(e))
      }
    },
    [list],
  )

  useEffect(() => {
    // 微任务中加载：effect 同步阶段改 state 会触发级联渲染。
    void Promise.resolve().then(() => load(start))
  }, [load, start])

  const loading = listing === null && error === null
  const parent = listing?.parent ?? null
  const entries = listing?.entries ?? []
  const roots = listing?.roots ?? []
  const onRoot = (root: string): boolean =>
    listing !== null && listing.path.toLowerCase().startsWith(root.toLowerCase())

  return (
    <Dialog
      open
      onOpenChange={() => {
        // 受控且无 Trigger：dismiss 只会传 false，直接交给 onCancel。
        onCancel()
      }}
    >
      <DialogContent className="max-h-[80vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle>选择文件夹</DialogTitle>
        </DialogHeader>

        <div className="flex flex-col gap-3">
          <div className="flex items-center gap-2">
            <Button
              type="button"
              variant="secondary"
              size="sm"
              disabled={parent === null}
              onClick={() => {
                void load(parent ?? undefined)
              }}
            >
              上一级
            </Button>
            <Tooltip>
              <TooltipTrigger asChild>
                <span
                  aria-label="当前目录"
                  className="min-w-0 flex-1 truncate font-mono text-xs text-muted-foreground"
                >
                  {listing?.path ?? '读取中…'}
                </span>
              </TooltipTrigger>
              {listing && <TooltipContent>{listing.path}</TooltipContent>}
            </Tooltip>
          </div>

          {/* 盘根没有上级路径，用宿主提供的 roots 切换盘符；只有一个盘时省去入口。 */}
          {roots.length > 1 && (
            <div role="group" aria-label="盘符" className="flex flex-wrap items-center gap-1.5">
              {roots.map((root) => (
                <Button
                  key={root}
                  type="button"
                  variant={onRoot(root) ? 'secondary' : 'quiet'}
                  size="xs"
                  aria-current={onRoot(root) ? 'true' : undefined}
                  aria-label={`切换到 ${root}`}
                  onClick={() => {
                    void load(root)
                  }}
                >
                  <span className="font-mono">{root}</span>
                </Button>
              ))}
            </div>
          )}

          <ul
            aria-label="目录列表"
            className="max-h-64 min-h-24 overflow-y-auto rounded-md border border-border"
          >
            {entries.map((entry) => (
              <li key={entry.path}>
                <button
                  type="button"
                  className="flex w-full items-center gap-2 px-3 py-2 text-left text-sm hover:bg-accent hover:text-accent-foreground"
                  onClick={() => {
                    void load(entry.path)
                  }}
                >
                  <span aria-hidden="true" className="text-muted-foreground">
                    📁
                  </span>
                  <span className="min-w-0 flex-1 truncate">{entry.name}</span>
                </button>
              </li>
            ))}
            {!loading && entries.length === 0 && error === null && (
              <li className="px-3 py-2 text-xs text-muted-foreground">这个目录下没有子目录</li>
            )}
          </ul>

          <FormError message={error} onDismiss={() => setError(null)} />

          <DialogFooter>
            <Button type="button" variant="quiet" onClick={onCancel}>
              取消
            </Button>
            <Button
              type="button"
              disabled={listing === null}
              onClick={() => {
                if (listing !== null) onPick(listing.path)
              }}
            >
              选这个文件夹
            </Button>
          </DialogFooter>
        </div>
      </DialogContent>
    </Dialog>
  )
}
