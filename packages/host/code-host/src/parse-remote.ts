/** 远端 URL → { host, projectPath }；认 git@host:path、ssh://、http(s):// 三种写法。 */
import type { RemoteInfo } from './types'

/** 不支持的写法统一返回 null（含 http:/// 这类缺主机的畸形 URL）。 */
export function parseRemote(url: string): RemoteInfo | null {
  const raw = url.trim()
  let host: string
  let projectPath: string
  if (/^https?:\/\//u.test(raw)) {
    // 空主机（https:///path）在 URL 解析里会把首段路径当主机，须先挡掉。
    if (/^https?:\/\/\//u.test(raw)) return null
    const parsed = new URL(raw)
    host = parsed.host
    projectPath = parsed.pathname.replace(/^\/+/u, '')
  } else {
    const scp = /^(?:ssh:\/\/)?(?:[^@/]+@)?([^:/]+)[:/](.+)$/u.exec(raw)
    if (scp === null) return null
    host = scp[1]
    projectPath = scp[2]
  }
  projectPath = projectPath.replace(/\.git$/u, '').replace(/\/+$/u, '')
  return { host: host.toLowerCase(), projectPath }
}
