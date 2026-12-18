#!/usr/bin/env node
// 基准在 CI 中不可知时直接失败，避免范围算错导致门禁假绿。
import { execFileSync, spawnSync } from 'node:child_process'
import { existsSync, readdirSync, statSync } from 'node:fs'
import { join } from 'node:path'
// 变异范围的单一来源（stryker.config.json 的 mutate 也由它展开，见 tests/architecture.test.ts）
import { SCAN_EXCLUDE, SCAN_ROOTS } from './mutation-targets.mjs'

const cliArgs = process.argv.slice(2)
const useIncremental = cliArgs.includes('--incremental')
const useScan = cliArgs.includes('--scan')
const useDryRun = cliArgs.includes('--dry-run')
const baseArgIndex = cliArgs.indexOf('--base')
const cliBase = baseArgIndex >= 0 ? cliArgs[baseArgIndex + 1] : undefined
const explicit = cliArgs.filter(
  (arg) =>
    arg !== '--incremental' &&
    arg !== '--scan' &&
    arg !== '--dry-run' &&
    arg !== '--base' &&
    arg !== cliBase,
)

const git = (gitArgs) => {
  try {
    return execFileSync('git', gitArgs, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] })
  } catch {
    return null
  }
}

const toLines = (text) =>
  (text ?? '')
    .split('\n')
    .map((line) => line.trim().replace(/\\/g, '/'))
    .filter(Boolean)

const walk = (dir) => {
  const out = []
  for (const entry of readdirSync(dir)) {
    const full = join(dir, entry)
    if (statSync(full).isDirectory()) out.push(...walk(full))
    else if (full.endsWith('.ts') && !/\.(test|spec)\.ts$/.test(full)) out.push(full)
  }
  return out
}

const resolveBase = () => {
  if (cliBase) return { ref: cliBase, source: '--base' }
  if (process.env.MUTATION_BASE) return { ref: process.env.MUTATION_BASE, source: 'MUTATION_BASE' }
  if (process.env.CI_MERGE_REQUEST_DIFF_BASE_SHA) {
    return {
      ref: process.env.CI_MERGE_REQUEST_DIFF_BASE_SHA,
      source: 'CI_MERGE_REQUEST_DIFF_BASE_SHA',
    }
  }
  const before = process.env.CI_COMMIT_BEFORE_SHA
  if (before && !/^0+$/.test(before)) {
    return { ref: before, source: 'CI_COMMIT_BEFORE_SHA' }
  }
  if (process.env.GITHUB_BASE_REF) {
    return { ref: `origin/${process.env.GITHUB_BASE_REF}`, source: 'GITHUB_BASE_REF' }
  }
  return null
}

const changed = new Set(explicit)
let scopeSource = '显式指定'

if (useScan) {
  scopeSource = '扫描清单'
  for (const root of SCAN_ROOTS) {
    if (!existsSync(root)) continue
    for (const file of walk(root)) changed.add(file.replace(/\\/g, '/'))
  }
} else if (explicit.length === 0) {
  const base = resolveBase()
  if (base) {
    scopeSource = `基准 ${base.ref}（${base.source}）`
    const diff = git(['diff', '--name-only', `${base.ref}...HEAD`])
    if (diff === null) {
      console.error(
        `mutation-scope: 无法与基准 ${base.ref} 比较（ref 不存在或历史不完整）。` +
          '浅克隆要先 fetch：GitHub Actions 用 actions/checkout 的 fetch-depth: 0，GitLab 用 GIT_DEPTH: 0。',
      )
      process.exit(2)
    }
    for (const file of toLines(diff)) changed.add(file)
  } else if (process.env.CI) {
    console.error(
      'mutation-scope: CI 里解析不到基准 ref，无法确定变异范围——不放行。' +
        '请传 --base <目标分支> 或设 MUTATION_BASE（GitLab 用 CI_MERGE_REQUEST_DIFF_BASE_SHA，GitHub 用 GITHUB_BASE_REF）。',
    )
    process.exit(2)
  } else {
    scopeSource = '工作区改动'
    for (const gitArgs of [
      ['diff', '--name-only', 'HEAD'],
      ['ls-files', '--others', '--exclude-standard'],
    ]) {
      for (const file of toLines(git(gitArgs))) changed.add(file)
    }
  }
}

const targets = [...changed]
  .filter((file) => file.endsWith('.ts'))
  .filter((file) => !/\.(test|spec)\.ts$/.test(file))
  // 变异仅圈定 kernel/protocol：host、apps/server、client 的 IO 噪声大于信号。
  .filter((file) => SCAN_ROOTS.some((root) => file.startsWith(root + '/')))
  .filter((file) => !SCAN_EXCLUDE.includes(file))
  .sort()

if (targets.length === 0) {
  console.log('mutation-scope: 范围内没有可变异的产品代码（' + scopeSource + '）——跳过变异测试')
  process.exit(0)
}

const missing = targets.filter((file) => !existsSync(file))
if (missing.length > 0) {
  console.error('mutation-scope: 以下文件不存在：' + missing.join('、'))
  process.exit(1)
}

const strykerArgs = ['run', '--mutate', targets.join(',')]
if (useIncremental) strykerArgs.push('--incremental')

console.log(
  'mutation-scope: ' +
    (useScan ? '全量扫描 ' : '定点范围 ') +
    targets.length +
    ' 个文件' +
    (useIncremental ? '（增量）' : '') +
    '｜范围来源：' +
    scopeSource,
)
console.log('mutation-scope: ' + targets.join('、'))

if (useDryRun) {
  console.log('mutation-scope: --dry-run，只打印范围不执行')
  process.exit(0)
}
// 优先用项目内的可执行文件：直接 `node scripts/...` 运行时 PATH 里没有 node_modules/.bin
const localBin = join(
  process.cwd(),
  'node_modules',
  '.bin',
  process.platform === 'win32' ? 'stryker.cmd' : 'stryker',
)
const command = existsSync(localBin) ? localBin : 'stryker'
const result = spawnSync(command, strykerArgs, {
  stdio: 'inherit',
  shell: process.platform === 'win32',
})
process.exit(result.status ?? 1)
