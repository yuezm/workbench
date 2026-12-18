#!/usr/bin/env node
/**
 * doc-lint.mjs — 文档结构与冗余体检器（零依赖）
 *
 * 用法:
 *   node tools/doc-lint.mjs [docsDir=docs] [--json] [--max-lines=300] [--max-cell=80]
 *
 * 退出码: 0 无 error；1 有 error；2 路径不存在
 *
 * 设计约束:
 * - 只读，不改文件。
 * - 每个判定对应一条可执行规则（见 docs/AGENTS.md §三「文档规则」表）。
 * - 行数按正文算（不含 frontmatter）；索引类文件按自身预算判。
 */
import { readdirSync, readFileSync, statSync, existsSync } from 'node:fs'
import { join, relative, dirname, resolve } from 'node:path'

const argv = process.argv.slice(2)
const flags = new Map(
  argv
    .filter((a) => a.startsWith('--'))
    .map((a) => {
      const [k, v] = a.split('=')
      return [k.replace(/^--/, ''), v ?? 'true']
    }),
)
const ROOT = resolve(argv.find((a) => !a.startsWith('--')) ?? 'docs')
const JSON_OUT = flags.has('json')

const BUDGET = {
  maxLines: Number(flags.get('max-lines') ?? 300),
  maxBytes: 40 * 1024,
  maxLine: Number(flags.get('max-line') ?? 120),
  hardLine: 200,
  maxCell: Number(flags.get('max-cell') ?? 80),
  indexLines: 120,
  minPartLines: 80,
  maxParentLines: 60,
}

// 规则里的路径只写一份：scripts/doc-rules.json，floor-guard 读同一份。
const RULES = JSON.parse(readFileSync(new URL('./doc-rules.json', import.meta.url), 'utf8'))
const LEDGER_BASE = RULES.ledgerFile.split('/').pop()
const escapeRe = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')

// 机器台账：floor-guard 按行文本比对历史规则，折行或拆分都会判成 rule-removed。
// 因此本文件不参与体量、行长、单元格判定；frontmatter / H1 / 链接照查。
const MACHINE_LEDGER = new RegExp(`(^|/)${escapeRe(LEDGER_BASE)}$`)
const ARCHIVE_DIR = new RegExp(`(^|/)${escapeRe(RULES.archiveDirName)}/`)

const META_TALK = [
  '值得注意的是',
  '综上所述',
  '不难看出',
  '需要强调',
  '从某种意义上',
  '换言之',
  '换句话说',
  '也就是说',
  '本节将',
  '本文中',
  '本节介绍',
  '本文介绍',
  '下面介绍',
  '接下来我们',
  '如上所述',
  '如前所述',
  '总而言之',
  '简而言之',
]
const VAGUE = ['适当', '尽量', '尽可能', '视情况', '酌情', '必要时应', '等等等']
const REQUIRED_FM = ['type', 'status']
const TYPES = new Set([
  'tutorial',
  'how-to',
  'reference',
  'explanation',
  'spec',
  'plan',
  'adr',
  'review',
  'history',
  'index',
])
const STATUS = new Set(['draft', 'active', 'deprecated', 'archived'])

const findings = []
const add = (level, rule, file, line, msg) => findings.push({ level, rule, file, line, msg })

function walk(dir, acc = []) {
  for (const e of readdirSync(dir, { withFileTypes: true })) {
    const p = join(dir, e.name)
    if (e.isDirectory()) walk(p, acc)
    else if (e.isFile() && e.name.endsWith('.md')) acc.push(p)
  }
  return acc
}

if (!existsSync(ROOT)) {
  console.error(`no such dir: ${ROOT}`)
  process.exit(2)
}

const files = walk(ROOT)
const h2Owners = new Map()
const paragraphOwners = new Map()
const partOwners = new Map()

