import { useState, type ReactElement } from 'react'
import { FolderIcon, HomeIcon, PlusIcon, Trash2Icon } from 'lucide-react'
import type { Project } from '@workbench/protocol/entities'
import { Button } from '@workbench/client-ui-primitives/button'
import { Tooltip, TooltipContent, TooltipTrigger } from '@workbench/client-ui-primitives/tooltip'
import { cn } from '@workbench/client-ui-kit/cn'
import { EditIcon } from './icons'

/** 默认目录哨兵 id：不对应任何项目行；数据侧用 projectId=null 表达 */
export const DEFAULT_PROJECT_ID = '__default__'

/** 没有执行中项目时的缺省集合：引用稳定，避免每次渲染新建。 */
const NO_EXECUTING_PROJECTS: ReadonlySet<string> = new Set()

export interface ProjectSwitcherProps {
  projects: Project[]
  activeId: string | undefined
  onSelect: (id: string) => void
  onCreate: () => void
  onEdit: (project: Project) => void
  onRemove: (project: Project) => void
  executingProjectIds?: ReadonlySet<string>
  defaultExecuting?: boolean
}

/** 行首状态槽固定宽度：转圈出现或消失时项目名不左右挪位 */
function ExecutingSlot({ executing }: { executing: boolean }): ReactElement {
  return (
    <span className="flex size-4 shrink-0 items-center justify-center">
      {executing && (
        <span
          data-slot="executing-indicator"
          aria-hidden="true"
          className="size-3.5 animate-spin rounded-full border-[1.5px] border-brand/25 border-t-brand motion-reduce:animate-none"
        />
      )}
    </span>
  )
}

const rowCls = (isActive: boolean, suppressFocusRing: boolean): string =>
  cn(
    'flex min-w-0 flex-1 flex-col gap-0.5 rounded-lg px-2.5 py-2 text-left text-sm',
    'transition-[color,background-color,box-shadow] duration-200 outline-none',
    // 指针点击（含按住 Shift 点击）后浏览器可能仍判定 :focus-visible，由调用方按焦点来源决定是否画环
    !suppressFocusRing && 'focus-visible:ring-2 focus-visible:ring-ring/60',
    isActive
      ? 'bg-accent text-foreground shadow-[inset_0_1px_0_rgb(255_255_255/6%)] ring-1 ring-border/70'
      : 'text-muted-foreground hover:bg-accent/60 hover:text-foreground',
  )

/** 操作浮层绝对定位在行右侧，不占名称宽度；只在 hover 或键盘 focus-visible 聚焦时显示并接收点击。 */
const hoverActionCls = cn(
  'pointer-events-none absolute top-1/2 right-1.5 z-10 flex -translate-y-1/2 items-center gap-0.5 rounded-lg bg-accent px-0.5',
  'opacity-0 transition-opacity duration-150',
  'group-hover:pointer-events-auto group-hover:opacity-100',
  'group-has-[:focus-visible]:pointer-events-auto group-has-[:focus-visible]:opacity-100',
)

const hiddenActionStyle = { opacity: 0 } as const
// 键盘 focus-visible 后鼠标按下时浏览器仍保留 :focus-visible，需单独压掉残留操作层
const suppressedActionStyle = { opacity: 0, pointerEvents: 'none' } as const

