/** 装配根：把连接器令牌签发接到调度器，服务地址由 lifecycle 在 HTTP 监听后回填。 */
import type { CodeHostService } from '@workbench/host-code-host'
import type { RunRow } from '@workbench/protocol/entities'

export interface ConnectorSchedulerBinding {
  issue(
    run: RunRow,
    leaseId: string,
  ): { url: string; token: string; stateDir?: string; cliPath?: string }
  revoke(runId: string): void
}

export interface ConnectorEnvSource {
  readonly connector: ConnectorSchedulerBinding
  setUrl(url: string): void
}

/**
 * 令牌绑定当前任务/阶段/运行与工作目录、主分支；地址未回填（HTTP 尚未监听）时
 * 不签发，避免子进程拿到连不上的地址。
 */
export function createConnectorEnvSource(deps: {
  service: Pick<CodeHostService, 'tokens'>
  mainBranchOf: (run: RunRow) => string | null
  /** 宿主数据目录下的连接器状态目录（「等CI」检查命令跨轮保存计时与宽限）；缺省不注入。 */
  stateDir?: string
  /** 连接器 CLI 单文件产物绝对路径；缺省不注入。 */
  cliPath?: string
}): ConnectorEnvSource {
  let baseUrl: string | null = null
  return {
    connector: {
      issue: (run, leaseId) => {
        if (baseUrl === null) throw new Error('连接器服务地址尚未就绪')
        const token = deps.service.tokens.issue({
          runId: run.id,
          taskId: run.taskId,
          stageId: run.stageId,
          leaseId,
          cwd: run.cwd,
          mainBranch: (deps.mainBranchOf(run) ?? '').trim(),
        })
        return {
          url: baseUrl,
          token,
          ...(deps.stateDir === undefined || deps.stateDir === ''
            ? {}
            : { stateDir: deps.stateDir }),
          ...(deps.cliPath === undefined || deps.cliPath === '' ? {} : { cliPath: deps.cliPath }),
        }
      },
      revoke: (runId) => {
        deps.service.tokens.revokeRun(runId)
      },
    },
    setUrl: (url) => {
      baseUrl = url.replace(/\/+$/, '')
    },
  }
}
