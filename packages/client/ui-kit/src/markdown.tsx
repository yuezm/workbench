import { Fragment, useMemo, type ReactElement } from 'react'
import { cn } from './cn'

type Block =
  | { kind: 'heading'; level: number; text: string }
  | { kind: 'paragraph'; text: string }
  | { kind: 'list'; ordered: boolean; items: string[] }
  | { kind: 'code'; text: string }
  | { kind: 'quote'; text: string }
  | { kind: 'table'; headers: string[]; rows: string[][] }
  | { kind: 'hr' }

const HEADING_TAGS = ['h1', 'h2', 'h3', 'h4', 'h5', 'h6'] as const
const HEADING_CLASS = [
  'text-base font-medium',
  'text-base font-medium',
  'text-sm font-medium',
  'text-sm font-medium',
  'text-sm font-medium',
  'text-sm font-medium',
]
const MAX_SOURCE_LENGTH = 100_000
const FENCE = /^```/
const HEADING = /^(#{1,6})\s+(.*)$/
const HORIZONTAL_RULE = /^(-{3,}|\*{3,})\s*$/
const UNORDERED = /^\s*[-*]\s+(.*)$/
const ORDERED = /^\s*\d+\.\s+(.*)$/
const QUOTE = /^>\s?(.*)$/
const BLOCK_START = /^\s*(?:```|#{1,6}\s|[-*]\s|\d+\.\s|>|[-*]{3,}\s*$)/

function splitRow(line: string): string[] {
  const trimmed = line.trim()
  const body = trimmed.startsWith('|') ? trimmed.slice(1) : trimmed
  const cells = body.endsWith('|') ? body.slice(0, -1) : body
  return cells.split('|').map((cell) => cell.trim())
}

function isSeparatorRow(line: string): boolean {
  if (!line.includes('|')) return false
  return splitRow(line).every((cell) => /^:?-{3,}:?$/.test(cell))
}

function parseMarkdown(source: string): Block[] {
  const lines = source.replace(/\r\n?/g, '\n').split('\n')
  const blocks: Block[] = []
  let i = 0

  const collect = (pattern: RegExp): string[] => {
    const items: string[] = []
    while (i < lines.length) {
      const match = pattern.exec(lines[i])
      if (match === null) break
      items.push(match[1])
      i += 1
    }
    return items
  }

  while (i < lines.length) {
    const line = lines[i]
    if (line.trim() === '') {
      i += 1
      continue
    }

    if (FENCE.test(line)) {
      i += 1
      const code: string[] = []
      while (i < lines.length && !FENCE.test(lines[i])) {
        code.push(lines[i])
        i += 1
      }
      if (i < lines.length) i += 1
      blocks.push({ kind: 'code', text: code.join('\n') })
      continue
    }

    const heading = HEADING.exec(line)
    if (heading !== null) {
      blocks.push({ kind: 'heading', level: heading[1].length, text: heading[2] })
      i += 1
      continue
    }

    if (HORIZONTAL_RULE.test(line)) {
      blocks.push({ kind: 'hr' })
      i += 1
      continue
    }

    if (line.includes('|') && i + 1 < lines.length && isSeparatorRow(lines[i + 1])) {
      const headers = splitRow(line)
      i += 2
      const rows: string[][] = []
      while (i < lines.length && lines[i].includes('|')) {
        rows.push(splitRow(lines[i]))
        i += 1
      }
      blocks.push({ kind: 'table', headers, rows })
      continue
    }

    if (QUOTE.test(line)) {
      const quoted = collect(QUOTE)
      blocks.push({ kind: 'quote', text: quoted.join('\n') })
      continue
    }

    if (UNORDERED.test(line)) {
      const items = collect(UNORDERED)
      blocks.push({ kind: 'list', ordered: false, items })
      continue
    }

    if (ORDERED.test(line)) {
      const items = collect(ORDERED)
      blocks.push({ kind: 'list', ordered: true, items })
      continue
    }

    const paragraph: string[] = [line]
    i += 1
    while (i < lines.length) {
      const next = lines[i]
      if (next.trim() === '' || BLOCK_START.test(next)) break
      paragraph.push(next)
      i += 1
    }
    blocks.push({ kind: 'paragraph', text: paragraph.join('\n') })
  }

  return blocks
}

type InlineToken =
  | { kind: 'text'; text: string }
  | { kind: 'code'; text: string }
  | { kind: 'strong'; tokens: InlineToken[] }
  | { kind: 'em'; text: string }
  | { kind: 'link'; label: string; url: string }

