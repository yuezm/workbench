#!/usr/bin/env node
/**
 * 阶段闸门 runner：按 scripts/gate/stages.mjs 的阶段定义并行执行闸门步骤。
 * 通过时每步只打一行；失败时把完整日志落盘，只在终端输出「重跑命令 + 关键报错行」。
 * 用法：node scripts/gate/run.mjs <阶段> [--list]
 */
import { spawn } from 'node:child_process'
import { mkdirSync, writeFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { STAGES } from './stages.mjs'

const root = process.cwd()
const argv = process.argv.slice(2)
const stages = Object.entries(STAGES)
const listOnly = argv.includes('--list')
const stage = argv.find((arg) => !arg.startsWith('-'))
const passthrough = argv.filter((arg) => arg !== stage && arg !== '--list')

function fail(message) {
  console.error(`[gate] ${message}`)
  process.exit(1)
}

if (listOnly) {
  const entries = stage === undefined ? stages : stages.filter(([name]) => name === stage)
  if (entries.length === 0) fail(`未知阶段：${stage}（可用：${stages.map(([n]) => n).join('、')}）`)
  for (const [name, steps] of entries) {
    console.log(`gate:${name}`)
    for (const step of steps) console.log(`  ${step}`)
  }
  process.exit(0)
}

if (stage === undefined) fail(`缺少阶段名（可用：${stages.map(([n]) => n).join('、')}）`)
const steps = STAGES[stage]
if (steps === undefined) fail(`未知阶段：${stage}（可用：${stages.map(([n]) => n).join('、')}）`)
if (passthrough.length > 0) {
  fail(`阶段 ${stage} 不接受额外参数；需要单维度参数请直接跑对应的 check:* 命令`)
}

const labelOf = (command) => {
  const parts = command.split(/\s+/)
  if (parts[0] === 'pnpm' && parts[1] === 'run' && parts[2] !== undefined) return parts[2]
  if (parts[0] === 'pnpm' && parts[1] !== undefined) return parts[1]
  return command.length <= 40 ? command : `${command.slice(0, 39)}…`
}

const ANSI = /\u001b\[[0-9;]*m/g
const NOISE = [
  /ExperimentalWarning: SQLite is an experimental feature/,
  /^\(Use `node --trace-warnings \.\.\.` to show where the warning was created\)$/,
]
/** 失败摘要里优先保留的可定位行；命中不足时回退到首尾截取。 */
const KEY_LINES = [
  /\berror\b/i,
  /\bError\b/,
  /TS\d{4,5}/,
  /\bFAIL\b/,
  /^\s*(?:×|✗|✘)/,
  /AssertionError|Expected|Received|expected|received/,
  /^\s*❯/,
  /\b(?:thresholds?|uncovered|coverage)\b/i,
  /\b(?:violations?|missing|failed|advisories?|vulnerabilit\w*)\b/i,
  /\.(?:[cm]?[jt]sx?|json|css|md|html|mjs)(?::\d+|\b.*\(\d+,\d+\))/,
  /(?:\u5931\u8d25|\u8d85\u51fa|\u4e0d\u4e00\u81f4|\u7f3a\u5c11|\u672a\u8986\u76d6)/,
]

const stripAnsi = (text) => text.replace(ANSI, '')
const cleanLines = (text) =>
  stripAnsi(text)
    .split(/\r?\n/)
    .map((line) => line.trimEnd())
    .filter((line) => !NOISE.some((pattern) => pattern.test(line)))

function summarize(text, max = 80) {
  const lines = cleanLines(text).filter((line) => line.trim() !== '')
  if (lines.length <= max) return lines.join('\n')
  const keyed = lines.filter((line) => KEY_LINES.some((pattern) => pattern.test(line)))
  if (keyed.length === 0) {
    const head = lines.slice(0, 20)
    const tail = lines.slice(-(max - 20 - 1))
    return [
      ...head,
      `… 省略 ${lines.length - head.length - tail.length} 行（完整日志见上）`,
      ...tail,
    ].join('\n')
  }
  if (keyed.length <= max) {
    return [
      ...keyed,
      `… 另有 ${lines.length - keyed.length} 行非关键输出省略（完整日志见上）`,
    ].join('\n')
  }
  return [...keyed.slice(0, max), `… 关键输出还有 ${keyed.length - max} 行（完整日志见上）`].join(
    '\n',
  )
}

function run(command) {
  return new Promise((done) => {
    const started = Date.now()
    const child = spawn(command, { cwd: root, shell: true, windowsHide: true })
    let output = ''
    child.stdout.on('data', (chunk) => {
      output += chunk
    })
    child.stderr.on('data', (chunk) => {
      output += chunk
    })
    child.on('error', (error) => {
      output += `${error.message}\n`
      done({ code: 1, output, seconds: (Date.now() - started) / 1000 })
    })
    child.on('close', (code) => {
      done({ code: code ?? 1, output, seconds: (Date.now() - started) / 1000 })
    })
  })
}

const stamp = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19)
const logDir = resolve(root, '.scratch', 'checks', stamp)
mkdirSync(logDir, { recursive: true })

const safeName = (label, index) =>
  `${String(index + 1).padStart(2, '0')}-${label.replace(/[^a-zA-Z0-9._-]+/g, '-')}.log`

const started = Date.now()
const prefix = `[gate:${stage}]`
console.log(`${prefix} 并行执行 ${steps.length} 项检查：${steps.map(labelOf).join('、')}`)
console.log(
  `${prefix} 完整日志：${resolve(logDir)
    .slice(root.length + 1)
    .replace(/\\/g, '/')}/`,
)

const results = await Promise.all(
  steps.map(async (command, index) => {
    const label = labelOf(command)
    const result = await run(command)
    const logFile = resolve(logDir, safeName(label, index))
    writeFileSync(logFile, `${stripAnsi(result.output).trimEnd()}\n`, 'utf8')
    return { command, label, logFile, ...result }
  }),
)

for (const result of results) {
  console.log(`${result.code === 0 ? '✓' : '✗'} ${result.label}（${result.seconds.toFixed(1)}s）`)
}

const failed = results.filter((result) => result.code !== 0)
if (failed.length > 0) {
  console.error(`\n${prefix} ${failed.length} 项检查失败：`)
  for (const result of failed) {
    const relativeLog = resolve(result.logFile)
      .slice(root.length + 1)
      .replace(/\\/g, '/')
    console.error(
      `\n${prefix} ✗ ${result.label} 失败（退出码 ${result.code}，${result.seconds.toFixed(1)}s）`,
    )
    console.error(`  单步重跑：${result.command}`)
    console.error(`  完整日志：${relativeLog}`)
    console.error('  ─── 关键输出 ───')
    const summary = summarize(result.output)
    console.error(
      summary
        .split('\n')
        .map((line) => `  ${line}`)
        .join('\n'),
    )
  }
  process.exitCode = 1
} else {
  console.log(`${prefix} 全部闸门通过（${((Date.now() - started) / 1000).toFixed(1)}s）`)
}
