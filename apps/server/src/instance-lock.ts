/** 同数据目录只允许一个服务进程：锁放系统临时目录、按数据目录真路径命名，复制数据目录不会带走它。 */
import { createHash, randomUUID } from 'node:crypto'
import {
  closeSync,
  mkdirSync,
  openSync,
  readFileSync,
  realpathSync,
  rmSync,
  statSync,
  writeSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'

const LOCK_DIR = path.join(tmpdir(), 'workbench-locks')
/** 空锁文件可能是另一个实例刚创建还没写完：这段时间内按占用处理。 */
const EMPTY_LOCK_GRACE_MS = 2_000
const ACQUIRE_ATTEMPTS = 3

export interface InstanceLock {
  readonly path: string
  release(): void
}

interface LockHolder {
  pid: number
  token: string
}

function canonicalDataDir(dataDir: string): string {
  const absolute = path.resolve(dataDir)
  try {
    return realpathSync.native(absolute)
  } catch {
    return absolute
  }
}

export function instanceLockPath(dataDir: string): string {
  const digest = createHash('sha256').update(canonicalDataDir(dataDir)).digest('hex').slice(0, 24)
  return path.join(LOCK_DIR, `${digest}.lock`)
}

function isAlive(pid: number): boolean {
  if (!Number.isInteger(pid) || pid <= 0) return false
  try {
    process.kill(pid, 0)
    return true
  } catch (error) {
    return (error as NodeJS.ErrnoException).code === 'EPERM'
  }
}

function readHolder(lockPath: string): LockHolder | null {
  try {
    const parsed = JSON.parse(readFileSync(lockPath, 'utf8')) as Partial<LockHolder>
    return typeof parsed.pid === 'number' && typeof parsed.token === 'string'
      ? { pid: parsed.pid, token: parsed.token }
      : null
  } catch {
    return null
  }
}

function lockIsFresh(lockPath: string): boolean {
  try {
    return Date.now() - statSync(lockPath).mtimeMs < EMPTY_LOCK_GRACE_MS
  } catch {
    /* v8 ignore start -- 锁文件在读取与 stat 之间被删：按不新鲜处理，交给删除重试 */
    return false
    /* v8 ignore stop */
  }
}

/** 获取失败抛错（错误信息带持有者 pid）；进程退出时自动释放，崩溃残留由下一次启动按 pid 接管。 */
export function acquireInstanceLock(dataDir: string): InstanceLock {
  mkdirSync(LOCK_DIR, { recursive: true })
  const lockPath = instanceLockPath(dataDir)
  const token = randomUUID()
  const payload = JSON.stringify({ pid: process.pid, token })
  for (let attempt = 0; attempt < ACQUIRE_ATTEMPTS; attempt += 1) {
    try {
      const fd = openSync(lockPath, 'wx')
      try {
        writeSync(fd, payload)
      } finally {
        closeSync(fd)
      }
      let released = false
      const release = (): void => {
        if (released) return
        released = true
        process.off('exit', release)
        if (readHolder(lockPath)?.token !== token) return
        try {
          rmSync(lockPath, { force: true })
        } catch {
          // 锁文件已被清理：无需再删。
        }
      }
      process.on('exit', release)
      return { path: lockPath, release }
    } catch (error) {
      /* v8 ignore start -- 非 EEXIST 是磁盘/权限异常，原样抛出，不是锁竞争路径 */
      if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error
      /* v8 ignore stop */
      const holder = readHolder(lockPath)
      if (holder !== null && isAlive(holder.pid)) {
        throw new Error(
          `数据目录已被另一个 Workbench 实例占用（pid ${holder.pid}）：${dataDir}。先停止那个实例再启动。`,
          { cause: error },
        )
      }
      if (holder === null && lockIsFresh(lockPath)) {
        throw new Error(`数据目录锁正在被占用：${dataDir}。稍后重试。`, { cause: error })
      }
      try {
        rmSync(lockPath, { force: true })
      } catch {
        // 并发清理失败交给下一轮 wx 判定。
      }
    }
  }
  throw new Error(`获取数据目录锁失败（${lockPath}）：多个实例同时启动，稍后重试。`)
}
