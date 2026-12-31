/** 远端 URL → { host, projectPath }；认 git@host:path、ssh://、http(s):// 三种写法。 */
import type { RemoteInfo } from './types'

export function parseRemote(url: string): RemoteInfo | null {
  const raw = url.trim()
  let host: string
  let projectPath: string
  if (raw.startsWith('http://') || raw.startsWith('https://')) {
    const parsed = new URL(raw)
    host = parsed.host
    projectPath = parsed.pathname.replace(/^\/+/, '')
  } else {
    const scp = /^(?:ssh:\/\/)?(?:[^@/]+@)?([^:/]+)[:/](.+)$/.exec(raw)
    if (scp === null) return null
    host = scp[1]
    projectPath = scp[2]
  }
  projectPath = projectPath.replace(/\.git$/, '').replace(/\/+$/, '')
  if (host === '' || projectPath === '') return null
  return { host: host.toLowerCase(), projectPath }
}
