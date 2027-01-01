/** /api 除 health/session 外都鉴权；响应统一信封、请求体上限 1MiB、错误不露栈；带 Origin 的写请求须同源。 */
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http'
import { readFile, stat } from 'node:fs/promises'
import type { AddressInfo } from 'node:net'
import {
  API_PATHS,
  MAX_BODY_BYTES,
  type DirListing,
  type LarkRequest,
  type NotifyRequest,
  type ServerInfo,
  type SessionRequest,
} from '@workbench/protocol/http'
import type { IpcResponse } from '@workbench/protocol/ipc'
import type { CommandRouter } from '@workbench/host/commands'
import type { CodeHostService } from '@workbench/host-code-host'
import { CONNECTOR_PATHS } from '@workbench/protocol/connector'
import { asLarkAction, runLarkAction, type LarkAdmin } from '@workbench/host/lark-admin'
import { StoreError } from '@workbench/host-store/index'
import { bearerToken, type Authenticator } from './auth'
import type { EventStream } from './event-stream'
import { cacheControlOf, contentTypeOf, resolveStaticFile } from '@workbench/host-frontend-static'

export class HttpError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message: string,
  ) {
    super(message)
    this.name = 'HttpError'
  }
}

export interface ApiDeps {
  auth: Authenticator
  router: CommandRouter
  lark?: LarkAdmin
  /** 宿主内置代码托管连接器；未装配时连接器路由回 501。 */
  connector?: CodeHostService
  /** 参数已归一化（body 必有）：空串由 POST /api/notify 入口补齐，宿主侧不再兜底。 */
  notify(payload: { title: string; body: string }): void
  events: EventStream
  listDirs(target?: string): DirListing
  info(): ServerInfo
  webDir: string | null
}

const sendJson = (res: ServerResponse, status: number, body: unknown): void => {
  const text = JSON.stringify(body)
  res.writeHead(status, {
    'content-type': 'application/json; charset=utf-8',
    'content-length': Buffer.byteLength(text),
    'cache-control': 'no-store',
    'x-content-type-options': 'nosniff',
  })
  res.end(text)
}

const sendValue = <T>(res: ServerResponse, value: T, status = 200): void => {
  const body: IpcResponse<T> = { ok: true, value }
  sendJson(res, status, body)
}

/** StoreError 的 code 原样透出（前端按 code 分支），其余错误统一归 internal。 */
const sendError = (res: ServerResponse, error: unknown): void => {
  if (error instanceof HttpError) {
    sendJson(res, error.status, { ok: false, error: { code: error.code, message: error.message } })
    return
  }
  const code = error instanceof StoreError ? error.code : 'internal'
  const message = error instanceof Error ? error.message : String(error)
  sendJson(res, 500, { ok: false, error: { code, message } })
}

/** 空体返回 null；超限立即回 413 并停止读取，不能先收完大包再判断，以免占满内存。 */
export async function readJsonBody(
  req: IncomingMessage,
  limit: number = MAX_BODY_BYTES,
): Promise<unknown> {
  const chunks: Buffer[] = []
  let size = 0
  for await (const chunk of req) {
    const buffer = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk as Uint8Array)
    size += buffer.length
    if (size > limit) throw new HttpError(413, 'payload_too_large', `请求体超过 ${limit} 字节`)
    chunks.push(buffer)
  }
  if (size === 0) return null
  try {
    return JSON.parse(Buffer.concat(chunks).toString('utf8'))
  } catch {
    throw new HttpError(400, 'invalid_json', '请求体不是合法 JSON')
  }
}

/** 没有 Origin（curl/自检）算同源；有则必须与 Host 一致。 */
export function isSameOrigin(req: IncomingMessage): boolean {
  const origin = req.headers.origin
  if (origin === undefined) return true
  const host = req.headers.host
  if (host === undefined) return false
  try {
    return new URL(origin).host === host
  } catch {
    return false
  }
}

/** 连接器路由集合：全部只认宿主签发的短期连接器令牌，主 API 口令与浏览器会话都不能调。 */
const CONNECTOR_PATH_SET: ReadonlySet<string> = new Set(Object.values(CONNECTOR_PATHS))

export function isConnectorPath(pathname: string): boolean {
  return CONNECTOR_PATH_SET.has(pathname)
}

