import type { ReactElement } from 'react'
import {
  FolderGit2Icon,
  FolderIcon,
  GitBranchIcon,
  GitCommitHorizontalIcon,
  PackageIcon,
} from 'lucide-react'
import type { Run, RunDeliverables } from '@workbench/protocol/entities'
import type { ReviewReport } from '@workbench/protocol/review'
import { useKernelViewState } from '@workbench/client-shell/useKernelView'
import { Badge } from '@workbench/client-ui-kit/badge'
import { InfoMetaRow } from './InfoMetaRow'
import { AgentIcon, RuntimeIcon } from './icons'
import { runOutcome, sortRuns, type StageRef } from './TaskActivity'

export interface TaskExecutionPanelProps {
  runs: Run[]
  stages?: ReadonlyArray<StageRef>
  reports?: readonly ReviewReport[]
}

export function TaskExecutionPanel({
  runs,
  stages = [],
  reports = [],
}: TaskExecutionPanelProps): ReactElement | null {
  const ordered = sortRuns(runs)
  const latest = ordered.at(-1)
  const active = latest !== undefined
  const agentsState = useKernelViewState('agents.all', active ? undefined : null)
  const runtimesState = useKernelViewState('runtimes.all', active ? undefined : null)
  const needsDefaultDir = latest !== undefined && latest.cwd === ''
  const defaultWorkdirState = useKernelViewState(
    'runtimes.default-workdir',
    needsDefaultDir ? undefined : null,
  )
  if (latest === undefined) return null
  const latestOutcome = runOutcome(
    latest,
    stages.find((stage) => stage.id === latest.stageId),
    reports,
  )

  const agent =
    latest.agentId === null
      ? undefined
      : agentsState.data?.find((item) => item.id === latest.agentId)
  const actor = latest.agentId === null ? '脚本' : (agent?.name ?? latest.agentId)
  const runtime =
    latest.runtimeId === null
      ? undefined
      : runtimesState.data?.find((item) => item.id === latest.runtimeId)
  const runtimeName = latest.runtimeId === null ? null : (runtime?.name ?? latest.runtimeId)
  const directory = latest.cwd !== '' ? latest.cwd : defaultWorkdirState.data || '宿主默认目录'

  // 后续轮次常不重申交付，沿用最近一次声明，避免分支在换阶段时消失。
  const delivered = ordered.reduce<RunDeliverables | null>(
    (found, run) => run.deliverables ?? found,
    null,
  )
  const branch = delivered?.branch?.trim() ? delivered.branch : null
  const worktree = delivered?.worktree?.trim() ? delivered.worktree : null
  const base = delivered?.base?.trim() ? delivered.base : null
  const commits = delivered?.commits.length ?? 0
  const files = delivered?.files.length ?? 0
  const summary = [commits > 0 ? `${commits} 个提交` : '', files > 0 ? `${files} 个文件` : '']
    .filter(Boolean)
    .join(' · ')

  return (
    <section aria-label="最近一次执行" className="flex flex-col gap-2 px-4 py-3">
      <div className="flex items-center gap-2">
        <h3 className="text-base font-semibold text-foreground">最近一次执行</h3>
        <Badge tone={latestOutcome.tone} className="ml-auto">
          {latestOutcome.label}
        </Badge>
      </div>
      <dl className="flex flex-col gap-1.5">
        <InfoMetaRow icon={<AgentIcon className="size-3" />} label="执行者" value={actor} />
        {runtimeName !== null && (
          <InfoMetaRow
            icon={<RuntimeIcon className="size-3" />}
            label="运行时"
            value={runtimeName}
          />
        )}
        <InfoMetaRow
          icon={<FolderIcon className="size-3" aria-hidden="true" />}
          label="执行目录"
          value={directory}
          mono
          copyLabel="复制执行目录"
        />
        {branch !== null && (
          <InfoMetaRow
            icon={<GitBranchIcon className="size-3" aria-hidden="true" />}
            label="分支"
            value={branch}
            mono
            copyLabel="复制分支"
          />
        )}
        {worktree !== null && worktree !== directory && (
          <InfoMetaRow
            icon={<FolderGit2Icon className="size-3" aria-hidden="true" />}
            label="工作树"
            value={worktree}
            mono
            copyLabel="复制工作树路径"
          />
        )}
        {base !== null && (
          <InfoMetaRow
            icon={<GitCommitHorizontalIcon className="size-3" aria-hidden="true" />}
            label="基线"
            value={base}
            mono
          />
        )}
        {summary !== '' && (
          <InfoMetaRow
            icon={<PackageIcon className="size-3" aria-hidden="true" />}
            label="交付"
            value={summary}
          />
        )}
      </dl>
    </section>
  )
}
