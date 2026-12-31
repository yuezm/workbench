#!/usr/bin/env node
/** 开发隔离工作树：项目同级 <project>-wt-<topic>，Windows / Linux / macOS 共用同一份脚本。 */
import { spawnSync } from 'node:child_process'
import { existsSync } from 'node:fs'
import { basename, dirname, join, resolve } from 'node:path'
import { git } from './lib.mjs'

const TOPIC = /^[a-z0-9][a-z0-9-]{0,31}$/
const HELP = [
  '用法：',
  '  node scripts/git/wt.mjs new <topic> [--base <ref>] [--repo <path>] [--no-install]',
  '  node scripts/git/wt.mjs rm <topic> [--base <ref>] [--repo <path>] [--force]',
  '  node scripts/git/wt.mjs list [--repo <path>]',
  '',
  '  new   在项目同级建 <project>-wt-<topic>，分支 feat/<topic>；目录已存在按已准备处理（幂等）',
  '  rm    回收目录与 worktree 元数据，不删分支；有未提交改动不删，分支未合入基线不删',
  '  list  列出仓库的全部 worktree',
  '',
  '  --base        基线，默认 origin/HEAD，其次 origin/main、origin/master，再本地 main / master',
  '  --no-fetch    不先同步远端引用（离线或确认 origin/* 已新时用）',
  '  --repo        主仓路径，默认当前目录所在仓库的主 worktree',
  '  --no-install  建树后不装依赖（默认按 lockfile 跑 pnpm install --frozen-lockfile / npm ci）',
  '  --force       只跳过「已合并」检查，有未提交改动仍然不删',
].join('\n')

function fail(message) {
  console.error(`[wt] ${message}`)
  process.exit(1)
}

function parse(argv) {
  const opts = {
    action: null,
    topic: null,
    repo: null,
    base: null,
    install: true,
    fetch: true,
    force: false,
  }
  const positional = []
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i]
    if (arg === '--help' || arg === '-h') {
      console.log(HELP)
      process.exit(0)
    } else if (arg === '--no-install') {
      opts.install = false
    } else if (arg === '--no-fetch') {
      opts.fetch = false
    } else if (arg === '--force' || arg === '-f') {
      opts.force = true
    } else if (arg === '--repo' || arg === '--base') {
      const value = argv[(i += 1)]
      if (value === undefined || value.startsWith('-')) fail(`${arg} 缺少参数`)
      opts[arg.slice(2)] = value
    } else if (arg.startsWith('-')) {
      fail(`未知选项：${arg}`)
    } else {
      positional.push(arg)
    }
  }
  opts.action = positional[0] ?? null
  opts.topic = positional[1] ?? null
  if (positional.length > 2) fail(`多余的参数：${positional.slice(2).join(' ')}`)
  if (opts.action === null) {
    console.log(HELP)
    process.exit(1)
  }
  if (!['new', 'rm', 'list'].includes(opts.action)) fail(`未知子命令：${opts.action}\n\n${HELP}`)
  if (opts.action !== 'list') {
    if (opts.topic === null) fail(`${opts.action} 需要 <topic>`)
    if (!TOPIC.test(opts.topic))
      fail(`topic 只能是小写字母、数字和连字符，1–32 字符：${opts.topic}`)
  }
  return opts
}

/** 用 git 定位主 worktree，避免在任务树里调用时把新树建到错的地方。 */
function mainWorktree(start) {
  const top = git(['rev-parse', '--show-toplevel'], { cwd: start }).out
  const list = git(['worktree', 'list', '--porcelain'], { cwd: top }).out
  const line = list.split(/\r?\n/).find((item) => item.startsWith('worktree '))
  return resolve(line === undefined ? top : line.slice('worktree '.length))
}

function defaultBase(repo) {
  const remoteHead = git(['symbolic-ref', '--quiet', '--short', 'refs/remotes/origin/HEAD'], {
    cwd: repo,
    allowFail: true,
  })
  if (remoteHead.code === 0 && remoteHead.out !== '') return remoteHead.out
  const candidates = [
    ['origin/main', 'refs/remotes/origin/main'],
    ['origin/master', 'refs/remotes/origin/master'],
    ['main', 'refs/heads/main'],
    ['master', 'refs/heads/master'],
  ]
  for (const [name, ref] of candidates) {
    const exists = git(['rev-parse', '--verify', '--quiet', `${ref}^{commit}`], {
      cwd: repo,
      allowFail: true,
    })
    if (exists.code === 0) return name
  }
  fail('找不到默认基线分支，请用 --base 指定')
}

/** 同步远端引用，保证默认基线（origin/*）不是旧的；只动引用，不碰任何工作树。 */
function fetchOrigin(repo) {
  const remote = git(['remote', 'get-url', 'origin'], { cwd: repo, allowFail: true })
  if (remote.code !== 0) {
    console.log('[wt] 没有 origin 远端，跳过同步')
    return
  }
  console.log('[wt] git fetch origin --prune')
  const fetched = git(['fetch', 'origin', '--prune'], { cwd: repo, allowFail: true })
  if (fetched.code !== 0) {
    fail(
      `git fetch origin 失败，无法确认基线是否最新；修好网络/凭据后重试，或加 --no-fetch 用本地已有引用继续：\n${fetched.err}`,
    )
  }
}

/** 基线提交落到输出里，建完树一眼能看出新旧。 */
function describeBase(repo, base) {
  const info = git(['log', '-1', '--format=%h %cs %s', base], { cwd: repo, allowFail: true })
  return info.code === 0 && info.out !== '' ? `${base}（${info.out}）` : base
}

