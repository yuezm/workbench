#!/usr/bin/env node
/**
 * 把 verify 的 report.md 渲染成可直接在浏览器打开、可播放本地录屏的 report.html。
 * 只覆盖 verify 报告用到的 Markdown 子集与内嵌 HTML（details / summary / video）。
 */
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const escapeCode = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
const escapeText = (s) =>
  String(s).replace(/&(?!#?\w+;)/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
const escapeAttr = (s) => String(s).replace(/&(?!#?\w+;)/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;')

export function renderInline(source) {
  const codes = []
  let text = String(source).replace(/`([^`]+)`/g, (_, code) => {
    codes.push(`<code>${escapeCode(code)}</code>`)
    return `\u0000${codes.length - 1}\u0000`
  })
  text = escapeText(text)
  text = text.replace(/!\[([^\]]*)\]\(([^)\s]+)\)/g, (_, alt, src) =>
    `<img src="${escapeAttr(src)}" alt="${escapeAttr(alt)}" loading="lazy">`)
  text = text.replace(/\[([^\]]+)\]\(([^)\s]+)\)/g, (_, label, href) =>
    `<a href="${escapeAttr(href)}">${label}</a>`)
  text = text.replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>')
  text = text.replace(/(^|[^*])\*([^*\n]+)\*(?!\*)/g, '$1<em>$2</em>')
  return text.replace(/\u0000(\d+)\u0000/g, (_, index) => codes[Number(index)])
}

const isTableSeparator = (line) =>
  /^\s*\|?\s*:?-{3,}:?\s*(?:\|\s*:?-{3,}:?\s*)+\|?\s*$/.test(line || '')
const isTableStart = (line, next) => line.includes('|') && isTableSeparator(next)
const listMatch = (line) => line.match(/^\s*([-*+]|\d+\.)\s+(.*)$/)
const isRawBlock = (line) => /^<(?:details\b|summary\b|\/details>|\/summary>|video\b|\/video>|source\b)/i.test(line)
const isBlockStart = (line, next) =>
  !line.trim() ||
  /^(#{1,6})\s+/.test(line) ||
  /^```/.test(line) ||
  /^\s*>/.test(line) ||
  isRawBlock(line.trim()) ||
  isTableStart(line, next) ||
  /^\s*([-*+]|\d+\.)\s+/.test(line) ||
  /^\s*---+\s*$/.test(line)

function splitTableRow(line) {
  let text = line.trim()
  if (text.startsWith('|')) text = text.slice(1)
  if (text.endsWith('|')) text = text.slice(0, -1)
  return text.split('|').map((cell) => cell.trim())
}

export function markdownToHtml(markdown) {
  const lines = String(markdown).replace(/\r\n?/g, '\n').split('\n')
  const out = []
  let i = 0

  while (i < lines.length) {
    const line = lines[i]
    const trimmed = line.trim()
    if (!trimmed) {
      i += 1
      continue
    }

    if (trimmed.startsWith('```')) {
      const lang = trimmed.slice(3).trim().replace(/[^\w-]/g, '')
      const body = []
      i += 1
      while (i < lines.length && !lines[i].trim().startsWith('```')) body.push(lines[i++])
      if (i < lines.length) i += 1
      out.push(`<pre><code${lang ? ` class="language-${lang}"` : ''}>${escapeCode(body.join('\n'))}</code></pre>`)
      continue
    }

    if (/^<video\b/i.test(trimmed)) {
      const block = [line]
      i += 1
      while (i < lines.length) {
        block.push(lines[i])
        if (/<\/video>/i.test(lines[i])) {
          i += 1
          break
        }
        i += 1
      }
      out.push(block.join('\n'))
      continue
    }

    if (isRawBlock(trimmed)) {
      out.push(trimmed)
      i += 1
      continue
    }

    const heading = line.match(/^(#{1,6})\s+(.+)$/)
    if (heading) {
      const level = heading[1].length
      out.push(`<h${level}>${renderInline(heading[2])}</h${level}>`)
      i += 1
      continue
    }

    if (/^\s*---+\s*$/.test(line)) {
      out.push('<hr>')
      i += 1
      continue
    }

    if (/^\s*>/.test(line)) {
      const paragraphs = []
      let current = []
      const flush = () => {
        if (!current.length) return
        paragraphs.push(`<p>${current.map((item, index) => renderInline(item.text.trimEnd()) + (item.hard && index < current.length - 1 ? '<br>' : '')).join('\n')}</p>`)
        current = []
      }
      while (i < lines.length && /^\s*>/.test(lines[i])) {
        const inner = lines[i].replace(/^\s*>\s?/, '')
        if (!inner.trim()) flush()
        else current.push({ text: inner, hard: /\s{2,}$/.test(inner) })
        i += 1
      }
      flush()
      out.push(`<blockquote>${paragraphs.join('')}</blockquote>`)
      continue
    }

    if (isTableStart(line, lines[i + 1])) {
      const header = splitTableRow(line)
      i += 2
      const rows = []
      while (i < lines.length && lines[i].trim() && lines[i].includes('|')) rows.push(splitTableRow(lines[i++]))
      out.push(
        '<div class="table-wrap"><table><thead><tr>' +
          header.map((cell) => `<th>${renderInline(cell)}</th>`).join('') +
          '</tr></thead><tbody>' +
          rows.map((row) => `<tr>${row.map((cell) => `<td>${renderInline(cell)}</td>`).join('')}</tr>`).join('') +
          '</tbody></table></div>',
      )
      continue
    }

    const firstList = listMatch(line)
    if (firstList) {
      const ordered = /^\d+\.$/.test(firstList[1])
      const tag = ordered ? 'ol' : 'ul'
      const items = []
      while (i < lines.length) {
        const item = listMatch(lines[i])
        if (!item || /^\d+\.$/.test(item[1]) !== ordered) break
        let text = item[2]
        i += 1
        while (i < lines.length && lines[i].trim() && /^\s{2,}/.test(lines[i]) && !listMatch(lines[i])) {
          text += ` ${lines[i].trim()}`
          i += 1
        }
        items.push(`<li>${renderInline(text)}</li>`)
      }
      out.push(`<${tag}>${items.join('')}</${tag}>`)
      continue
    }

    const paragraph = []
    while (i < lines.length && (paragraph.length === 0 || !isBlockStart(lines[i], lines[i + 1]))) {
      if (!lines[i].trim()) break
      paragraph.push(lines[i].trim())
      i += 1
    }
    out.push(`<p>${paragraph.map((part) => renderInline(part)).join('<br>')}</p>`)
  }

  return out.join('\n')
}

const STYLE = `
:root{color-scheme:light;--bg:#f5f6fa;--card:#fff;--text:#1f2937;--muted:#64748b;--line:#e2e8f0;--accent:#2563eb;--code:#f1f5f9}
*{box-sizing:border-box}
html{scroll-behavior:smooth}
body{margin:0;background:var(--bg);color:var(--text);font:15px/1.7 -apple-system,BlinkMacSystemFont,"Segoe UI","Microsoft YaHei",sans-serif}
main{max-width:1180px;margin:0 auto;padding:32px 24px 64px}
h1{font-size:30px;line-height:1.3;margin:0 0 16px}
h2{margin:36px 0 14px;padding-bottom:8px;border-bottom:1px solid var(--line);font-size:22px}
h3{margin:28px 0 12px;font-size:18px}
p{margin:10px 0}
a{color:var(--accent);text-decoration:none}a:hover{text-decoration:underline}
blockquote{margin:0 0 22px;padding:16px 20px;background:#eff6ff;border:1px solid #bfdbfe;border-left:4px solid var(--accent);border-radius:10px}
blockquote p{margin:4px 0}
code{font-family:"Cascadia Code",Consolas,monospace;font-size:.9em;background:var(--code);padding:2px 5px;border-radius:4px}
pre{background:#0f172a;color:#e2e8f0;padding:16px;border-radius:10px;overflow:auto}
pre code{background:transparent;padding:0;color:inherit}
.table-wrap{overflow-x:auto;margin:12px 0 20px}
table{border-collapse:collapse;width:100%;background:#fff}
th,td{border:1px solid var(--line);padding:9px 12px;text-align:left;vertical-align:top}
th{background:#f1f5f9;font-weight:600}
tr:nth-child(even) td{background:#fafbfc}
ul,ol{padding-left:24px;margin:10px 0}
li{margin:6px 0}
details{margin:12px 0;background:#fff;border:1px solid var(--line);border-radius:10px;overflow:hidden}
summary{cursor:pointer;padding:12px 16px;font-weight:500;list-style-position:inside}
summary:hover{background:#f8fafc}
details[open]>summary{border-bottom:1px solid var(--line)}
details>*:not(summary){margin-left:16px;margin-right:16px}
details>*:last-child{margin-bottom:14px}
img{display:block;max-width:100%;height:auto;border:1px solid var(--line);border-radius:8px;margin:12px 0;background:#fff}
video{display:block;width:min(100%,720px);height:auto;aspect-ratio:16/9;background:#000;border-radius:10px;margin:12px 0;box-shadow:0 6px 20px rgba(15,23,42,.14)}
hr{border:0;border-top:1px solid var(--line);margin:28px 0}
@media(max-width:720px){main{padding:20px 14px 48px}h1{font-size:24px}}
@media print{body{background:#fff}main{max-width:none}details{break-inside:avoid}video{display:none}}
`.trim()

export function renderReport(markdown) {
  const heading = String(markdown).match(/^#\s+(.+)$/m)
  const title = heading ? heading[1].replace(/[`*_]/g, '') : 'verify 报告'
  return [
    '<!doctype html>',
    '<html lang="zh-CN">',
    '<head>',
    '<meta charset="utf-8">',
    '<meta name="viewport" content="width=device-width, initial-scale=1">',
    `<title>${escapeText(title)}</title>`,
    `<style>\n${STYLE}\n</style>`,
    '</head>',
    '<body>',
    '<main>',
    '<!-- 由 report-html.mjs 从 report.md 生成；修改内容请改 Markdown 后重跑脚本。 -->',
    markdownToHtml(markdown),
    '</main>',
    '</body>',
    '</html>',
    '',
  ].join('\n')
}

function main() {
  const arg = process.argv[2]
  if (!arg) {
    console.error('用法: node .agents/skills/verify/scripts/report-html.mjs <report.md|RUN_DIR>')
    process.exit(2)
  }
  let input = path.resolve(arg)
  if (fs.existsSync(input) && fs.statSync(input).isDirectory()) input = path.join(input, 'report.md')
  if (!fs.existsSync(input)) {
    console.error(`找不到报告: ${input}`)
    process.exit(1)
  }
  const output = input.replace(/\.md$/i, '.html')
  if (output === input) {
    console.error(`输入必须是 .md 文件: ${input}`)
    process.exit(1)
  }
  const html = renderReport(fs.readFileSync(input, 'utf8'))
  fs.writeFileSync(output, html, 'utf8')
  console.log(`wrote ${output} (${Buffer.byteLength(html)} bytes)`)
}

const invokedDirectly =
  process.argv[1] &&
  path.resolve(process.argv[1]).toLowerCase() === path.resolve(fileURLToPath(import.meta.url)).toLowerCase()
if (invokedDirectly) main()