for (const abs of files) {
  const rel = relative(ROOT, abs).replaceAll('\\', '/')
  const raw = readFileSync(abs, 'utf8')
  const lines = raw.split('\n')
  const bytes = statSync(abs).size

  // ---------- frontmatter ----------
  let fm = null
  let bodyStart = 0
  if (lines[0]?.trim() === '---') {
    const end = lines.indexOf('---', 1)
    if (end > 0) {
      fm = {}
      bodyStart = end + 1
      for (const l of lines.slice(1, end)) {
        const m = /^([A-Za-z_][\w-]*)\s*:\s*(.*)$/.exec(l)
        if (m) fm[m[1]] = m[2].trim().replace(/^["']|["']$/g, '')
      }
    }
  }
  if (!fm) add('error', 'fm-missing', rel, 1, '缺少 YAML frontmatter（type/status）')
  else {
    for (const k of REQUIRED_FM)
      if (!fm[k]) add('error', 'fm-field-missing', rel, 1, `frontmatter 缺 ${k}`)
    if (fm.type && !TYPES.has(fm.type))
      add('error', 'fm-type-invalid', rel, 1, `type=${fm.type} 不在 ${[...TYPES].join('|')}`)
    if (fm.status && !STATUS.has(fm.status))
      add('error', 'fm-status-invalid', rel, 1, `status=${fm.status} 不在 ${[...STATUS].join('|')}`)
  }

  // ---------- 体量豁免：机器台账与归档件不判体积 ----------
  // 台账被 floor-guard 逐行比对；归档件已完结、不再进评审，长度不构成成本。
  const isLedger = MACHINE_LEDGER.test(rel)
  const isArchived = fm?.status === 'archived' || ARCHIVE_DIR.test(rel)
  const exemptVolume = isLedger || isArchived

  // ---------- 体积（正文行，不含 frontmatter）----------
  const bodyLines = lines.length - bodyStart
  if (!exemptVolume && bodyLines > BUDGET.maxLines)
    add('error', 'size-lines', rel, bodyStart + 1, `正文 ${bodyLines} 行 > 预算 ${BUDGET.maxLines}`)
  if (!exemptVolume && bytes > BUDGET.maxBytes)
    add(
      'warn',
      'size-bytes',
      rel,
      1,
      `${(bytes / 1024).toFixed(0)}KB > 预算 ${BUDGET.maxBytes / 1024}KB`,
    )
  if (fm?.type === 'index' && lines.length > BUDGET.indexLines) {
    add(
      'error',
      'index-too-long',
      rel,
      1,
      `索引 ${lines.length} 行 > ${BUDGET.indexLines}，读者找不到东西`,
    )
  }

  // ---------- 分册：下限与父索引 ----------
  const partMatch = /-part-\d+\.md$/.test(rel)
  if (partMatch && bodyLines < BUDGET.minPartLines)
    add(
      'warn',
      'part-too-small',
      rel,
      bodyStart + 1,
      `分册正文 ${bodyLines} 行 < ${BUDGET.minPartLines}，切碎了：合并回去或删内容`,
    )
  if (partMatch) {
    const base = rel.replace(/-part-\d+\.md$/, '.md')
    if (!partOwners.has(base)) partOwners.set(base, [])
    partOwners.get(base).push(rel)
  }

  // ---------- 行扫描（跳过代码块）----------
  let inFence = false
  let prevLevel = 0
  const h1 = []
  const body = []
  lines.forEach((l, i) => {
    if (i < bodyStart) return
    if (/^\s*(```|~~~)/.test(l)) {
      inFence = !inFence
      return
    }
    if (inFence) return
    body.push(l)

    const m = /^(#{1,6})\s+(.*)$/.exec(l)
    if (m) {
      const level = m[1].length
      if (level === 1) h1.push(i + 1)
      if (level > 1 && prevLevel && level > prevLevel + 1)
        add('warn', 'heading-jump', rel, i + 1, `h${prevLevel} → h${level} 跳级`)
      if (level === 2) {
        const t = m[2].trim()
        if (!h2Owners.has(t)) h2Owners.set(t, [])
        h2Owners.get(t).push(rel)
      }
      prevLevel = level
      return
    }

    if (!isLedger && !isArchived && l.length > BUDGET.hardLine)
      add('error', 'line-too-long', rel, i + 1, `${l.length} 字符 > ${BUDGET.hardLine}`)
    else if (!isLedger && !isArchived && l.length > BUDGET.maxLine)
      add('warn', 'line-long', rel, i + 1, `${l.length} 字符 > ${BUDGET.maxLine}`)

    const isTable = l.trimStart().startsWith('|')
    if (isTable) {
      const cells = l.split('|').slice(1, -1)
      const worst = cells.reduce((a, b) => (b.length > a.length ? b : a), '')
      if (!isLedger && !isArchived && worst.length > BUDGET.maxCell)
        add('error', 'cell-too-long', rel, i + 1, `单元格 ${worst.length} 字符 > ${BUDGET.maxCell}`)
      if (cells.filter((c) => c.trim().length > 0).length > 6)
        add('warn', 'table-too-wide', rel, i + 1, `${cells.length} 列，宽表难读`)
      return
    }

    // 词表：索引/规则元文档本身要写这些词当反例，跳过
    if (fm?.type !== 'index') {
      for (const w of META_TALK)
        if (l.includes(w)) add('warn', 'meta-talk', rel, i + 1, `元话语「${w}」`)
      for (const w of VAGUE)
        if (l.includes(w)) add('warn', 'vague-word', rel, i + 1, `模糊词「${w}」`)
    }
  })

  if (h1.length === 0) add('error', 'h1-missing', rel, 1, '没有 H1')
  if (h1.length > 1)
    add('error', 'h1-multi', rel, h1[1], `H1 出现 ${h1.length} 次（第 ${h1.join(', ')} 行）`)

  // ---------- 跨文件逐字重复段落（抄录真相源的气味）----------
  let fence = false
  for (const p of body) {
    if (/^\s*(```|~~~)/.test(p)) {
      fence = !fence
      continue
    }
    if (fence) continue
    const t = p.trim()
    if (t.length < 120) continue
    if (t.startsWith('|') || /^[-*+>]/.test(t) || /^\d+\./.test(t)) continue
    if (!paragraphOwners.has(t)) paragraphOwners.set(t, [])
    paragraphOwners.get(t).push(rel)
  }

  // ---------- 链接 ----------
  const linkRe = /\[[^\]]*\]\(([^)\s]+)\)/g
  let mm
  while ((mm = linkRe.exec(raw)) !== null) {
    const target = mm[1]
    if (/^(https?:|mailto:|#)/.test(target)) continue
    const clean = target.split('#')[0]
    if (!clean) continue
    const p = resolve(dirname(abs), clean)
    if (!existsSync(p)) {
      const ln = raw.slice(0, mm.index).split('\n').length
      add('error', 'link-broken', rel, ln, `链接目标不存在: ${target}`)
    }
  }

  // ---------- 生命周期 ----------
  const inArchiveDir = new RegExp(`[\\\\/]${escapeRe(RULES.archiveDirName)}[\\\\/]`).test(abs)
  if (fm?.type === 'plan' && fm?.status === 'archived' && !inArchiveDir) {
    add('warn', 'archive-misplaced', rel, 1, 'plan 标 archived 但不在 archive/ 下')
  }
  if (fm?.status === 'active' && inArchiveDir) {
    add('error', 'archive-mismatch', rel, 1, '在 archive/ 下但 status=active')
  }
}

// 模板目录：固定小节名重复是设计意图（ADR 五节、变更记录模板），不判标题与段落复用。
const TEMPLATE_DIRS = (RULES.templateDirs ?? []).map((d) => new RegExp(`(^|/)${escapeRe(d)}/`))
const inTemplateDir = (rel) => TEMPLATE_DIRS.some((re) => re.test(rel))

for (const [title, owners] of h2Owners) {
  const uniq = [...new Set(owners)].filter((f) => !inTemplateDir(f))
  if (uniq.length >= 3)
    add(
      'warn',
      'heading-duplicate',
      uniq[0],
      0,
      `标题「${title}」在 ${uniq.length} 个文件复用: ${uniq.slice(0, 4).join(', ')}`,
    )
}
for (const [text, owners] of paragraphOwners) {
  const uniq = [...new Set(owners)].filter((f) => !inTemplateDir(f))
  if (uniq.length >= 2) {
    add(
      'warn',
      'dup-paragraph',
      uniq[1],
      0,
      `同一段落逐字出现在 ${uniq.join(' / ')}：${text.slice(0, 60)}…`,
    )
  }
}

for (const [base, owners] of partOwners) {
  const parent = join(ROOT, base)
  if (!existsSync(parent)) {
    add(
      'error',
      'part-index-missing',
      base,
      0,
      `${owners.length} 个分册没有同名父索引：${owners[0]}`,
    )
    continue
  }
  const pls = readFileSync(parent, 'utf8').split('\n')
  let pStart = 0
  if (pls[0]?.trim() === '---') {
    const e = pls.indexOf('---', 1)
    if (e > 0) pStart = e + 1
  }
  const pBody = pls.length - pStart
  if (pBody > BUDGET.maxParentLines)
    add(
      'warn',
      'part-index-long',
      base,
      pStart + 1,
      `父索引正文 ${pBody} 行 > ${BUDGET.maxParentLines}，父文件只放 frontmatter 与分册链接`,
    )
}

// ---------- 唯一入口与槽位路由：docs/AGENTS.md §二 写表 ↔ docs/ 实有一级目录 ----------
const ROUTER_FILE = 'AGENTS.md'
const routerPath = join(ROOT, ROUTER_FILE)
if (!existsSync(routerPath)) {
  add('error', 'index-missing', ROUTER_FILE, 0, 'docs/AGENTS.md 不存在：没有唯一入口')
} else {
  const routerText = readFileSync(routerPath, 'utf8')
  const slotStart = routerText.search(/^##\s+二、写[:：]/m)
  if (slotStart < 0) {
    add(
      'error',
      'slot-routing-missing',
      ROUTER_FILE,
      0,
      '找不到「## 二、写：内容 → 槽位」路由表小节',
    )
  } else {
    const afterSlot = routerText.slice(slotStart)
    const nextHeading = afterSlot.slice(1).search(/^##\s/m)
    const slotBlock = nextHeading >= 0 ? afterSlot.slice(0, nextHeading + 1) : afterSlot
    // 只认表格第一列里的 `docs/<槽位>/`，说明文字里提到别的目录不算登记。
    const declared = new Set()
    for (const line of slotBlock.split('\n')) {
      if (!line.startsWith('|')) continue
      const firstCell = line.split('|')[1] ?? ''
      for (const m of firstCell.matchAll(/`docs\/([A-Za-z0-9_-]+)\//g)) declared.add(m[1])
    }
    if (declared.size === 0) {
      add(
        'error',
        'slot-routing-empty',
        ROUTER_FILE,
        0,
        '槽位路由表没有数据行：第一列未声明任何 docs/<槽位>/',
      )
    } else {
      const actualSlots = readdirSync(ROOT, { withFileTypes: true })
        .filter((entry) => entry.isDirectory())
        .map((entry) => entry.name)
        .sort()
      for (const dir of actualSlots) {
        if (!declared.has(dir))
          add(
            'error',
            'slot-unregistered',
            `${dir}/`,
            0,
            `docs/${dir}/ 没登记进 docs/AGENTS.md §二 槽位路由表`,
          )
      }
      for (const dir of declared) {
        if (!actualSlots.includes(dir))
          add(
            'error',
            'slot-missing',
            `${dir}/`,
            0,
            `docs/AGENTS.md 登记了 docs/${dir}/，但该目录不存在`,
          )
      }
    }
  }
}

// ---------- 分册治理：按特性命名、母索引登记、§N 节级指针 ----------
const relOf = (abs) => relative(ROOT, abs).replaceAll('\\', '/')
const baseOf = (abs) => abs.split(/[\\/]/).pop()
const isArchivedFile = (abs) => {
  const rel = relOf(abs)
  if (ARCHIVE_DIR.test(rel)) return true
  const raw = readFileSync(abs, 'utf8')
  return /^status:\s*archived\s*$/m.test(raw.slice(0, raw.indexOf('\n---') + 5))
}
const fmBodyLines = (raw) => {
  const ls = raw.replace(/\r\n/g, '\n').split('\n')
  let start = 0
  if (ls[0]?.trim() === '---') {
    const end = ls.indexOf('---', 1)
    if (end > 0) start = end + 1
  }
  return ls.length - start
}

// 1. 禁新增按大小编号的分册：在用文档里出现 `-part-NN.md` 即报错；归档件不追溯。
for (const abs of files) {
  const rel = relOf(abs)
  if (!/-part-\d+\.md$/.test(rel)) continue
  if (!isArchivedFile(abs))
    add('error', 'part-numbered', rel, 1, '按编号硬切的分册已禁用：按特性命名、写进母索引的分册表')
}

// 2. 配置中的分册族：母索引存在、正文 ≤60 行、每个 `<族>-<特性>.md` 都被母索引链接。
const families = RULES.splitFamilies ?? []
const byBasename = (dir) => {
  const map = new Map()
  for (const abs of files) if (dirname(abs) === dir) map.set(baseOf(abs), abs)
  return map
}
const headingNumsCache = new Map()
const headingNums = (abs) => {
  if (headingNumsCache.has(abs)) return headingNumsCache.get(abs)
  const set = new Set()
  const raw = readFileSync(abs, 'utf8').replace(/\r\n/g, '\n')
  let inFence = false
  for (const line of raw.split('\n')) {
    if (/^\s*(```|~~~)/.test(line)) {
      inFence = !inFence
      continue
    }
    if (inFence) continue
    const m = /^#{1,6}\s+(\d+(?:\.\d+)*)(?:[.、．]|\s|$)/.exec(line.trim())
    if (m) set.add(m[1])
  }
  headingNumsCache.set(abs, set)
  return set
}
for (const family of families) {
  const specDir = join(ROOT, 'specs')
  const testDir = join(ROOT, 'testing')
  const motherAbs = [specDir, testDir, ROOT]
    .map((dir) => join(dir, `${family}.md`))
    .find((p) => existsSync(p))
  if (!motherAbs) {
    add(
      'error',
      'split-mother-missing',
      `${family}.md`,
      0,
      `分册族 ${family} 没有母索引 ${family}.md`,
    )
    continue
  }
  const dir = dirname(motherAbs)
  const motherRel = relOf(motherAbs)
  const motherText = readFileSync(motherAbs, 'utf8').replace(/\r\n/g, '\n')
  const bodyLines = fmBodyLines(motherText)
  if (bodyLines > BUDGET.maxParentLines)
    add(
      'warn',
      'mother-index-long',
      motherRel,
      1,
      `母索引正文 ${bodyLines} 行 > ${BUDGET.maxParentLines}，母文件只放分册表与入口说明`,
    )
  const linked = new Set()
  for (const m of motherText.matchAll(/\]\(([^)\s]+)\)/g)) {
    const target = m[1].split('#')[0]
    if (/^[a-z]+:/i.test(target)) continue
    linked.add(relative(dir, resolve(dir, target)).replaceAll('\\', '/'))
  }
  const siblings = byBasename(dir)
  for (const [name, abs] of siblings) {
    if (name === `${family}.md` || !name.startsWith(`${family}-`) || !name.endsWith('.md')) continue
    if (isArchivedFile(abs)) continue
    if (!linked.has(name))
      add(
        'error',
        'split-unlisted',
        motherRel,
        0,
        `分册 ${name} 未登记在母索引的分册表（母索引要链接每个在用分册）`,
      )
  }
}

// 3. 节级指针：`文件名.md §N` 要文件存在且有编号 N 的节；源码注释同查。归档件与机器台账是历史，不追。
const activeDocs = files.filter((abs) => {
  const rel = relOf(abs)
  return !ARCHIVE_DIR.test(rel) && rel !== 'testing/CONSTRAINTS-HISTORY.md'
})
const docsMap = new Map(activeDocs.map((abs) => [baseOf(abs), abs]))
const familyFiles = (mod) =>
  activeDocs.filter((abs) => {
    const name = baseOf(abs)
    return name === `${mod}.md` || name.startsWith(`${mod}-`)
  })
const checkSectionPointer = (fileLabel, label, modOrFile, num, lineNo) => {
  let targets
  if (modOrFile.endsWith('.md')) {
    const b = modOrFile.split('/').pop()
    const abs = docsMap.get(b)
    if (!abs) {
      add(
        'error',
        'section-ref-file-missing',
        fileLabel,
        lineNo,
        `节级指针 ${label} 指向的文件不存在`,
      )
      return
    }
    targets = [abs]
  } else {
    targets = familyFiles(modOrFile)
    if (targets.length === 0) {
      add(
        'error',
        'section-ref-file-missing',
        fileLabel,
        lineNo,
        `节级指针 ${label} 的模块 ${modOrFile} 没有任何在用文件`,
      )
      return
    }
  }
  if (!targets.some((abs) => headingNums(abs).has(num)))
    add(
      'error',
      'section-ref-missing',
      fileLabel,
      lineNo,
      `节级指针 ${label}：目标文件没有编号为 ${num} 的节`,
    )
}
const POINTER_FILE = /([A-Za-z0-9_\u4e00-\u9fff.-]+\.md)\s*§\s*(\d+(?:\.\d+)*)/g
const POINTER_MODULE = /(SPEC-[a-z][A-Za-z0-9-]*)\s*§\s*(\d+(?:\.\d+)*)/g
const scanPointers = (text, fileLabel) => {
  const lines = text.split('\n')
  lines.forEach((line, i) => {
    for (const m of line.matchAll(POINTER_FILE))
      checkSectionPointer(fileLabel, m[0], m[1], m[2], i + 1)
    for (const m of line.matchAll(POINTER_MODULE))
      checkSectionPointer(fileLabel, m[0], m[1], m[2], i + 1)
  })
}
for (const abs of activeDocs)
  scanPointers(readFileSync(abs, 'utf8').replace(/\r\n/g, '\n'), relOf(abs))

const SOURCE_DIRS = ['packages', 'apps', 'scripts', 'tests', 'resources']
const SOURCE_EXT = /\.(ts|tsx|mts|mjs|js|jsx|css)$/
const collectSources = (dir, acc = []) => {
  if (!existsSync(dir)) return acc
  for (const e of readdirSync(dir, { withFileTypes: true })) {
    if (['node_modules', 'dist', 'out', 'coverage', '.stryker-tmp'].includes(e.name)) continue
    const p = join(dir, e.name)
    if (e.isDirectory()) collectSources(p, acc)
    else if (SOURCE_EXT.test(e.name)) acc.push(p)
  }
  return acc
}
const sourceFiles = SOURCE_DIRS.flatMap((dir) => collectSources(dir))
for (const abs of sourceFiles)
  scanPointers(readFileSync(abs, 'utf8').replace(/\r\n/g, '\n'), relOf(abs))

const errors = findings.filter((f) => f.level === 'error')
const warns = findings.filter((f) => f.level === 'warn')
const byRule = new Map()
for (const f of findings) byRule.set(f.rule, (byRule.get(f.rule) ?? 0) + 1)

if (JSON_OUT) {
  console.log(
    JSON.stringify(
      {
        root: ROOT,
        files: files.length,
        errors: errors.length,
        warns: warns.length,
        byRule: Object.fromEntries([...byRule].sort((a, b) => b[1] - a[1])),
        findings,
      },
      null,
      2,
    ),
  )
} else {
  console.log(`docs 根: ${ROOT}  文件: ${files.length}`)
  console.log(`error ${errors.length} / warn ${warns.length}\n按规则:`)
  for (const [r, n] of [...byRule].sort((a, b) => b[1] - a[1]))
    console.log(`  ${r.padEnd(20)} ${n}`)
  console.log('\n明细:')
  for (const f of [...errors, ...warns].slice(0, 60))
    console.log(`  [${f.level}] ${f.file}:${f.line} ${f.rule} — ${f.msg}`)
  if (findings.length > 60) console.log(`  … 共 ${findings.length} 条，--json 看全量`)
}
process.exitCode = errors.length > 0 ? 1 : 0