function install(dir) {
  let line
  if (existsSync(join(dir, 'pnpm-lock.yaml'))) line = 'pnpm install --frozen-lockfile'
  else if (existsSync(join(dir, 'package-lock.json'))) line = 'npm ci'
  else {
    console.log('[wt] 没有 lockfile，跳过装依赖')
    return
  }
  console.log(`[wt] ${line}`)
  const result = spawnSync(line, { cwd: dir, stdio: 'inherit', shell: true })
  if (result.error) throw new Error(`无法执行 ${line}：${result.error.message}`)
  if (result.status !== 0) {
    throw new Error(
      `${line} 失败（退出码 ${result.status}）；目录已建好，修好依赖后重跑本命令会按已存在处理`,
    )
  }
}

function create(opts) {
  const repo = mainWorktree(resolve(opts.repo ?? process.cwd()))
  const dir = join(dirname(repo), `${basename(repo)}-wt-${opts.topic}`)
  if (existsSync(dir)) {
    const branch = git(['rev-parse', '--abbrev-ref', 'HEAD'], { cwd: dir, allowFail: true }).out
    console.log(`[wt] 目录已存在，按已准备处理：${dir}`)
    console.log(`[wt] 分支：${branch === '' ? '(未知)' : branch}`)
    return
  }
  if (opts.fetch) fetchOrigin(repo)
  const base = opts.base ?? defaultBase(repo)
  const baseCheck = git(['rev-parse', '--verify', '--quiet', `${base}^{commit}`], {
    cwd: repo,
    allowFail: true,
  })
  if (baseCheck.code !== 0) fail(`基线不存在：${base}`)
  const branch = `feat/${opts.topic}`
  const branchCheck = git(['rev-parse', '--verify', '--quiet', `refs/heads/${branch}`], {
    cwd: repo,
    allowFail: true,
  })
  if (branchCheck.code === 0) fail(`分支 ${branch} 已存在；换一个 topic，或先回收/删除旧工作树`)
  git(['worktree', 'prune'], { cwd: repo, allowFail: true })
  console.log(`[wt] 建工作树 ${dir}（分支 ${branch}，基线 ${describeBase(repo, base)}）`)
  const added = git(['worktree', 'add', '-b', branch, dir, base], { cwd: repo, allowFail: true })
  if (added.code !== 0) fail(`git worktree add 失败：${added.err === '' ? added.out : added.err}`)
  const leaked = git(['config', '--local', '--get-regexp', '^(credential|http)\\.'], {
    cwd: dir,
    allowFail: true,
  })
  if (leaked.out !== '') {
    console.warn(
      '[wt] 警告：新工作树的本地配置里有 credential / http 项，先确认它不是主仓带进来的：',
    )
    for (const line of leaked.out.split(/\r?\n/)) console.warn(`  ${line}`)
  }
  if (opts.install) install(dir)
  console.log('')
  console.log('[wt] 完成。在工作台新建项目并指向它，或直接在该目录里开发：')
  console.log(`  名称：${basename(dir)}`)
  console.log(`  路径：${dir}`)
  console.log(`  分支：${branch}`)
  console.log('[wt] 改动、提交、闸门都在工作树里跑；主工作区不要留未提交的开发改动。')
}

function remove(opts) {
  const repo = mainWorktree(resolve(opts.repo ?? process.cwd()))
  const dir = join(dirname(repo), `${basename(repo)}-wt-${opts.topic}`)
  if (!existsSync(dir)) {
    git(['worktree', 'prune'], { cwd: repo, allowFail: true })
    console.log(`[wt] 目录不存在，按已回收处理：${dir}`)
    return
  }
  const status = git(['status', '--porcelain'], { cwd: dir, allowFail: true })
  if (status.code !== 0) fail(`读不到工作树状态：${dir}\n${status.err}`)
  if (status.out !== '') {
    console.error(`[wt] 有未提交改动，不删：${dir}`)
    for (const line of status.out.split(/\r?\n/).slice(0, 20)) console.error(`  ${line}`)
    process.exit(1)
  }
  const branch = git(['rev-parse', '--abbrev-ref', 'HEAD'], { cwd: dir }).out
  if (opts.force) {
    console.log(`[wt] --force，跳过已合并检查（分支 ${branch}）`)
  } else {
    const base = opts.base ?? defaultBase(repo)
    const merged = git(['branch', '--merged', base, '--format=%(refname:short)'], { cwd: repo })
      .out.split(/\r?\n/)
      .map((line) => line.trim())
    if (!merged.includes(branch)) fail(`分支 ${branch} 还没合进 ${base}，不删；确认放弃加 --force`)
  }
  console.log(`[wt] 回收 ${dir}`)
  const removed = git(['worktree', 'remove', dir], { cwd: repo, allowFail: true })
  if (removed.code !== 0) {
    fail(
      `git worktree remove 失败（目录可能被编辑器或终端占着）：${removed.err === '' ? removed.out : removed.err}`,
    )
  }
  const pruned = git(['worktree', 'prune'], { cwd: repo, allowFail: true })
  if (pruned.code !== 0)
    fail(`git worktree prune 失败：${pruned.err === '' ? pruned.out : pruned.err}`)
  console.log(`[wt] 完成。分支 ${branch} 保留在仓库里，没合就还在。`)
}

function main() {
  const opts = parse(process.argv.slice(2))
  if (opts.action === 'list') {
    console.log(git(['worktree', 'list'], { cwd: resolve(opts.repo ?? process.cwd()) }).out)
  } else if (opts.action === 'new') {
    create(opts)
  } else {
    remove(opts)
  }
}

try {
  main()
} catch (error) {
  fail(error instanceof Error ? error.message : String(error))
}
