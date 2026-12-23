#!/usr/bin/env node
// check-ui-rules.mjs — 守护 shadcn/ui 基线 + 项目覆盖层编码规则（docs/rules/RULE-ui.md，契约见 docs/specs/SPEC-ui.md）。
// 覆盖层（docs/specs/SPEC-ui.md）：
//   6. 前景对比度下限：foreground≥12 / muted-foreground≥8 / faint-foreground≥4.5 /
//      brand≥4.5（对 card 与 muted 两个底色；light / dark 两套主题分别校验）
//   7. 表单校验静默失败守卫：`if (!x.trim()) return` 这类「点了没反应」
//   8. 文字按钮静止态可辨认：`ghost` 只能在图标按钮或自带边界（border）的按钮上用，
//      文字型行内操作走 `quiet` / `quiet-destructive`；`ghost` / `ghost-destructive` 只给纯图标或自带边界的文字按钮（docs/rules/RULE-ui.md「可点性」）
import { readdirSync, readFileSync, statSync } from 'node:fs'
import { join, relative } from 'node:path'

const ROOT = process.cwd()
const RENDERER = join(ROOT, 'packages', 'client')
const WEB = join(ROOT, 'apps', 'web')
const CSS = join(RENDERER, 'shell', 'src', 'styles', 'global.css')

const findings = []
const flag = (rule, file, detail) => findings.push({ rule, file, detail })

const walk = (dir, out = []) => {
  for (const entry of readdirSync(dir)) {
    // workspace 包在 apps/web/node_modules 下有软链，扫进去会把同一份源码算两次
    if (entry === 'node_modules') continue
    const path = join(dir, entry)
    if (statSync(path).isDirectory()) walk(path, out)
    else if (/\.(tsx|ts)$/.test(path)) out.push(path)
  }
  return out
}
const rel = (p) => relative(ROOT, p).replace(/\\/g, '/')

const css = readFileSync(CSS, 'utf8')

