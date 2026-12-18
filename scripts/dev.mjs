/** 服务端不能挂 `node --watch`：依赖上报会污染带 IPC 的子进程并杀死 DSH runner；改由本脚本轮询产物重启。 */
import { spawn, spawnSync } from 'node:child_process'
import { existsSync, readdirSync, statSync } from 'node:fs'
import { createRequire } from 'node:module'
import { dirname, join } from 'node:path'
import { portInUse } from './dev-port.mjs'

const require = createRequire(import.meta.url)
// vite 8 起 exports 只暴露包根，`vite/bin/vite.js` 不再可 resolve：从包根拼 bin 路径
const viteBin = join(dirname(require.resolve('vite/package.json')), 'bin/vite.js')

const PORT = process.env.WORKBENCH_PORT ?? '3000'
const DATA_DIR = process.env.WORKBENCH_DATA_DIR ?? '.scratch/dev-data'
const API = process.env.WORKBENCH_DEV_API ?? `http://127.0.0.1:${PORT}`

const SERVER_OUT_DIR = 'out/server'
const SERVER_ENTRY = join(SERVER_OUT_DIR, 'index.js')
/** 服务端启动参数：`node:sqlite` 仍是实验特性，`--disable-warning` 免得每条日志都顶一行告警 */
const SERVER_ARGS = ['--disable-warning=ExperimentalWarning', SERVER_ENTRY]
/** 产物是分批写入的：最后一次写入后再等这么久才重启 */
const SETTLE_MS = 400
const POLL_MS = 500
const IS_WIN = process.platform === 'win32'
/** 启动失败的重试上限与退避起点：端口占用、库被锁这类瞬时冲突不该把整个 dev 带走 */
const MAX_START_FAILURES = 5
const RETRY_BASE_MS = 1000
/** 跑过这么久就算启动成功，失败计数清零 */
const STABLE_MS = 5000

const children = []
let stopping = false
let poller = null
let serverChild = null
let restarting = false
let restartQueued = false
let startFailures = 0

function run(name, args, env = {}, onExit) {
  const child = spawn(process.execPath, args, {
    stdio: 'inherit',
    env: { ...process.env, ...env },
  })
  child.on('exit', (code) => {
    if (onExit !== undefined) {
      onExit(child, code)
      return
    }
    // 主动重启时走 restartServer 的路径，不能把整个 dev 脚本一起带走
    if (stopping || child.intentional === true) return
    console.error(`[dev] ${name} 退出（code=${String(code)}）`)
    shutdown(code ?? 1)
  })
  children.push(child)
  return child
}

/** 连子孙一起杀：Windows 上 kill() 只打直接子进程，DSH 与它的 runner 会残留 */
function killTree(child) {
  if (child.exitCode !== null || child.pid === undefined) return
  if (IS_WIN) {
    spawnSync('taskkill', ['/PID', String(child.pid), '/T', '/F'], { stdio: 'ignore' })
    return
  }
  child.kill('SIGTERM')
}

function shutdown(code) {
  if (stopping) return
  stopping = true
  if (poller !== null) clearInterval(poller)
  for (const child of children) killTree(child)
  process.exitCode = code
}

process.on('SIGINT', () => shutdown(0))
process.on('SIGTERM', () => shutdown(0))

/** 瞬时启动冲突退避重试，避免一次端口竞争拖垮整个开发环境。 */
function onServerExit(child, code) {
  clearTimeout(child.stableTimer)
  if (stopping || child.intentional === true) return
  startFailures += 1
  if (startFailures > MAX_START_FAILURES) {
    console.error(
      `[dev] server 连续 ${MAX_START_FAILURES} 次启动失败（最后一次 code=${String(code)}），放弃`,
    )
    shutdown(code ?? 1)
    return
  }
  const delay = RETRY_BASE_MS * 2 ** (startFailures - 1)
  console.error(
    `[dev] server 退出（code=${String(code)}），${delay}ms 后重试（${startFailures}/${MAX_START_FAILURES}）`,
  )
  setTimeout(() => {
    if (stopping) return
    restartServer().catch((error) => {
      console.error('[dev] 服务端重启失败', error)
      shutdown(1)
    })
  }, delay)
}

function startServer() {
  console.log(`[dev] 服务端 http://127.0.0.1:${PORT}（数据目录 ${DATA_DIR}）`)
  const child = run(
    'server',
    SERVER_ARGS,
    { WORKBENCH_PORT: PORT, WORKBENCH_DATA_DIR: DATA_DIR },
    onServerExit,
  )
  child.stableTimer = setTimeout(() => {
    startFailures = 0
  }, STABLE_MS)
  serverChild = child
}

async function stopServer() {
  const child = serverChild
  serverChild = null
  if (child === null) return
  child.intentional = true
  if (child.exitCode !== null) return
  await new Promise((resolve) => {
    const timer = setTimeout(resolve, 3000)
    child.once('exit', () => {
      clearTimeout(timer)
      resolve()
    })
    killTree(child)
  })
}

async function restartServer() {
  if (stopping) return
  if (restarting) {
    restartQueued = true
    return
  }
  restarting = true
  await stopServer()
  if (!stopping) startServer()
  restarting = false
  if (restartQueued) {
    restartQueued = false
    await restartServer()
  }
}

/** 产物目录里最新的 .js mtime：一次构建写多个文件也只算一版 */
function latestStamp(dir) {
  let latest = 0
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = join(dir, entry.name)
    if (entry.isDirectory()) latest = Math.max(latest, latestStamp(full))
    else if (entry.name.endsWith('.js')) latest = Math.max(latest, statSync(full).mtimeMs)
  }
  return latest
}

// 拒绝重复 dev 实例：共写数据目录与产物会让先起的 server 活着却不监听。
if (await portInUse(Number(PORT))) {
  console.error(
    `[dev] 端口 ${PORT} 已被占用：很可能还有另一个 dev 实例（旧会话没关）。\n` +
      `      两份实例会共写数据目录 ${DATA_DIR} 与构建产物 ${SERVER_OUT_DIR}，先起的那份 server 会卡在启动上。\n` +
      `      先结束旧实例（或换 WORKBENCH_PORT / WORKBENCH_DATA_DIR）再启动。`,
  )
  process.exit(1)
}

run('server:build', [viteBin, 'build', '--config', 'vite.server.config.mts', '--watch'])
run('web', [viteBin, '--config', 'vite.web.config.mts'], { WORKBENCH_DEV_API: API })

// 产物要等第一次构建完成：入口出现且 mtime 稳定后再拉起，避免首个请求打到半成品
let lastStamp = 0
let settleAt = 0
poller = setInterval(() => {
  if (stopping || !existsSync(SERVER_ENTRY)) return
  let stamp
  try {
    stamp = latestStamp(SERVER_OUT_DIR)
  } catch {
    return // vite 重写目录的瞬间读不到：下一轮再看
  }
  if (stamp !== lastStamp) {
    lastStamp = stamp
    settleAt = Date.now() + SETTLE_MS
    return
  }
  if (settleAt !== 0 && Date.now() >= settleAt) {
    settleAt = 0
    restartServer().catch((error) => {
      console.error('[dev] 服务端重启失败', error)
      shutdown(1)
    })
  }
}, POLL_MS)
