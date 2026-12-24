#!/usr/bin/env node
/**
 * doc-lint.mjs — 文档结构与冗余体检器（零依赖）
 *
 * 用法:
 *   node scripts/doc-lint.mjs [docsDir=docs] [--json]
 *
 * 退出码: 0 零 error 且零 warn；1 有 error 或 warn；2 路径不存在
 *
 * 设计约束:
 * - 只读，不改文件。
 * - 每个判定对应一条可执行规则（见 docs/rules/RULE-docs.md「体检阈值」表）。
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

// 阈值写死在脚本里（不接受命令行放宽），由 floor-guard 防放松保护。
const BUDGET = {
  maxLines: 300,
  maxBytes: 40 * 1024,
  maxLine: 120,
  maxCell: 80,
  indexLines: 120,
  minPartLines: 80,
  maxParentLines: 60,
}

// 规则里的路径只写一份：scripts/doc-rules.json，floor-guard 读同一份。
const RULES = JSON.parse(readFileSync(new URL('./doc-rules.json', import.meta.url), 'utf8'))
const escapeRe = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')

const ARCHIVE_DIR = new RegExp(`(^|/)${escapeRe(RULES.archiveDirName)}/`)
const HISTORY_FILES = new Set(RULES.historyFiles ?? [])
const SLOT_PATTERNS = Object.entries(RULES.slotFilePatterns ?? {}).map(([dir, pattern]) => [
  dir,
  new RegExp(pattern),
])
const SPEC_NUM_RE =
  /(?:\d+(?:\.\d+)?\s*(?:ms|毫秒|秒|分钟|小时|min\b))|(?:缺省|默认)\s*(?:值)?\s*[为是=：:]?\s*\d+/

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
const CHANGE_TYPES = new Set(['proposal', 'design', 'tasks', 'delta'])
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
  ...CHANGE_TYPES,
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

const repoRelOf = (abs) => relative(dirname(ROOT), abs).replaceAll('\\', '/')
for (const abs of files) {
  const rel = relative(ROOT, abs).replaceAll('\\', '/')
  const raw = readFileSync(abs, 'utf8')
  const lines = raw.split('\n')
  const bytes = statSync(abs).size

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

  // 槽位命名与归档/历史件限制：防止把历史记录或非标文件塞进活体槽位再借 archived 豁免体检。
  const firstDir = rel.split('/')[0]
  const inArchiveDir = ARCHIVE_DIR.test(rel)
  const slotPattern = SLOT_PATTERNS.find(([dir]) => dir === firstDir)?.[1]
  if (!inArchiveDir && rel.endsWith('README.md')) {
    add(
      'error',
      'readme-in-docs',
      rel,
      1,
      'docs/ 下面向 Agent，不用 README.md 作索引或说明文件；按槽位命名（目录清单用 <主题大写>.md）',
    )
  }
  if (!inArchiveDir && slotPattern && !slotPattern.test(rel.slice(firstDir.length + 1))) {
    add(
      'error',
      'slot-name-invalid',
      rel,
      1,
      `文件名不符 docs/${firstDir}/ 命名规则（${RULES.slotFilePatterns[firstDir]}）`,
    )
  }

  const isHistoryLedger = HISTORY_FILES.has(repoRelOf(abs))
  if (!inArchiveDir && !isHistoryLedger && (fm?.status === 'archived' || fm?.type === 'history')) {
    add(
      'error',
      'archive-misplaced',
      rel,
      1,
      'archived / type: history 只允许放在 archive/ 目录或 doc-rules.json historyFiles 登记的文件',
    )
  }

  // 归档件已完结、不再进评审，长度不构成成本。
  const isArchived = fm?.status === 'archived' || ARCHIVE_DIR.test(rel)
  const exemptVolume = isArchived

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

  let inFence = false
  let prevLevel = 0
  let inPerfBudgetSection = false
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
        inPerfBudgetSection = firstDir === 'architecture' && /(预算|性能)/.test(t)
      } else if (level < 2) {
        inPerfBudgetSection = false
      }
      prevLevel = level
      return
    }

    if (!isArchived && l.length > BUDGET.maxLine)
      add('error', 'line-too-long', rel, i + 1, `${l.length} 字符 > ${BUDGET.maxLine}`)

    const isTable = l.trimStart().startsWith('|')
    if (isTable) {
      const cells = l.split('|').slice(1, -1)
      const worst = cells.reduce((a, b) => (b.length > a.length ? b : a), '')
      if (!isArchived && worst.length > BUDGET.maxCell)
        add('error', 'cell-too-long', rel, i + 1, `单元格 ${worst.length} 字符 > ${BUDGET.maxCell}`)
      if (cells.filter((c) => c.trim().length > 0).length > 6)
        add('warn', 'table-too-wide', rel, i + 1, `${cells.length} 列，宽表难读`)
    }

    if (fm?.type !== 'index' && !isArchived) {
      for (const w of META_TALK)
        if (l.includes(w)) add('error', 'meta-talk', rel, i + 1, `元话语「${w}」`)
      for (const w of VAGUE)
        if (l.includes(w)) add('error', 'vague-word', rel, i + 1, `模糊词「${w}」`)
    }

    if (
      firstDir === 'architecture' &&
      !inPerfBudgetSection &&
      SPEC_NUM_RE.test(l.replaceAll(/\[([^\]]*)\]\([^)]*\)/g, '$1'))
    ) {
      add('error', 'arch-copies-value', rel, i + 1, '架构文档抄录时长/缺省数值，应链接对应 SPEC')
    }
  })

  if (h1.length === 0) add('error', 'h1-missing', rel, 1, '没有 H1')
  if (h1.length > 1)
    add('error', 'h1-multi', rel, h1[1], `H1 出现 ${h1.length} 次（第 ${h1.join(', ')} 行）`)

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

  const linkRe = /\[[^\]]*\]\(([^)\s]+)\)/g
  let mm
  const linkScope = raw.replace(/`[^`\n]*`/g, ' ')
  while ((mm = linkRe.exec(linkScope)) !== null) {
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

  if (fm?.status === 'active' && inArchiveDir) {
    add('error', 'archive-mismatch', rel, 1, '在 archive/ 下但 status=active')
  }
}

// 模板目录：固定小节名重复是设计意图（ADR 五节、变更记录模板），不判标题与段落复用。
const TEMPLATE_DIRS = (RULES.templateDirs ?? []).map((d) => new RegExp(`(^|/)${escapeRe(d)}/`))
const inTemplateDir = (rel) => TEMPLATE_DIRS.some((re) => re.test(rel))

const duplicateScope = (f) => !inTemplateDir(f) && !f.startsWith('changes/')

for (const [title, owners] of h2Owners) {
  const uniq = [...new Set(owners)].filter(duplicateScope)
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
  const uniq = [...new Set(owners)].filter(duplicateScope)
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

// ---------- SDD：活体需求的稳定编号与验收场景；change delta 的结构 ----------
const REQ_HEADING = /^###\s+(R-(?:[A-Z][A-Z0-9]*-)+\d{3})\s+\S/
const readFrontmatter = (raw) => {
  const out = {}
  const end = raw.indexOf('\n---', 3)
  if (!raw.startsWith('---') || end < 0) return out
  for (const line of raw.slice(0, end).split(/\r?\n/)) {
    const m = /^([A-Za-z_][\w-]*)\s*:\s*(.*)$/.exec(line)
    if (m) out[m[1]] = m[2].trim().replace(/^["']|["']$/g, '')
  }
  return out
}
const scanBody = (raw) => {
  const lines = raw.replace(/\r\n/g, '\n').split('\n')
  let start = 0
  if (lines[0]?.trim() === '---') {
    const end = lines.indexOf('---', 1)
    if (end > 0) start = end + 1
  }
  const out = []
  let fence = false
  for (let i = start; i < lines.length; i += 1) {
    if (/^\s*(```|~~~)/.test(lines[i])) {
      fence = !fence
      continue
    }
    if (!fence) out.push({ text: lines[i], line: i + 1 })
  }
  return out
}
const checkScenario = (id, body, rel, line, rule) => {
  const hasScenario = body.some((x) => /^####\s+Scenario:\s+\S/.test(x.text))
  const hasGiven = body.some((x) => x.text.includes('**Given**'))
  const hasWhen = body.some((x) => x.text.includes('**When**'))
  const hasThen = body.some((x) => x.text.includes('**Then**'))
  if (!hasScenario || !hasGiven || !hasWhen || !hasThen)
    add('error', rule, rel, line, `${id} 至少一个 Scenario，且含 **Given** / **When** / **Then**`)
}
const collectRequirements = (section) => {
  const starts = []
  section.forEach((x, index) => {
    if (/^###\s/.test(x.text)) starts.push({ index, line: x.line, text: x.text })
  })
  const reqs = starts.map((s, i) => ({
    line: s.line,
    text: s.text,
    body: section.slice(s.index + 1, i + 1 < starts.length ? starts[i + 1].index : section.length),
  }))
  return reqs
}
const checkUniqueIds = (ids, rel, rule) => {
  const seen = new Set()
  for (const { id, line } of ids) {
    if (seen.has(id)) add('error', rule, rel, line, `需求编号重复：${id}`)
    seen.add(id)
  }
}
{
  const sddRel = (abs) => relative(ROOT, abs).replaceAll('\\', '/')
  for (const abs of files) {
    const rel = sddRel(abs)
    if (inTemplateDir(rel) || /^changes\/archive\//.test(rel)) continue
    const raw = readFileSync(abs, 'utf8')
    const fm = readFrontmatter(raw)
    const body = scanBody(raw)
    if (fm.type === 'delta') {
      const target = fm.target ?? ''
      if (!/^docs\/specs\/[^/]+\.md$/.test(target) || !existsSync(join(ROOT, target.slice(5)))) {
        add('error', 'delta-target', rel, 1, 'delta 需要 target: docs/specs/<文件>.md，且目标存在')
      }
      const ops = []
      let current = null
      body.forEach((x) => {
        if (/^##\s/.test(x.text)) {
          const m = /^##\s+(ADDED|MODIFIED|REMOVED)\s+Requirements\s*$/.exec(x.text)
          if (!m) {
            add('error', 'delta-section-unknown', rel, x.line, `未知的 delta 小节：${x.text}`)
            current = null
            return
          }
          current = { op: m[1], line: x.line, reqs: [], open: null }
          ops.push(current)
          return
        }
        if (/^###\s/.test(x.text)) {
          if (current === null) {
            add(
              'error',
              'delta-requirement-outside',
              rel,
              x.line,
              '需求必须位于 ADDED/MODIFIED/REMOVED 小节内',
            )
            return
          }
          const m = REQ_HEADING.exec(x.text)
          if (!m) {
            add(
              'error',
              'delta-requirement-format',
              rel,
              x.line,
              '需求标题写成 ### R-<CAPABILITY>-NNN <标题>',
            )
            current.open = null
            return
          }
          current.open = { id: m[1], line: x.line, body: [] }
          current.reqs.push(current.open)
          return
        }
        if (current?.open) current.open.body.push(x)
      })
      if (ops.length === 0)
        add('error', 'delta-empty', rel, 1, 'delta 至少有一个 ADDED/MODIFIED/REMOVED 小节')
      const ids = []
      for (const op of ops) {
        if (op.reqs.length === 0)
          add('error', 'delta-empty-section', rel, op.line, `${op.op} Requirements 小节没有需求`)
        for (const req of op.reqs) {
          ids.push(req)
          if (op.op === 'REMOVED') {
            if (!req.body.some((x) => /\*\*Reason\*\*/.test(x.text)))
              add('error', 'delta-removal-reason', rel, req.line, `${req.id} 删除时需要 **Reason**`)
          } else checkScenario(req.id, req.body, rel, req.line, 'requirement-scenario')
        }
      }
      checkUniqueIds(ids, rel, 'requirement-id-duplicate')
      continue
    }
    if (fm.type === 'spec' && rel.startsWith('specs/')) {
      const start = body.findIndex((x) => /^##\s+Requirements\s*$/.test(x.text))
      if (start < 0) continue
      let end = body.findIndex((x, i) => i > start && /^##\s/.test(x.text))
      if (end < 0) end = body.length
      const section = body.slice(start + 1, end)
      const reqs = collectRequirements(section)
      if (reqs.length === 0)
        add('error', 'spec-requirement-missing', rel, body[start].line, 'Requirements 小节没有需求')
      const ids = []
      for (const req of reqs) {
        const m = REQ_HEADING.exec(req.text)
        if (!m) {
          add(
            'error',
            'spec-requirement-format',
            rel,
            req.line,
            '需求标题写成 ### R-<CAPABILITY>-NNN <标题>',
          )
          continue
        }
        ids.push({ id: m[1], line: req.line })
        checkScenario(m[1], req.body, rel, req.line, 'requirement-scenario')
      }
      checkUniqueIds(ids, rel, 'requirement-id-duplicate')
    }
  }
  const changesDir = join(ROOT, 'changes')
  if (existsSync(changesDir)) {
    for (const entry of readdirSync(changesDir, { withFileTypes: true })) {
      if (!entry.isDirectory() || entry.name === 'archive') continue
      for (const name of ['proposal.md', 'tasks.md']) {
        if (!existsSync(join(changesDir, entry.name, name)))
          add('error', 'change-incomplete', `changes/${entry.name}/`, 0, `在途变更缺少 ${name}`)
      }
    }
  }
  for (const abs of files) {
    const rel = sddRel(abs)
    if (!/^changes\/archive\/.*\/tasks\.md$/.test(rel)) continue
    for (const x of scanBody(readFileSync(abs, 'utf8'))) {
      if (/^\s*-\s*\[\s\]\s+/.test(x.text))
        add('error', 'change-tasks-open', rel, x.line, '归档变更仍有未勾选任务')
    }
  }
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

for (const abs of files) {
  const rel = relOf(abs)
  if (!/-part-\d+\.md$/.test(rel)) continue
  if (!isArchivedFile(abs))
    add('error', 'part-numbered', rel, 1, '按编号硬切的分册已禁用：按特性命名、写进母索引的分册表')
}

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

const activeDocs = files.filter((abs) => !ARCHIVE_DIR.test(relOf(abs)))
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

const sourceBase = dirname(ROOT)
const SOURCE_DIRS = ['packages', 'apps', 'scripts', 'tests', 'resources'].map((d) =>
  join(sourceBase, d),
)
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

// ---------- 跨文件链接锚点、节名指针与 SPEC 导航可达性（对齐无编号标题的 SPEC 写法） ----------
const REPO_ROOT = dirname(ROOT)
const slugify = (s) =>
  s
    .trim()
    .toLowerCase()
    .replace(/\s+/g, '-')
    .replace(/[`*_~[\]()（）【】，。：:；;、！？!?"'<>|/\\]/g, '')
    .replace(/[^\p{L}\p{N}\-_]/gu, '')
const anchorsCache = new Map()
const anchorsOf = (abs) => {
  if (anchorsCache.has(abs)) return anchorsCache.get(abs)
  const set = new Set()
  let inFence = false
  for (const line of readFileSync(abs, 'utf8').replace(/\r\n/g, '\n').split('\n')) {
    if (/^\s*(```|~~~)/.test(line)) {
      inFence = !inFence
      continue
    }
    if (inFence) continue
    const h = /^#{1,6}\s+(.+?)\s*#*$/.exec(line)
    if (h) {
      const base = slugify(h[1])
      let a = base
      let i = 1
      while (set.has(a)) a = `${base}-${i++}`
      set.add(a)
    }
    for (const m of line.matchAll(/<a\s+(?:id|name)=["']([^"']+)["']/g)) set.add(m[1])
  }
  anchorsCache.set(abs, set)
  return set
}
const headingsCache = new Map()
const sectionLabelsOf = (abs) => {
  if (headingsCache.has(abs)) return headingsCache.get(abs)
  const headings = []
  const labels = []
  let inFence = false
  for (const line of readFileSync(abs, 'utf8').replace(/\r\n/g, '\n').split('\n')) {
    if (/^\s*(```|~~~)/.test(line)) {
      inFence = !inFence
      continue
    }
    if (inFence) continue
    const h = /^#{1,6}\s+(.+?)\s*#*$/.exec(line)
    if (h) headings.push(h[1].replace(/^\d+(?:\.\d+)*[.、．]?\s*/, ''))
    const b = /^[-*]\s+\*\*([^*]+)\*\*/.exec(line.trim())
    if (b) labels.push(b[1])
  }
  const res = { headings, labels }
  headingsCache.set(abs, res)
  return res
}
const normLabel = (s) => s.replace(/`/g, '').replace(/\s+/g, '')
const matchesSectionLabel = (info, title) => {
  const t = normLabel(title)
  return (
    info.headings.some((h) => {
      const n = normLabel(h)
      return n === t || n.startsWith(`${t}（`) || n.startsWith(`${t}(`)
    }) ||
    info.labels.some((l) => {
      const n = normLabel(l).replace(/[：:].*$/, '')
      return n === t
    })
  )
}
const checkMdLinkTarget = (fromLabel, fromAbs, lineNo, linkTarget, rawLink) => {
  const [clean, hash] = linkTarget.split('#')
  const targetAbs = resolve(dirname(fromAbs), decodeURIComponent(clean || '.'))
  if (!existsSync(targetAbs)) {
    add('error', 'link-broken', fromLabel, lineNo, `链接目标不存在: ${rawLink}`)
    return
  }
  if (hash && targetAbs.endsWith('.md') && !anchorsOf(targetAbs).has(decodeURIComponent(hash)))
    add('error', 'anchor-broken', fromLabel, lineNo, `链接锚点不存在: ${rawLink}`)
}
const LINK_ANCHOR_RE = /\[([^\]]*)\]\(([^)\s]+)\)(?:\s*((?:「[^」]+」\s*)+))?/g
const scanCrossRefs = (abs, fileLabel) => {
  const raw = readFileSync(abs, 'utf8').replace(/\r\n/g, '\n')
  let inFence = false
  raw.split('\n').forEach((line, i) => {
    if (/^\s*(```|~~~)/.test(line)) {
      inFence = !inFence
      return
    }
    if (inFence) return
    const prose = line.replace(/`[^`]*`/g, (span) => span.replace(/\]\(/g, '   '))
    for (const m of prose.matchAll(LINK_ANCHOR_RE)) {
      const target = m[2]
      if (/^(https?:|mailto:)/.test(target)) continue
      if (target.startsWith('#')) {
        if (!anchorsOf(abs).has(decodeURIComponent(target.slice(1))))
          add('error', 'anchor-broken', fileLabel, i + 1, `本页锚点不存在: ${target}`)
        continue
      }
      checkMdLinkTarget(fileLabel, abs, i + 1, target, m[0])
      const clean = target.split('#')[0]
      const targetAbs = resolve(dirname(abs), decodeURIComponent(clean))
      if (
        m[3] &&
        targetAbs.endsWith('.md') &&
        existsSync(targetAbs) &&
        statSync(targetAbs).isFile()
      ) {
        const info = sectionLabelsOf(targetAbs)
        for (const sm of m[3].matchAll(/「([^」]+)」/g)) {
          if (!matchesSectionLabel(info, sm[1]))
            add(
              'error',
              'section-title-missing',
              fileLabel,
              i + 1,
              `节名指针 ${m[0]}：目标文件无标题或列表项「${sm[1]}」`,
            )
        }
      }
    }
  })
}
for (const abs of activeDocs) scanCrossRefs(abs, relOf(abs))
const ROOT_DOC_FILES = (RULES.rootDocFiles ?? ['README.md', 'AGENTS.md', 'CONSTRAINTS.md']).map(
  (f) => join(REPO_ROOT, f),
)
for (const abs of ROOT_DOC_FILES) {
  if (!existsSync(abs)) continue
  scanCrossRefs(abs, relative(REPO_ROOT, abs).replaceAll('\\', '/'))
}

// SPEC 可达性：分册必须被最长前缀母索引链接，顶层 SPEC 必须被 CAPABILITY-MAP 直接链接。
const specDir = join(ROOT, 'specs')
const capMapAbs = join(ROOT, 'architecture', 'CAPABILITY-MAP.md')
if (existsSync(specDir) && existsSync(capMapAbs)) {
  const linksFrom = (abs) =>
    new Set(
      [...readFileSync(abs, 'utf8').matchAll(/\]\(([^)\s#]+)(?:#[^)]*)?\)/g)]
        .map((m) => resolve(dirname(abs), decodeURIComponent(m[1])))
        .filter((p) => p.endsWith('.md')),
    )
  const mapLinks = linksFrom(capMapAbs)
  const specNames = readdirSync(specDir).filter((n) => n.endsWith('.md'))
  const motherLinksCache = new Map()
  for (const name of specNames) {
    if (ARCHIVE_DIR.test(relOf(join(specDir, name)))) continue
    const abs = join(specDir, name)
    const raw = readFileSync(abs, 'utf8')
    if (/^status:\s*archived\s*$/m.test(raw.slice(0, raw.indexOf('\n---') + 5))) continue
    const mother = specNames
      .filter((m) => m !== name && name.startsWith(`${m.slice(0, -3)}-`))
      .sort((a, b) => b.length - a.length)[0]
    let ok
    if (mother) {
      const mAbs = join(specDir, mother)
      if (!motherLinksCache.has(mAbs)) motherLinksCache.set(mAbs, linksFrom(mAbs))
      ok = motherLinksCache.get(mAbs).has(abs)
    } else {
      ok = mapLinks.has(abs)
    }
    if (!ok)
      add(
        'error',
        'spec-unlisted',
        relOf(abs),
        1,
        mother
          ? `分册未被母索引 ${mother} 链接，或应改用不以前缀开头的名字`
          : '顶层 SPEC 未被 CAPABILITY-MAP.md 模块表链接（跨模块特性也请登记到 CAPABILITY-MAP）',
      )
  }
}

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
process.exitCode = findings.length > 0 ? 1 : 0
