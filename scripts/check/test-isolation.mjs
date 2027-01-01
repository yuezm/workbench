#!/usr/bin/env node
// check-test-isolation.mjs — 测试不得干扰正式环境（docs/testing/TESTING-分层与命令.md「测试不得触碰真实外部身份」）：
//   1) tests/ 下任何起真实宿主的测试（createWorkbench / 未注入假 assemble 的 startWorkbenchServer /
//      spawn out/server/index.js）必须在文件内调用 seedChannelIsolation(...) 写入通道停用设置；
//   2) 内置通道插件 manifest 声明了 net / spawn 等外部能力的，其 id 必须登记在
//      tests/support/channel-isolation.ts 的 ISOLATED_CHANNEL_IDS 中；
//   3) 测试里直接起 git 子进程必须清洗 GIT_*（钩子环境会把提交/配置改写进外层仓库）。
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs'
import { join, relative, sep } from 'node:path'

const ROOT = process.cwd()
const TESTS = join(ROOT, 'tests')
const PLUGINS = join(ROOT, 'packages', 'plugins')
const ISOLATION_FILE = join(TESTS, 'support', 'channel-isolation.ts')

/** 会把消息送出本机或拉起外部进程的通道能力。 */
const EXTERNAL_CAPABILITIES = ['net', 'spawn']

const findings = []
const flag = (rule, file, detail) => findings.push({ rule, file, detail })
const rel = (p) => relative(ROOT, p).split(sep).join('/')

const walk = (dir, out = []) => {
  if (!existsSync(dir)) return out
  for (const entry of readdirSync(dir)) {
    if (entry === 'node_modules') continue
    const path = join(dir, entry)
    if (statSync(path).isDirectory()) walk(path, out)
    else out.push(path)
  }
  return out
}

const quoted = (list) => [...list.matchAll(/['"`]([^'"`]+)['"`]/g)].map((m) => m[1])

/** 找到 `name(` 起点的配对右括号（跳过字符串字面量），返回括号内的源码。 */
const callArgs = (source, openParen) => {
  let depth = 0
  let quote = null
  for (let i = openParen; i < source.length; i++) {
    const ch = source[i]
    if (quote !== null) {
      if (ch === '\\') i++
      else if (ch === quote) quote = null
      continue
    }
    if (ch === "'" || ch === '"' || ch === '`') {
      quote = ch
      continue
    }
    if (ch === '(') depth++
    else if (ch === ')') {
      depth--
      if (depth === 0) return source.slice(openParen + 1, i)
    }
  }
  return source.slice(openParen + 1)
}

const usesRealHost = (source) => {
  if (/\bcreateWorkbench\s*\(/.test(source)) return 'createWorkbench'
  if (/out\/server\/index\.js/.test(source) && /\bspawn(?:Sync)?\s*\(/.test(source)) {
    return 'out/server 子进程'
  }
  for (const match of source.matchAll(/\bstartWorkbenchServer\s*\(/g)) {
    const args = callArgs(source, match.index + match[0].length - 1)
    // 注入假 assemble 的调用不装配真实宿主，不触发外部通道
    if (!/\bassemble\s*:/.test(args)) return 'startWorkbenchServer（真装配）'
  }
  return null
}

/** 测试里直接起 git 子进程（未清洗 GIT_* 时，在 git 钩子里会改写外层仓库）。 */
const DIRECT_GIT = /\b(?:execFileSync|execFile|spawnSync|spawn|execSync|exec)\s*\(\s*['"`]git['"`]/
const CLEANS_GIT_ENV = /\b(?:cleanEnv|cleanGitEnv|gitTargetEnv)\s*\(/

for (const file of walk(TESTS)) {
  if (!/\.(ts|tsx|mts)$/.test(file)) continue
  const source = readFileSync(file, 'utf8')
  const reason = usesRealHost(source)
  if (reason !== null && !/\bseedChannelIsolation\s*\(/.test(source)) {
    flag(
      'unseeded-real-host',
      rel(file),
      `起真实宿主（${reason}）但未调用 seedChannelIsolation，外部通道会按本机登录态真发消息`,
    )
  }
  if (DIRECT_GIT.test(source) && !CLEANS_GIT_ENV.test(source)) {
    flag(
      'unclean-git-env',
      rel(file),
      '测试直接起 git 子进程但未清洗 GIT_*（用 cleanEnv / cleanGitEnv / gitTargetEnv），在 git 钩子里运行时会改写外层仓库',
    )
  }
}

const channelManifests = walk(PLUGINS)
  .filter((file) => /[\\/]src[\\/]manifest\.ts$/.test(file))
  .map((file) => {
    const source = readFileSync(file, 'utf8')
    return {
      file,
      id: /(?:^|\n)\s*id\s*:\s*['"]([^'"]+)['"]/.exec(source)?.[1] ?? null,
      kind: /(?:^|\n)\s*kind\s*:\s*['"]([^'"]+)['"]/.exec(source)?.[1] ?? null,
      capabilities: quoted(/capabilities\s*:\s*\[([^\]]*)\]/.exec(source)?.[1] ?? ''),
    }
  })
  .filter((manifest) => manifest.kind === 'channel' && manifest.id !== null)

const channelIds = new Set(channelManifests.map((manifest) => manifest.id))
const isolatedSource = existsSync(ISOLATION_FILE) ? readFileSync(ISOLATION_FILE, 'utf8') : null
const isolated = new Set(
  quoted(/ISOLATED_CHANNEL_IDS\s*=\s*\[([^\]]*)\]/.exec(isolatedSource ?? '')?.[1] ?? ''),
)

for (const manifest of channelManifests) {
  const external = manifest.capabilities.filter((cap) => EXTERNAL_CAPABILITIES.includes(cap))
  if (external.length === 0) continue
  if (!isolated.has(manifest.id)) {
    flag(
      'channel-not-isolated',
      rel(manifest.file),
      `通道 ${manifest.id} 声明外部能力 [${external.join(', ')}]，须加入 tests/support/channel-isolation.ts 的 ISOLATED_CHANNEL_IDS`,
    )
  }
}
for (const id of isolated) {
  if (!channelIds.has(id)) {
    flag(
      'unknown-isolated-channel',
      rel(ISOLATION_FILE),
      `ISOLATED_CHANNEL_IDS 里的 ${id} 不是已知内置通道（拼写错误或通道已删除）`,
    )
  }
}

if (findings.length === 0) {
  console.log('check-test-isolation: clean')
  process.exit(0)
}
console.error(`check-test-isolation: ${findings.length} 处违反测试隔离规则：`)
for (const f of findings) console.error(`  [${f.rule}] ${f.file}: ${f.detail}`)
console.error('\n规则见 docs/testing/TESTING-分层与命令.md「测试不得触碰真实外部身份」。')
process.exit(1)
