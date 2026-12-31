#!/usr/bin/env node
/** 从各包 package.json 生成 tsconfig paths 与 vite/vitest 别名，派生文件不应手写。 */
import { existsSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs'
import { join, relative, resolve, sep } from 'node:path'

const ROOT = resolve(import.meta.dirname, '../..')
const SCOPE = '@workbench/'
const TS_PATHS_FILE = join(ROOT, 'tsconfig.paths.json')
const TS_PATHS_EXTRA = join(ROOT, 'tsconfig.paths.extra.json')
const ALIAS_FILE = join(ROOT, 'scripts/build/workspace-aliases.mjs')
const CHECK = process.argv.includes('--check')

function collect() {
  const entries = []
  const scan = (base, depth) => {
    if (!existsSync(base)) return
    for (const name of readdirSync(base)) {
      const dir = join(base, name)
      if (name === 'node_modules' || name.startsWith('.') || !statSync(dir).isDirectory()) continue
      if (depth > 1) scan(dir, depth - 1)
      else add(dir)
    }
  }
  const add = (dir) => {
    const manifestPath = join(dir, 'package.json')
    if (!existsSync(manifestPath)) return
    const name = JSON.parse(readFileSync(manifestPath, 'utf8')).name
    if (typeof name !== 'string' || !name.startsWith(SCOPE)) {
      throw new Error(`${relative(ROOT, manifestPath)}: name 必须以 ${SCOPE} 开头`)
    }
    if (!existsSync(join(dir, 'src'))) {
      throw new Error(`${relative(ROOT, manifestPath)}: 缺少 src/ 目录`)
    }
    const srcDir = join(dir, 'src')
    const indexFile = existsSync(join(srcDir, 'index.ts'))
      ? 'index.ts'
      : existsSync(join(srcDir, 'index.tsx'))
        ? 'index.tsx'
        : null
    entries.push({
      name,
      dir,
      src: relative(ROOT, srcDir).split(sep).join('/'),
      indexFile,
      hasIndex: indexFile !== null,
    })
  }
  scan(join(ROOT, 'apps'), 1)
  scan(join(ROOT, 'packages'), 2)
  return entries.sort((a, b) => a.name.localeCompare(b.name))
}

const header =
  '// 由 scripts/build/gen-workspace-paths.mjs 生成，不要手改；改包清单后跑 `pnpm gen:paths`。\n'

function renderTsPaths(entries) {
  // 手写条目并入 extra：tsconfig paths 整体覆盖而非合并，不能两边各写一份。
  const extra = existsSync(TS_PATHS_EXTRA)
    ? (JSON.parse(readFileSync(TS_PATHS_EXTRA, 'utf8')).compilerOptions?.paths ?? {})
    : {}
  const paths = { ...extra }
  for (const entry of entries) {
    if (entry.hasIndex) paths[entry.name] = [`./${entry.src}/${entry.indexFile}`]
    paths[`${entry.name}/*`] = [`./${entry.src}/*`]
  }
  return `${header}${JSON.stringify({ compilerOptions: { paths } }, null, 2)}\n`
}

/** 正则转义：`/` 必须转义——包名里的 `@scope/name` 若原样进字面量会提前结束正则。 */
const escapeRegExp = (text) => text.replace(/[.*+?^${}()|[\]\\/]/g, '\\$&')

function renderAliases(entries) {
  if (entries.length === 0) {
    return [
      header,
      '',
      "import { resolve } from 'node:path'",
      '',
      "const ROOT = resolve(import.meta.dirname, '../..')",
      '',
      '/** vite / vitest 共用的包别名；每项都是正则，避免前缀匹配吞掉子路径。 */',
      'export const workspaceAliases = []',
      '',
    ].join('\n')
  }
  const rows = []
  for (const entry of entries) {
    rows.push(
      `  { find: /^${escapeRegExp(entry.name)}\\/(.*)$/, replacement: resolve(ROOT, '${entry.src}/$1') },`,
    )
    if (entry.hasIndex) {
      rows.push(
        `  { find: /^${escapeRegExp(entry.name)}$/, replacement: resolve(ROOT, '${entry.src}/${entry.indexFile}') },`,
      )
    }
  }
  return [
    header,
    "import { resolve } from 'node:path'",
    '',
    "const ROOT = resolve(import.meta.dirname, '../..')",
    '',
    '/** vite / vitest 共用的包别名；每项都是正则，避免前缀匹配吞掉子路径。 */',
    'export const workspaceAliases = [',
    ...rows,
    ']',
    '',
  ].join('\n')
}

function emit(file, content) {
  const current = existsSync(file) ? readFileSync(file, 'utf8') : null
  if (current === content) return false
  if (CHECK) {
    throw new Error(`${relative(ROOT, file)} 与包清单不一致，跑 \`pnpm gen:paths\``)
  }
  writeFileSync(file, content)
  return true
}

try {
  const entries = collect()
  const tsChanged = emit(TS_PATHS_FILE, renderTsPaths(entries))
  const aliasChanged = emit(ALIAS_FILE, renderAliases(entries))
  console.log(
    CHECK
      ? `[paths] ${entries.length} 个包，派生文件一致`
      : `[paths] ${entries.length} 个包，${tsChanged || aliasChanged ? '已更新' : '无变化'}`,
  )
} catch (error) {
  console.error(`[paths] ${error instanceof Error ? error.message : String(error)}`)
  process.exitCode = 1
}