/** 纯 API 模式根路径回 200 纯文本说明，不用 404/500：服务端是产品本体，Web 仅是可选展示层。 */
function sendApiOnlyNotice(res: ServerResponse, info: ServerInfo): void {
  const lines = [
    'workbench 正在以纯 API 模式运行（没有找到 Web 产物）。',
    '',
    `服务信息：${info.name} ${info.version}`,
    `数据目录：${info.dataDir}`,
    '',
    '要界面就构建一次：pnpm build:web（产物默认落到 out/web）',
    '或者用 WORKBENCH_WEB_DIR 指向已有产物目录；WORKBENCH_UI=off 可显式关闭界面。',
  ]
  const body = `${lines.join('\n')}\n`
  res.writeHead(200, {
    'content-type': 'text/plain; charset=utf-8',
    'content-length': Buffer.byteLength(body),
    'cache-control': 'no-cache',
  })
  res.end(body)
}

async function tryServeStatic(
  deps: ApiDeps,
  pathname: string,
  res: ServerResponse,
): Promise<boolean> {
  if (deps.webDir === null) return false
  const file = resolveStaticFile(deps.webDir, pathname)
  if (file === null) {
    sendJson(res, 404, { ok: false, error: { code: 'not_found', message: '路径非法' } })
    return true
  }
  let info: Awaited<ReturnType<typeof stat>>
  try {
    info = await stat(file)
  } catch {
    return false
  }
  if (!info.isFile()) return false
  const body = await readFile(file)
  res.writeHead(200, {
    'content-type': contentTypeOf(file),
    'content-length': body.byteLength,
    'cache-control': cacheControlOf(file),
    'x-content-type-options': 'nosniff',
  })
  res.end(body)
  return true
}

export async function handleRequest(
  deps: ApiDeps,
  req: IncomingMessage,
  res: ServerResponse,
): Promise<void> {
  const url = new URL(req.url ?? '/', `http://${req.headers.host ?? 'localhost'}`)
  const pathname = url.pathname
  const method = (req.method ?? 'GET').toUpperCase()

  if (!pathname.startsWith('/api/')) {
    if (method !== 'GET' && method !== 'HEAD') {
      throw new HttpError(405, 'method_not_allowed', '只支持 GET')
    }
    if (deps.webDir === null && pathname === '/') {
      sendApiOnlyNotice(res, deps.info())
      return
    }
    const served = deps.webDir === null ? false : await tryServeStatic(deps, pathname, res)
    if (!served) {
      throw new HttpError(
        404,
        'not_found',
        deps.webDir === null
          ? `没有这个页面：${pathname}（当前是纯 API 模式，未托管 Web 产物）`
          : `没有这个页面：${pathname}（Web 产物目录：${deps.webDir}）`,
      )
    }
    return
  }

  // 连接器路由独立鉴权（只认宿主签发的短期连接器令牌），主 API 口令与浏览器会话都不能调。
  if (isConnectorPath(pathname)) {
    if (method !== 'POST') throw new HttpError(405, 'method_not_allowed', '连接器路由只支持 POST')
    if (!isSameOrigin(req)) throw new HttpError(403, 'forbidden_origin', '拒绝跨站请求')
    if (deps.connector === undefined)
      throw new HttpError(501, 'unsupported', '代码托管连接器未装配')
    const token = bearerToken(req.headers.authorization)
    // 未授权检查先于请求体校验：令牌不通过时连请求体都不读，直接回连接器的 401 信封。
    const denied = deps.connector.authorize(token)
    if (denied !== null) {
      sendJson(res, denied.status, denied.body)
      return
    }
    const result = await deps.connector.handle({
      pathname,
      token,
      body: await readJsonBody(req),
    })
    sendJson(res, result.status, result.body)
    return
  }

  // 存活探测与会话登录不鉴权：探针没有 cookie，登录发生在会话建立之前。
  if (pathname === API_PATHS.health && method === 'GET') {
    sendValue(res, { status: 'ok', clients: deps.events.size })
    return
  }
  if (pathname === API_PATHS.session && method === 'POST') {
    if (!isSameOrigin(req)) throw new HttpError(403, 'forbidden_origin', '拒绝跨站请求')
    const body = (await readJsonBody(req)) as SessionRequest | null
    if (!deps.auth.verify(body?.token)) {
      throw new HttpError(401, 'unauthorized', 'token 不正确')
    }
    const cookie = deps.auth.sessionCookie()
    if (cookie !== null) res.setHeader('set-cookie', cookie)
    sendValue(res, { established: true })
    return
  }

  if (!deps.auth.check(req.headers)) {
    throw new HttpError(401, 'unauthorized', '需要登录：先 POST /api/session')
  }

  if (method === 'POST' && !isSameOrigin(req)) {
    throw new HttpError(403, 'forbidden_origin', '拒绝跨站请求')
  }

  switch (`${method} ${pathname}`) {
    case `GET ${API_PATHS.events}`: {
      res.writeHead(200, {
        'content-type': 'text/event-stream; charset=utf-8',
        'cache-control': 'no-store',
        connection: 'keep-alive',
        // 关闭反向代理响应缓冲，否则 SSE 要等连接结束才到浏览器。
        'x-accel-buffering': 'no',
      })
      deps.events.attach(res)
      return
    }
    case `GET ${API_PATHS.info}`: {
      sendValue(res, deps.info())
      return
    }
    case `POST ${API_PATHS.dispatch}`: {
      const body = (await readJsonBody(req)) as { command?: unknown } | null
      if (body === null || body.command === undefined) {
        throw new HttpError(400, 'invalid_body', '缺少 command')
      }
      sendValue(res, await deps.router.dispatch(body.command))
      return
    }
    case `POST ${API_PATHS.query}`: {
      const body = (await readJsonBody(req)) as { view?: unknown; params?: unknown } | null
      if (body === null || typeof body.view !== 'string') {
        throw new HttpError(400, 'invalid_body', '缺少 view')
      }
      sendValue(res, await deps.router.query(body.view, body.params))
      return
    }
    case `POST ${API_PATHS.lark}`: {
      const admin = deps.lark
      if (admin === undefined) throw new HttpError(501, 'unsupported', '飞书连接管理未装配')
      const body = (await readJsonBody(req)) as LarkRequest | null
      const action = asLarkAction(body?.action)
      if (action === null) throw new HttpError(400, 'invalid_body', '飞书连接动作非法')
      sendValue(res, await runLarkAction(admin, action))
      return
    }
    case `POST ${API_PATHS.notify}`: {
      const body = (await readJsonBody(req)) as NotifyRequest | null
      const title = typeof body?.title === 'string' ? body.title.trim() : ''
      if (title === '') throw new HttpError(400, 'invalid_body', '缺少 title')
      deps.notify({ title, body: typeof body?.body === 'string' ? body.body : '' })
      sendValue(res, { sent: true })
      return
    }
    case `GET ${API_PATHS.dirs}`: {
      const target = url.searchParams.get('path') ?? undefined
      sendValue(res, deps.listDirs(target))
      return
    }
    default:
      throw new HttpError(404, 'not_found', `没有这个接口：${method} ${pathname}`)
  }
}