const palette = new Set((css.match(/#[0-9a-fA-F]{6}\b/g) ?? []).map((h) => h.toLowerCase()))
if (palette.size === 0) flag('palette-missing', rel(CSS), '没有解析到任何 #rrggbb token')

const tokenOf = (name) => {
  const m = css.match(new RegExp(`--${name}:\\s*([^;]+);`))
  return m ? m[1].trim() : null
}

const topLevelRules = (source) => {
  const rules = []
  let start = 0
  let i = 0
  while (i < source.length) {
    const ch = source[i]
    if (ch === '{') {
      const selector = source.slice(start, i)
      let depth = 0
      let j = i
      for (; j < source.length; j++) {
        if (source[j] === '{') depth++
        else if (source[j] === '}') {
          depth--
          if (depth === 0) break
        }
      }
      rules.push({ selector, body: source.slice(i + 1, j) })
      i = j + 1
      start = i
      continue
    }
    if (ch === '}') {
      i++
      start = i
      continue
    }
    if (ch === ';') {
      i++
      start = i
      continue
    }
    i++
  }
  return rules
}

const selectorList = (selector) =>
  selector
    .split(',')
    .map((part) => part.trim())
    .filter((part) => part.length > 0)

const tokenIn = (body, name) => {
  const m = body.match(new RegExp(`--${name}:\\s*([^;]+);`))
  return m ? m[1].trim() : null
}

// 解析前先剥掉注释，免得注释里的花括号把配对算歪
const rules = topLevelRules(css.replace(/\/\*[\s\S]*?\*\//g, ''))

/** 两套主题语义名同而值不同，对比度必须分别校验。 */
const themeBodies = (() => {
  const lightRule = rules.find((rule) => selectorList(rule.selector).includes(':root'))
  const lightSelectors = lightRule ? selectorList(lightRule.selector) : []
  const darkRule = rules.find(
    (rule) =>
      selectorList(rule.selector).length === 1 && selectorList(rule.selector)[0] === '.dark',
  )
  return {
    // 亮色块必须同时挂 `:root` 与 `.light`：少了 `.light` 时 class 切换不到亮色
    light:
      lightSelectors.includes(':root') && lightSelectors.includes('.light')
        ? (lightRule?.body ?? null)
        : null,
    dark: darkRule?.body ?? null,
  }
})()

// 刻度由 Tailwind 从 --radius 派生，不再单档手写。
const radiusRaw = tokenOf('radius')
if (radiusRaw === null) {
  flag('radius-token-missing', rel(CSS), '--radius')
} else {
  const radiusPx = Number.parseFloat(radiusRaw) * (radiusRaw.includes('rem') ? 16 : 1)
  if (!Number.isNaN(radiusPx) && radiusPx > 8) {
    flag('radius-too-large', rel(CSS), `--radius=${radiusRaw} > 8px`)
  }
}

const hexToRgb = (hex) => [1, 3, 5].map((i) => Number.parseInt(hex.slice(i, i + 2), 16) / 255)
const linear = (c) => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4)
const luminance = (hex) => {
  const [r, g, b] = hexToRgb(hex).map(linear)
  return 0.2126 * r + 0.7152 * g + 0.0722 * b
}
const contrast = (a, b) => {
  const [x, y] = [luminance(a), luminance(b)].sort((m, n) => n - m)
  return (x + 0.05) / (y + 0.05)
}

const surfaces = ['card', 'muted']
const foreground = [
  { token: 'foreground', min: 12 },
  { token: 'muted-foreground', min: 8 },
  { token: 'faint-foreground', min: 4.5 },
  { token: 'brand', min: 4.5 },
]
for (const [theme, body] of [
  ['light', themeBodies.light],
  ['dark', themeBodies.dark],
]) {
  if (body === null) {
    flag('theme-block-missing', rel(CSS), `${theme} 主题块缺失`)
    continue
  }
  for (const { token, min } of foreground) {
    const fg = tokenIn(body, token)
    if (fg === null || !/^#[0-9a-fA-F]{6}$/.test(fg)) {
      flag('foreground-token-missing', rel(CSS), `--${token} (${theme})`)
      continue
    }
    for (const surface of surfaces) {
      const bg = tokenIn(body, surface)
      if (bg === null) {
        flag('surface-token-missing', rel(CSS), `--${surface} (${theme})`)
        continue
      }
      const ratio = contrast(fg, bg)
      if (ratio < min) {
        flag(
          'contrast-too-low',
          rel(CSS),
          `--${token} on --${surface} (${theme}) = ${ratio.toFixed(2)}:1 < ${min}:1`,
        )
      }
    }
  }
}

/** 调色板外的 Tailwind 内置色（shadcn 只用语义 token + white/black） */
const BUILTIN_COLOR =
  /\b(?:text|bg|border|ring|ring-offset|from|to|via|fill|stroke|outline|divide|accent|placeholder|caret|decoration)-(?:slate|gray|zinc|neutral|stone|red|orange|amber|yellow|lime|green|emerald|teal|cyan|sky|blue|indigo|violet|purple|fuchsia|pink|rose)(?:-\d{2,3})?\b/

/** 静默校验（docs/rules/RULE-ui.md「表单校验与错误反馈」）：`if (!title.trim()) return` 让点击毫无反馈，禁止 */
const SILENT_GUARD = /if\s*\(\s*![^)]*\.trim\(\)\s*\)\s*return\b/

const TYPE_EXEMPT = new Set([])
const ARBITRARY_SIZE = /\btext-\[[0-9.]+px\]/
const BOLD_WEIGHT = /\bfont-(?:bold|extrabold|black)\b/

/** 任意圆角只允许 ≤4px 或 inherit：上游 shadcn 仅用 4px、2px 与 inherit，再大就脱离刻度。 */
const ARBITRARY_RADIUS = /\brounded-\[([^\]]+)\]/g

// 旧语义类名失效时 build 与 lint 都不报错，须将颜色位置的名字与 global.css 的 --color-* 白名单比对。
const COLOR_SLOT = [
  'bg',
  'ring',
  'fill',
  'stroke',
  'outline',
  'from',
  'to',
  'via',
  'divide',
  'decoration',
  'caret',
  'accent',
  'shadow',
  'text',
  'border',
]
/** Tailwind 自带色与中性色：不是语义 token，由 off-palette-utility 另行拦截 */
const BUILTIN_TOKENS = new Set([
  'slate',
  'gray',
  'zinc',
  'neutral',
  'stone',
  'red',
  'orange',
  'amber',
  'yellow',
  'lime',
  'green',
  'emerald',
  'teal',
  'cyan',
  'sky',
  'blue',
  'indigo',
  'violet',
  'purple',
  'fuchsia',
  'pink',
  'rose',
  'white',
  'black',
  'transparent',
  'current',
  'inherit',
])
const NON_COLOR_NAMES = new Set([
  // 字号档位
  'xs',
  'sm',
  'base',
  'lg',
  'xl',
  '2xl',
  '3xl',
  '4xl',
  '9xl',
  // 阴影尺寸档位（shadow-md / shadow-2xs …）
  '2xs',
  'md',
  'inner',
  // 文本对齐
  'left',
  'center',
  'right',
  'justify',
  'start',
  'end',
  // 描边方向 / 样式 / 宽度
  't',
  'r',
  'b',
  'l',
  'x',
  'y',
  's',
  'e',
  'inline',
  'block',
  'collapse',
  'dashed',
  'dotted',
  'double',
  'hidden',
  'none',
  'solid',
  'y-reverse',
  // 描边与环的宽度修饰（border-2 / ring-4）
  '0',
  '1',
  '2',
  '3',
  '4',
  '8',
  // 分隔线方向
  'y',
  'reverse',
  // 阴影/环偏移与其它非颜色修饰
  'reverse',
  'offset',
  // 文本样式
  'ellipsis',
  'clip',
  'nowrap',
  'balance',
  'pretty',
  // outline 样式
  'outline-none',
  'outline',
  'solid',
  'dashed',
  'dotted',
  'double',
  // 背景定位
  'fixed',
  'local',
  'scroll',
  'clip-border',
  'clip-padding',
  'clip-content',
  'clip-text',
  // 渐变方向（Tailwind v4 仍用 gradient-to-*）
  'gradient-to-b',
  'gradient-to-t',
  'gradient-to-l',
  'gradient-to-r',
  'gradient-to-tl',
  'gradient-to-tr',
  'gradient-to-bl',
  'gradient-to-br',
  'linear-to-b',
  'linear-to-t',
  'linear-to-l',
  'linear-to-r',
  'linear-to-tl',
  'linear-to-tr',
  'linear-to-bl',
  'linear-to-br',
  // CSS 属性名（出现在 transition-[…] 之类任意值里）
  'dashoffset',
  'opacity',
  'transform',
  'color',
  'background',
  'border-color',
  'fill',
  'stroke',
  'width',
  'height',
  'scale',
  'rotate',
  'translate',
  'blur',
])

const definedColorTokens = new Set()
for (const m of css.matchAll(/--color-([a-z0-9-]+)\s*:/g)) definedColorTokens.add(m[1])

const orphanTokensIn = (line) => {
  const found = []
  // 注释行里的说明文字不是类名
  if (/^\s*(\/\/|\*|\/\*)/.test(line)) return found
  for (const prefix of COLOR_SLOT) {
    // 位置前缀边界：前面不能是字母或 -（避免把 `hover:text-` 里的 hover 当前缀）
    const re = new RegExp(
      `(?<![a-z0-9-])${prefix}-([a-z][a-z0-9]*(?:-[a-z0-9]+)*)(?![a-z0-9-])`,
      'g',
    )
    for (const m of line.matchAll(re)) {
      const name = m[1]
      // CSS 变量引用（--radix-select-content-available-height 之类）不是类名
      if (name.startsWith('-')) continue
      if (BUILTIN_TOKENS.has(name)) continue
      if (NON_COLOR_NAMES.has(name)) continue
      const parts = name.split('-')
      if (parts.some((p) => definedColorTokens.has(p))) continue
      if (definedColorTokens.has(name) || definedColorTokens.has(parts[parts.length - 1])) continue
      if (parts.every((p) => /^\d+$/.test(p) || NON_COLOR_NAMES.has(p))) continue
      found.push(m[0])
    }
  }
  return found
}

/** 粗粒度配对即可：JSX 里 Button 不会嵌套，但需跳过引号内的 > 与自闭合标签。 */
const buttonBlocks = (source) => {
  const blocks = []
  for (const opening of source.matchAll(/<Button\b/g)) {
    const start = opening.index
    let i = start + opening[0].length
    let quote = null
    let tagEnd = -1
    for (; i < source.length; i += 1) {
      const ch = source[i]
      if (quote !== null) {
        if (ch === '\\') i += 1
        else if (ch === quote) quote = null
        continue
      }
      if (ch === '"' || ch === "'" || ch === '`') quote = ch
      else if (ch === '>') {
        tagEnd = i
        break
      }
    }
    if (tagEnd === -1) continue
    const selfClosing = source.slice(start, tagEnd).trimEnd().endsWith('/')
    const close = selfClosing ? tagEnd : source.indexOf('</Button>', tagEnd)
    const end = selfClosing ? tagEnd + 1 : close === -1 ? source.length : close + '</Button>'.length
    blocks.push({ start, end, text: source.slice(start, end) })
  }
  return blocks
}

/** 图标按钮或自带可见边界的按钮：透明 ghost 两种变体只在这两种用法上合法 */
const GHOST_OK = /<svg|Icon\b|size="icon|border/

for (const file of [...walk(RENDERER), ...walk(WEB)]) {
  const path = rel(file)
  const exempt = TYPE_EXEMPT.has(path)
  const source = readFileSync(file, 'utf8')
  const lineAt = (offset) => source.slice(0, offset).split('\n').length
  for (const block of buttonBlocks(source)) {
    if (
      !block.text.includes('variant="ghost"') &&
      !block.text.includes('variant="ghost-destructive"')
    ) {
      continue
    }
    if (GHOST_OK.test(block.text)) continue
    const text = block.text
      .replace(/<[^>]*>/g, ' ')
      .replace(/\s+/g, ' ')
      .trim()
      .slice(0, 40)
    flag(
      'invisible-text-button',
      path,
      `L${lineAt(block.start)}: 文字按钮「${text}」用 ghost 没有静止态边界`,
    )
  }
  source.split('\n').forEach((line, index) => {
    const at = `L${index + 1}: ${line.trim().slice(0, 100)}`
    if (/\brounded-(3xl|4xl)\b/.test(line)) flag('radius-out-of-scale', path, at)
    for (const m of line.matchAll(ARBITRARY_RADIUS)) {
      const value = m[1]
      const px = Number.parseFloat(value)
      if (value !== 'inherit' && (Number.isNaN(px) || px > 4)) {
        flag('radius-out-of-scale', path, at)
      }
    }
    if (line.includes('backdrop-blur')) flag('heavy-glass', path, at)
    for (const hex of line.match(/#[0-9a-fA-F]{3,8}\b/g) ?? []) {
      if (!palette.has(hex.toLowerCase())) flag('off-palette-color', path, `${at} ${hex}`)
    }
    if (BUILTIN_COLOR.test(line)) flag('off-palette-utility', path, at)
    if (!exempt && ARBITRARY_SIZE.test(line)) flag('type-arbitrary-size', path, at)
    if (BOLD_WEIGHT.test(line)) flag('type-heavy-weight', path, at)
    if (SILENT_GUARD.test(line)) flag('silent-validation-guard', path, at)
    for (const util of orphanTokensIn(line)) {
      flag('orphan-token-utility', path, `${at} ${util}`)
    }
  })
}

if (findings.length === 0) {
  console.log('check-ui-rules: clean')
  process.exit(0)
}
console.error(`check-ui-rules: ${findings.length} 处违反 UI 编码规则：`)
for (const f of findings) console.error(`  [${f.rule}] ${f.file}: ${f.detail}`)
console.error('\n规则见 docs/rules/RULE-ui.md；改样式，不改规则。')
process.exit(1)