export function ProjectSwitcher({
  projects,
  activeId,
  onSelect,
  onCreate,
  onEdit,
  onRemove,
  executingProjectIds = NO_EXECUTING_PROJECTS,
  defaultExecuting = false,
}: ProjectSwitcherProps): ReactElement {
  const [hoveredId, setHoveredId] = useState<string | null>(null)
  const [keyboardFocusId, setKeyboardFocusId] = useState<string | null>(null)
  const [suppressedFocusId, setSuppressedFocusId] = useState<string | null>(null)
  /** 最近一次指针按下命中的行：指针聚焦不画焦点环 */
  const [pointerFocusId, setPointerFocusId] = useState<string | null>(null)
  const defaultActive = activeId === DEFAULT_PROJECT_ID
  const defaultRow = (
    <button
      type="button"
      aria-current={defaultActive ? 'page' : undefined}
      aria-label={defaultExecuting ? '默认目录，执行中' : '默认目录'}
      className={rowCls(defaultActive, pointerFocusId === DEFAULT_PROJECT_ID)}
      onClick={() => onSelect(DEFAULT_PROJECT_ID)}
    >
      <span className="flex w-full min-w-0 items-center gap-2">
        <HomeIcon
          className="size-3.5 shrink-0 translate-y-px text-faint-foreground"
          aria-hidden="true"
        />
        <span className="min-w-0 flex-1 truncate font-medium">默认目录</span>
        <ExecutingSlot executing={defaultExecuting} />
      </span>
    </button>
  )

  return (
    <section aria-label="工作区列表" className="flex shrink-0 flex-col gap-1.5">
      <div className="flex shrink-0 items-center justify-between gap-2 px-2">
        <span className="text-xs font-medium text-faint-foreground">工作区</span>
        <Button
          type="button"
          variant="ghost"
          size="icon-xs"
          aria-label="添加工作区"
          onClick={onCreate}
        >
          <PlusIcon className="size-3" />
        </Button>
      </div>

      {/* 负外边距补偿内边距：为行焦点环留出 ≥3px，避免被滚动容器裁掉 */}
      <ul className="-m-1 flex max-h-44 min-h-0 flex-col gap-1 overflow-auto p-1">
        {projects.length === 0 && (
          <li className="rounded-lg border border-dashed border-border px-2.5 py-3 text-center text-sm text-faint-foreground">
            还没有工作区，
            <br />
            任务会落在默认目录
          </li>
        )}

        {projects.map((project) => {
          const isActive = project.id === activeId
          const executing = executingProjectIds.has(project.id)
          const actionsVisible = hoveredId === project.id || keyboardFocusId === project.id
          const actionsStyle = actionsVisible
            ? undefined
            : suppressedFocusId === project.id
              ? suppressedActionStyle
              : hiddenActionStyle
          const row = (
            <button
              type="button"
              aria-current={isActive ? 'page' : undefined}
              aria-label={`工作区：${project.name}${executing ? '，执行中' : ''}`}
              className={rowCls(isActive, pointerFocusId === project.id)}
              onClick={() => onSelect(project.id)}
            >
              <span className="flex w-full min-w-0 items-center gap-2">
                <FolderIcon
                  className="size-3.5 shrink-0 translate-y-px text-faint-foreground"
                  aria-hidden="true"
                />
                <span className="min-w-0 flex-1 truncate font-medium">{project.name}</span>
                <ExecutingSlot executing={executing} />
              </span>
            </button>
          )
          return (
            <li
              key={project.id}
              className="group relative flex items-center"
              onMouseEnter={() => setHoveredId(project.id)}
              onMouseLeave={() => setHoveredId(null)}
              onPointerDown={() => {
                if (keyboardFocusId === project.id) setSuppressedFocusId(project.id)
                setKeyboardFocusId(null)
                setPointerFocusId(project.id)
              }}
              onFocus={(event) => {
                if (event.target.matches(':focus-visible')) {
                  setSuppressedFocusId(null)
                  setKeyboardFocusId(project.id)
                  setPointerFocusId(null)
                }
              }}
              onBlur={(event) => {
                if (!event.currentTarget.contains(event.relatedTarget as Node | null)) {
                  setKeyboardFocusId(null)
                  setPointerFocusId((prev) => (prev === project.id ? null : prev))
                }
              }}
            >
              {executing ? (
                <Tooltip>
                  <TooltipTrigger asChild>{row}</TooltipTrigger>
                  <TooltipContent>执行中</TooltipContent>
                </Tooltip>
              ) : (
                row
              )}

              <span className={hoverActionCls} style={actionsStyle}>
                <button
                  type="button"
                  aria-label={`编辑工作区 ${project.name}`}
                  className={cn(
                    'inline-flex size-6 shrink-0 items-center justify-center rounded-md text-faint-foreground',
                    'transition-colors duration-150 outline-none',
                    'hover:bg-accent hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring/60',
                  )}
                  onClick={() => onEdit(project)}
                >
                  <EditIcon className="size-3.5" />
                </button>
                <button
                  type="button"
                  aria-label={`删除工作区 ${project.name}`}
                  className={cn(
                    'inline-flex size-6 shrink-0 items-center justify-center rounded-md text-destructive',
                    'transition-colors duration-150 outline-none',
                    'hover:bg-destructive/10 hover:text-destructive focus-visible:ring-2 focus-visible:ring-destructive/40',
                  )}
                  onClick={() => onRemove(project)}
                >
                  <Trash2Icon className="size-3.5" aria-hidden="true" />
                </button>
              </span>
            </li>
          )
        })}

        <li
          className="flex items-center gap-1"
          onPointerDown={() => setPointerFocusId(DEFAULT_PROJECT_ID)}
          onFocus={(event) => {
            if (event.target.matches(':focus-visible')) setPointerFocusId(null)
          }}
          onBlur={() => setPointerFocusId((prev) => (prev === DEFAULT_PROJECT_ID ? null : prev))}
        >
          {/* 默认目录：没有项目时的落点，聊天与任务共用；不对应项目行，所以没有编辑入口 */}
          {defaultExecuting ? (
            <Tooltip>
              <TooltipTrigger asChild>{defaultRow}</TooltipTrigger>
              <TooltipContent>执行中</TooltipContent>
            </Tooltip>
          ) : (
            defaultRow
          )}
        </li>
      </ul>
    </section>
  )
}
