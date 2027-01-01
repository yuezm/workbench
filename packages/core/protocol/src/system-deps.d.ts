/** 系统依赖体检：宿主现场探测的结果形状；只含状态与来源，绝不携带 token。 */
export type SystemDependencyId = 'node' | 'git' | 'gh'

/** ok = 已就绪；missing = 找不到可执行文件；needs_login = gh 已安装但没有可用凭据。 */
export type SystemDependencyStatus = 'ok' | 'missing' | 'needs_login'

/** GitHub 凭据来源：gh 登录态或环境变量；环境变量优先，与连接器调用 GitHub API 的取用顺序一致。 */
export type SystemDependencyAuthSource = 'GH_TOKEN' | 'GITHUB_TOKEN' | 'gh'

export interface SystemDependency {
  id: SystemDependencyId
  label: string
  /** 这项依赖在工作台里负责什么。 */
  purpose: string
  status: SystemDependencyStatus
  /** 探测到的 CLI 版本；Node 取进程自身版本；读不到为 null。 */
  version: string | null
  /** 解析到的可执行文件绝对路径；仅用环境变量凭据且未装 gh 时为 null。 */
  path: string | null
  /** 仅 gh 会填：凭据来源；无关或未就绪为 null。 */
  authSource: SystemDependencyAuthSource | null
  /** 未就绪时的可执行指引；就绪为 null。 */
  hint: string | null
}
