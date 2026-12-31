#!/usr/bin/env node
// 守住变异评分门槛不被下调，并确保范围单一来源、排除清单不含不存在路径。
import { existsSync, readFileSync } from 'node:fs'
import { mutateGlobs, SCAN_EXCLUDE, SCAN_ROOTS } from '../mutation/targets.mjs'

const MIN_BREAK_THRESHOLD = 80

const problems = []

const config = JSON.parse(readFileSync('stryker.config.json', 'utf8'))
const expected = mutateGlobs()

const actual = Array.isArray(config.mutate) ? config.mutate : [config.mutate]
const missing = expected.filter((glob) => !actual.includes(glob))
const extra = actual.filter((glob) => !expected.includes(glob))
if (missing.length > 0) problems.push(`stryker.config.json 的 mutate 少了：${missing.join('、')}`)
if (extra.length > 0) problems.push(`stryker.config.json 的 mutate 多了：${extra.join('、')}`)

for (const path of [...SCAN_ROOTS, ...SCAN_EXCLUDE]) {
  if (!existsSync(path))
    problems.push(`变异清单里的路径不存在（改名 / 删除后要同步 mutation/targets.mjs）：${path}`)
}

const breakThreshold = config.thresholds?.break
if (typeof breakThreshold !== 'number' || breakThreshold < MIN_BREAK_THRESHOLD) {
  problems.push(
    `变异门槛 break 不得低于 ${MIN_BREAK_THRESHOLD}（当前 ${String(breakThreshold)}）——` +
      '达不到就补断言，不要降门槛',
  )
}

if (!config.ignoreStatic) {
  problems.push(
    'ignoreStatic 必须为 true：静态变异体（模块级常量）每个都要重跑全量用例，' +
      '实测占变异耗时的 68%；常量改用显式断言钉住（见 docs/testing/TESTING-假绿防护.md）',
  )
}

if (problems.length > 0) {
  console.error('check-mutation-scope: 变异范围/门槛不一致')
  for (const problem of problems) console.error(`  - ${problem}`)
  process.exit(1)
}

console.log(
  `check-mutation-scope: 范围 ${SCAN_ROOTS.length} 个根目录 / 排除 ${SCAN_EXCLUDE.length} 个文件，` +
    `mutate 条目 ${expected.length}，break ≥ ${MIN_BREAK_THRESHOLD} — 一致`,
)
