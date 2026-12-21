// @vitest-environment node
import { mkdirSync, mkdtempSync, readFileSync, rmSync, utimesSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { acquireInstanceLock, instanceLockPath } from '@workbench/server/instance-lock'

const dirs: string[] = []
const tempDir = (): string => {
  const dir = mkdtempSync(path.join(tmpdir(), 'wb-lock-'))
  dirs.push(dir)
  return dir
}

afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true })
})

describe('acquireInstanceLock', () => {
  it('同一数据目录的第二个实例被拒绝，报错带持有者 pid', () => {
    const dataDir = tempDir()
    const first = acquireInstanceLock(dataDir)
    try {
      expect(() => acquireInstanceLock(dataDir)).toThrow(String(process.pid))
    } finally {
      first.release()
    }
  })

  it('释放后同一目录可再次获取', () => {
    const dataDir = tempDir()
    const first = acquireInstanceLock(dataDir)
    first.release()
    const again = acquireInstanceLock(dataDir)
    expect(again.path).toBe(first.path)
    expect(JSON.parse(readFileSync(again.path, 'utf8')).pid).toBe(process.pid)
    again.release()
  })

  it('持有者已退出（残留锁）：新实例接管', () => {
    const dataDir = tempDir()
    const lockPath = instanceLockPath(dataDir)
    mkdirSync(path.dirname(lockPath), { recursive: true })
    writeFileSync(lockPath, JSON.stringify({ pid: 0x7ffffffe, token: 'dead' }))

    const lock = acquireInstanceLock(dataDir)
    expect(JSON.parse(readFileSync(lockPath, 'utf8')).pid).toBe(process.pid)
    lock.release()
  })

  it('不同数据目录互不影响；锁文件按数据目录真路径定位', () => {
    const a = tempDir()
    const b = tempDir()
    const lockA = acquireInstanceLock(a)
    const lockB = acquireInstanceLock(b)
    expect(lockA.path).not.toBe(lockB.path)
    expect(instanceLockPath(a + path.sep)).toBe(instanceLockPath(path.relative(process.cwd(), a)))
    lockA.release()
    lockB.release()
  })

  it('数据目录尚不存在时按绝对路径定位锁', () => {
    const missing = path.join(tempDir(), 'not-created-yet')
    expect(instanceLockPath(missing)).toBe(instanceLockPath(path.resolve(missing)))
  })

  it('锁文件里的 pid 无效（负数）：视为残留锁并接管', () => {
    const dataDir = tempDir()
    const lockPath = instanceLockPath(dataDir)
    mkdirSync(path.dirname(lockPath), { recursive: true })
    writeFileSync(lockPath, JSON.stringify({ pid: -1, token: 'bad' }))

    const lock = acquireInstanceLock(dataDir)
    expect(JSON.parse(readFileSync(lockPath, 'utf8')).pid).toBe(process.pid)
    lock.release()
  })

  it('锁文件刚出现但内容还读不出来：按占用处理，不抢锁', () => {
    const dataDir = tempDir()
    const lockPath = instanceLockPath(dataDir)
    mkdirSync(path.dirname(lockPath), { recursive: true })
    writeFileSync(lockPath, 'not-json-yet')

    expect(() => acquireInstanceLock(dataDir)).toThrow(/正在被占用/)
  })

  it('锁文件是合法 JSON 但字段不全：同样按占用处理', () => {
    const dataDir = tempDir()
    const lockPath = instanceLockPath(dataDir)
    mkdirSync(path.dirname(lockPath), { recursive: true })
    writeFileSync(lockPath, JSON.stringify({ pid: 'not-a-number' }))

    expect(() => acquireInstanceLock(dataDir)).toThrow(/正在被占用/)
  })

  it('锁文件内容损坏且已过期：当残留锁清理后接管', () => {
    const dataDir = tempDir()
    const lockPath = instanceLockPath(dataDir)
    mkdirSync(path.dirname(lockPath), { recursive: true })
    writeFileSync(lockPath, 'not-json')
    const old = new Date(Date.now() - 60_000)
    utimesSync(lockPath, old, old)

    const lock = acquireInstanceLock(dataDir)
    expect(JSON.parse(readFileSync(lockPath, 'utf8')).pid).toBe(process.pid)
    lock.release()
  })

  it('release 幂等；锁文件已被别人替换时不删别人的锁', () => {
    const dataDir = tempDir()
    const lock = acquireInstanceLock(dataDir)
    lock.release()
    lock.release()

    const second = acquireInstanceLock(dataDir)
    writeFileSync(second.path, JSON.stringify({ pid: process.pid, token: 'someone-else' }))
    second.release()
    expect(JSON.parse(readFileSync(second.path, 'utf8')).token).toBe('someone-else')
    rmSync(second.path, { force: true })
  })
})
