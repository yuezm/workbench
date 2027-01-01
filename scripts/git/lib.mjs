#!/usr/bin/env node
/** 项目分支与保护规则随项目走，所以共用 git 工具留在仓库内供 wt.mjs 调用。 */
import { spawnSync } from 'node:child_process'

export function git(args, { cwd = process.cwd(), allowFail = false } = {}) {
  const result = spawnSync('git', args, { cwd, encoding: 'utf8', windowsHide: true })
  if (result.error) throw new Error(`无法执行 git：${result.error.message}`)
  const stdout = (result.stdout ?? '').replace(/\s+$/, '')
  const stderr = (result.stderr ?? '').replace(/\s+$/, '')
  if (result.status !== 0 && !allowFail) {
    throw new Error(
      `git ${args.join(' ')} 失败（退出码 ${result.status}）${stderr === '' ? '' : `\n${stderr}`}`,
    )
  }
  return { code: result.status ?? 0, out: stdout, err: stderr }
}
