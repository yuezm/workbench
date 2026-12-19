import type { ReactElement } from 'react'
import { FolderIcon, HomeIcon, PlusIcon } from 'lucide-react'
import type { Project } from '@workbench/protocol/entities'
import { Button } from '@workbench/client-ui-primitives/button'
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

const rowCls = (isActive: boolean): string =>
  cn(
    'flex min-w-0 flex-1 flex-col gap-0.5 rounded-xl px-2.5 py-2 text-left text-sm',
    'transition-colors duration-200 outline-none',
    'focus-visible:ring-2 focus-visible:ring-ring/60',
    isActive
      ? 'bg-accent text-foreground shadow-[inset_0_1px_0_rgb(255_255_255/6%)]'
      : 'text-muted-foreground hover:bg-accent hover:text-foreground',
  )

export function ProjectSwitcher({
  projects,
  activeId,
  onSelect,
  onCreate,
  onEdit,
  executingProjectIds = NO_EXECUTING_PROJECTS,
  defaultExecuting = false,
}: ProjectSwitcherProps): ReactElement {
  const defaultActive = activeId === DEFAULT_PROJECT_ID

  return (
    <section aria-label="工作区列表" className="flex shrink-0 flex-col gap-1.5">
      <div className="flex shrink-0 items-center justify-between gap-2 px-1">
        <span className="text-xs font-medium text-faint-foreground">工作区</span>
        <Button
          type="button"
          variant="quiet"
          size="icon-xs"
          aria-label="添加工作区"
          title="添加工作区"
          onClick={onCreate}
        >
          <PlusIcon className="size-3" />
        </Button>
      </div>

      <ul className="flex max-h-44 min-h-0 flex-col gap-1 overflow-auto">
        {projects.length === 0 && (
          <li className="rounded-xl border border-dashed border-border px-2.5 py-3 text-center text-sm text-faint-foreground">
            还没有工作区，可先落到默认目录
          </li>
        )}

        {projects.map((project) => {
          const isActive = project.id === activeId
          const executing = executingProjectIds.has(project.id)
          return (
            <li key={project.id} className="flex items-center gap-1">
              <button
                type="button"
                aria-current={isActive ? 'page' : undefined}
                aria-label={`工作区：${project.name}${executing ? '，执行中' : ''}`}
                title={executing ? '执行中' : undefined}
                className={rowCls(isActive)}
                onClick={() => onSelect(project.id)}
              >
                <span className="flex w-full min-w-0 items-center gap-2">
                  <FolderIcon
                    className="size-3.5 shrink-0 text-faint-foreground"
                    aria-hidden="true"
                  />
                  <span className="min-w-0 flex-1 truncate font-medium">{project.name}</span>
                  <ExecutingSlot executing={executing} />
                </span>
              </button>

              {/* 编辑只挂在选中项上：工作区列表很短，常驻按钮反而挤掉名称 */}
              {isActive && (
                <button
                  type="button"
                  aria-label={`编辑工作区 ${project.name}`}
                  title="编辑工作区"
                  className={cn(
                    'inline-flex size-6 shrink-0 items-center justify-center rounded-md text-faint-foreground',
                    'transition-colors duration-150 outline-none',
                    'hover:bg-accent hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring/60',
                  )}
                  onClick={() => onEdit(project)}
                >
                  <EditIcon className="size-3.5" />
                </button>
              )}
            </li>
          )
        })}

        <li className="flex items-center gap-1">
          {/* 默认目录：没有项目时的落点，聊天与任务共用；不对应项目行，所以没有编辑入口 */}
          <button
            type="button"
            aria-current={defaultActive ? 'page' : undefined}
            aria-label={defaultExecuting ? '默认目录，执行中' : '默认目录'}
            title={defaultExecuting ? '执行中' : undefined}
            className={rowCls(defaultActive)}
            onClick={() => onSelect(DEFAULT_PROJECT_ID)}
          >
            <span className="flex w-full min-w-0 items-center gap-2">
              <HomeIcon className="size-3.5 shrink-0 text-faint-foreground" aria-hidden="true" />
              <span className="min-w-0 flex-1 truncate font-medium">默认目录</span>
              <ExecutingSlot executing={defaultExecuting} />
            </span>
          </button>
        </li>
      </ul>
    </section>
  )
}
