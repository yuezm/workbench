/** 安全约束：URL 先解码再校验，解析后的路径必须留在产物目录内。 */
import { existsSync } from 'node:fs'
import path from 'node:path'

export type WebUiMode = 'auto' | 'on' | 'off'

export interface WebUiResolution {
  dir: string | null
  reason: string
}

/** 任何情况下都不抛错、不阻断启动：没有 Web 端也能运行。 */
export function resolveWebUi(options: { webDir: string; ui: WebUiMode }): WebUiResolution {
  if (options.ui === 'off') return { dir: null, reason: 'WORKBENCH_UI=off' }
  const index = path.join(options.webDir, 'index.html')
  if (existsSync(index)) return { dir: options.webDir, reason: options.webDir }
  return {
    dir: null,
    reason: `没有找到 Web 产物（${index}）；先跑 pnpm build:web`,
  }
}

const CONTENT_TYPES: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.ico': 'image/x-icon',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
  '.ttf': 'font/ttf',
  '.map': 'application/json; charset=utf-8',
  '.txt': 'text/plain; charset=utf-8',
}

/** 未知扩展名统一当二进制流（不猜内容，避免把用户文件当 HTML 执行） */
export const FALLBACK_CONTENT_TYPE = 'application/octet-stream'

export function contentTypeOf(file: string): string {
  return CONTENT_TYPES[path.extname(file).toLowerCase()] ?? FALLBACK_CONTENT_TYPE
}

/** 无扩展名时回落到 index.html，保证 SPA 深链刷新。 */
export function resolveStaticFile(root: string, pathname: string): string | null {
  const base = path.resolve(root)
  let decoded: string
  try {
    decoded = decodeURIComponent(pathname)
  } catch {
    // 畸形编码不可能命中文件；无扩展名的页面深链交给 SPA，由客户端归一化地址。
    return path.extname(pathname) === '' ? path.join(base, 'index.html') : null
  }
  if (decoded.includes('\u0000')) return null
  const relative = decoded.replace(/^\/+/u, '')
  const candidate = path.resolve(base, relative === '' ? 'index.html' : relative)
  if (candidate !== base && !candidate.startsWith(base + path.sep)) return null
  if (path.extname(candidate) === '') return path.join(base, 'index.html')
  return candidate
}

/** 缓存策略：带指纹的 `assets/` 长缓存；HTML 每次回源（重新部署要立刻生效）。 */
export function cacheControlOf(file: string): string {
  return path.extname(file) === '.html' ? 'no-cache' : 'public, max-age=31536000, immutable'
}
