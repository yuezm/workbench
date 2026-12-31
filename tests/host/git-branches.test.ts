// @vitest-environment node
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { gitTargetEnv, listLocalBranches } from '@workbench/host/git-branches'
import type { CommandRunner } from '@workbench/host/system-deps'

const dirs: string[] = []

afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true })
})

const result = (code: number | null, stdout = '') => ({
  code,
  stdout,
  stderr: '',
  timedOut: false,
})

describe('listLocalBranches', () => {
  it('gitTargetEnv：剔除会把 git 重定向到父进程仓库的变量（键名大小写不敏感），保留其余变量', () => {
    expect(
      gitTargetEnv({
        PATH: 'C:/bin',
        HOME: 'C:/Users/u',
        GIT_DIR: 'C:/repo/.git',
        git_work_tree: 'C:/repo',
        GIT_INDEX_FILE: 'index',
        GIT_COMMON_DIR: 'common',
        GIT_PREFIX: 'sub/',
        GIT_OBJECT_DIRECTORY: 'objects',
        GIT_ALTERNATE_OBJECT_DIRECTORIES: 'alt',
      }),
    ).toEqual({ PATH: 'C:/bin', HOME: 'C:/Users/u' })
  })

  it('空路径或纯空白直接返回空数组，不调用 git', async () => {
    const run = vi.fn<CommandRunner>()
    expect(await listLocalBranches(undefined, run)).toEqual([])
    expect(await listLocalBranches('', run)).toEqual([])
    expect(await listLocalBranches('   ', run)).toEqual([])
    expect(run).not.toHaveBeenCalled()
  })

  it('按 trim 后的路径调 git branch --list，分行去空白、去重并排序（兼容 CRLF）', async () => {
    const run = vi.fn<CommandRunner>(async () =>
      result(0, 'release/v3.4.6\r\nmain\r\nfeature/x\nmain\n  develop  \n\n'),
    )
    expect(await listLocalBranches('  D:/Codes/repo  ', run)).toEqual([
      'develop',
      'feature/x',
      'main',
      'release/v3.4.6',
    ])
    expect(run).toHaveBeenCalledWith(
      'git',
      ['-C', 'D:/Codes/repo', 'branch', '--list', '--format=%(refname:short)'],
      3000,
    )
  })

  it('git 退出非零 / 抛错都返回空数组（非 git 目录或 git 不可用不报错）', async () => {
    const nonZero = vi.fn<CommandRunner>(async () => result(128, 'fatal\n'))
    expect(await listLocalBranches('D:/not-repo', nonZero)).toEqual([])

    const rejected = vi.fn<CommandRunner>(async () => {
      throw new Error('spawn git ENOENT')
    })
    expect(await listLocalBranches('D:/not-repo', rejected)).toEqual([])
  })

  it('默认 runner 真跑本机 git：本仓库能列出 main，非 git 目录返回空数组', async () => {
    const repoBranches = await listLocalBranches(process.cwd())
    expect(repoBranches).toContain('main')
    expect(repoBranches).toEqual([...new Set(repoBranches)].sort())

    const dir = mkdtempSync(path.join(tmpdir(), 'wb-not-git-'))
    dirs.push(dir)
    expect(await listLocalBranches(dir)).toEqual([])
  })
})