function tokenizeInline(text: string): InlineToken[] {
  const tokens: InlineToken[] = []
  let plain = ''
  let skipBracketUntil = -1
  const flush = (): void => {
    if (plain !== '') {
      tokens.push({ kind: 'text', text: plain })
      plain = ''
    }
  }
  let i = 0
  while (i < text.length) {
    const ch = text[i]
    if (ch === '`') {
      const end = text.indexOf('`', i + 1)
      if (end > i + 1) {
        flush()
        tokens.push({ kind: 'code', text: text.slice(i + 1, end) })
        i = end + 1
        continue
      }
    } else if (ch === '*') {
      if (text[i + 1] === '*') {
        const end = text.indexOf('**', i + 2)
        if (end > i + 2) {
          flush()
          tokens.push({ kind: 'strong', tokens: tokenizeInline(text.slice(i + 2, end)) })
          i = end + 2
          continue
        }
        plain += '**'
        i += 2
        continue
      } else {
        const end = text.indexOf('*', i + 1)
        if (end > i + 1) {
          flush()
          tokens.push({ kind: 'em', text: text.slice(i + 1, end) })
          i = end + 1
          continue
        }
      }
    } else if (ch === '[') {
      if (i > skipBracketUntil) {
        const close = text.indexOf(']', i + 1)
        if (close === -1) {
          plain += text.slice(i)
          break
        }
        if (text[close + 1] !== '(') {
          skipBracketUntil = close
        } else {
          const paren = text.indexOf(')', close + 2)
          if (paren === -1) {
            skipBracketUntil = text.length
          } else if (paren > close + 2) {
            flush()
            tokens.push({
              kind: 'link',
              label: text.slice(i + 1, close),
              url: text.slice(close + 2, paren),
            })
            i = paren + 1
            continue
          }
        }
      }
    }
    plain += ch
    i += 1
  }
  flush()
  return tokens
}

function renderInlineTokens(tokens: InlineToken[]): ReactElement {
  return (
    <>
      {tokens.map((token, index) => {
        switch (token.kind) {
          case 'code':
            return (
              <code key={index} className="rounded-sm bg-muted px-1 py-0.5 font-mono text-xs">
                {token.text}
              </code>
            )
          case 'strong':
            return (
              <strong key={index} className="font-medium text-foreground">
                {renderInlineTokens(token.tokens)}
              </strong>
            )
          case 'em':
            return <em key={index}>{token.text}</em>
          case 'link':
            if (/^https?:\/\//i.test(token.url)) {
              return (
                <a
                  key={index}
                  href={token.url}
                  target="_blank"
                  rel="noreferrer noopener"
                  className="text-brand underline"
                >
                  {token.label}
                </a>
              )
            }
            return <span key={index}>{token.label}</span>
          case 'text':
            return <Fragment key={index}>{token.text}</Fragment>
        }
      })}
    </>
  )
}

function InlineMarkdown({ text }: { text: string }): ReactElement {
  return renderInlineTokens(tokenizeInline(text))
}

function renderBlock(block: Block, index: number): ReactElement {
  switch (block.kind) {
    case 'heading': {
      const Tag = HEADING_TAGS[block.level - 1]
      return (
        <Tag key={index} className={HEADING_CLASS[block.level - 1]}>
          <InlineMarkdown text={block.text} />
        </Tag>
      )
    }
    case 'paragraph':
      return (
        <p key={index} className="whitespace-pre-wrap">
          <InlineMarkdown text={block.text} />
        </p>
      )
    case 'list': {
      const Tag = block.ordered ? 'ol' : 'ul'
      return (
        <Tag
          key={index}
          className={cn(
            'my-1 flex flex-col gap-1 pl-5',
            block.ordered ? 'list-decimal' : 'list-disc',
          )}
        >
          {block.items.map((item, itemIndex) => (
            <li key={itemIndex}>
              <InlineMarkdown text={item} />
            </li>
          ))}
        </Tag>
      )
    }
    case 'code':
      return (
        <pre
          key={index}
          className="overflow-x-auto rounded-md bg-muted p-2.5 text-xs whitespace-pre-wrap"
        >
          <code>{block.text}</code>
        </pre>
      )
    case 'quote':
      return (
        <blockquote
          key={index}
          className="border-l-2 border-border pl-3 whitespace-pre-wrap text-muted-foreground"
        >
          <InlineMarkdown text={block.text} />
        </blockquote>
      )
    case 'table':
      return (
        <div key={index} className="overflow-x-auto">
          <table className="w-full border-collapse text-left text-xs">
            <thead>
              <tr>
                {block.headers.map((header, headerIndex) => (
                  <th
                    key={headerIndex}
                    className="border border-border bg-muted px-2 py-1 font-medium"
                  >
                    <InlineMarkdown text={header} />
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {block.rows.map((row, rowIndex) => (
                <tr key={rowIndex}>
                  {block.headers.map((_, cellIndex) => (
                    <td key={cellIndex} className="border border-border px-2 py-1 align-top">
                      <InlineMarkdown text={row[cellIndex] ?? ''} />
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )
    case 'hr':
      return <hr key={index} className="border-border" />
  }
}

export interface MarkdownProps {
  source: string
  className?: string
}

export function Markdown({ source, className }: MarkdownProps): ReactElement | null {
  const blocks = useMemo(
    () => (source.length > MAX_SOURCE_LENGTH ? null : parseMarkdown(source)),
    [source],
  )
  if (blocks === null) {
    return (
      <div className={cn('text-sm break-words whitespace-pre-wrap text-foreground', className)}>
        {source}
      </div>
    )
  }
  if (blocks.length === 0) return null
  return (
    <div className={cn('flex flex-col gap-1.5 text-sm break-words text-foreground', className)}>
      {blocks.map(renderBlock)}
    </div>
  )
}