export interface RequestHandlerDeps extends ApiDeps {
  log?(line: string): void
}

export function createRequestHandler(
  deps: RequestHandlerDeps,
): (req: IncomingMessage, res: ServerResponse) => void {
  const log = deps.log ?? ((line: string) => console.error(line))
  return (req, res) => {
    void handleRequest(deps, req, res).catch((error: unknown) => {
      if (res.headersSent) {
        res.end()
        return
      }
      if (!(error instanceof HttpError)) {
        const message = error instanceof Error ? error.message : String(error)
        log(`[http] ${req.method ?? 'GET'} ${req.url ?? '/'} 失败：${message}`)
      }
      sendError(res, error)
    })
  }
}

export interface WebServer {
  readonly port: number
  readonly server: Server
  close(): Promise<void>
}

/** server.close 只停收新连接，SSE 永不结束会吊住退出；宽限到点强制断连，保证 close 一定结束。 */
export const CLOSE_GRACE_MS = 3_000

/** 响应结束到连接空闲回收有延迟，需周期补扫，避免漏掉刚结束的 SSE。 */
const IDLE_SWEEP_MS = 50

export function closeServer(server: Server, graceMs: number = CLOSE_GRACE_MS): Promise<void> {
  if (!server.listening) return Promise.resolve()
  return new Promise<void>((resolve) => {
    let done = false
    let grace: NodeJS.Timeout | null = null
    const sweep = setInterval(
      () => server.closeIdleConnections(),
      Math.max(1, Math.min(IDLE_SWEEP_MS, graceMs)),
    )
    sweep.unref()
    const finish = (): void => {
      if (done) return
      done = true
      clearInterval(sweep)
      if (grace !== null) clearTimeout(grace)
      resolve()
    }
    grace = setTimeout(() => {
      server.closeAllConnections()
      finish()
    }, graceMs)
    grace.unref()
    server.close(finish)
    server.closeIdleConnections()
  })
}

/** port=0 由系统分配，实际端口从 WebServer.port 回读。 */
export async function startWebServer(
  deps: RequestHandlerDeps,
  options: { host: string; port: number; closeGraceMs?: number },
): Promise<WebServer> {
  const server = createServer(createRequestHandler(deps))
  await new Promise<void>((resolve, reject) => {
    const onError = (error: Error): void => {
      server.off('listening', onListening)
      reject(error)
    }
    const onListening = (): void => {
      server.off('error', onError)
      resolve()
    }
    server.once('error', onError)
    server.once('listening', onListening)
    server.listen(options.port, options.host)
  })
  const address = server.address() as AddressInfo
  return {
    server,
    port: address.port,
    close: () => closeServer(server, options.closeGraceMs),
  }
}
