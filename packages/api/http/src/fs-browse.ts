/** 只列目录不列文件；仅接受绝对路径（~ 展开、空值取主目录），坏子项跳过，错误只回可读文案；roots 供跨盘符跳转。 */
import { existsSync, readdirSync, statSync } from 'node:fs'
import { homedir } from 'node:os'
import path from 'node:path'
import type { DirEntryRow, DirListing } from '@workbench/protocol/http'

export class BrowseError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'BrowseError'
  }
}

export interface BrowseDeps {
  home?: string
  readdir?: (dir: string) => Array<{ name: string; isDirectory(): boolean }>
  isDirectory?: (dir: string) => boolean
  roots?: () => string[]
  exists?: (target: string) => boolean
}

/** Windows 逐个探测 A:–Z: 盘，不存在的盘不列出；POSIX 根只有 /。 */
export function listRoots(
  deps: { platform?: NodeJS.Platform; exists?: (target: string) => boolean } = {},
): string[] {
  const platform = deps.platform ?? process.platform
  if (platform !== 'win32') return [path.posix.sep]
  const exists = deps.exists ?? ((target: string) => existsSync(target))
  const roots: string[] = []
  for (let code = 'A'.charCodeAt(0); code <= 'Z'.charCodeAt(0); code += 1) {
    const root = `${String.fromCharCode(code)}:${path.win32.sep}`
    if (exists(root)) roots.push(root)
  }
  return roots
}

/** 只展开 ~ 与 ~/x；~user 不是本机用户目录语义，不认。 */
export function expandHome(raw: string, home: string): string {
  if (raw === '~') return home
  if (raw.startsWith('~/') || raw.startsWith('~\\')) return path.join(home, raw.slice(2))
  return raw
}

export function listDirectories(target: string | undefined, deps: BrowseDeps = {}): DirListing {
  const home = deps.home ?? homedir()
  const isDir = deps.isDirectory ?? ((dir: string) => statSync(dir).isDirectory())
  const readdir =
    deps.readdir ??
    ((dir: string) =>
      readdirSync(dir, { withFileTypes: true }).map((entry) => ({
        name: entry.name,
        isDirectory: () => entry.isDirectory(),
      })))

  const raw = (target ?? '').trim()
  const resolved = path.resolve(raw === '' ? home : expandHome(raw, home))

  const isResolvedDir = (): boolean => {
    try {
      return isDir(resolved)
    } catch (error) {
      const code = (error as NodeJS.ErrnoException).code
      if (code === 'ENOENT') throw new BrowseError(`目录不存在：${resolved}`)
      if (code === 'EACCES' || code === 'EPERM') throw new BrowseError(`没有权限读取：${resolved}`)
      throw new BrowseError(`无法读取目录：${resolved}`)
    }
  }
  if (!isResolvedDir()) throw new BrowseError(`不是目录：${resolved}`)

  let names: Array<{ name: string; isDirectory(): boolean }>
  try {
    names = readdir(resolved)
  } catch (error) {
    const code = (error as NodeJS.ErrnoException).code
    if (code === 'EACCES' || code === 'EPERM') throw new BrowseError(`没有权限读取：${resolved}`)
    throw new BrowseError(`无法读取目录：${resolved}`)
  }

  const entries: DirEntryRow[] = []
  for (const entry of names) {
    if (entry.name.startsWith('.')) continue
    const directory = ((): boolean => {
      try {
        return entry.isDirectory()
      } catch {
        // 坏软链或权限不足只跳过该项，不影响其它目录项。
        return false
      }
    })()
    if (!directory) continue
    entries.push({ name: entry.name, path: path.join(resolved, entry.name) })
  }
  // 大小写不敏感稳定排序；e2e 按位置点击目录，顺序必须稳定。
  entries.sort((a, b) => a.name.toLowerCase().localeCompare(b.name.toLowerCase(), 'zh-CN'))

  const parent = path.dirname(resolved)
  return {
    path: resolved,
    parent: parent === resolved ? null : parent,
    roots: (deps.roots ?? (() => listRoots(deps)))(),
    entries,
  }
}
