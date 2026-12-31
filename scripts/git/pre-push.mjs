#!/usr/bin/env node
/** pre-push：按 package.json 的 check:fast 步骤并行执行（重检查交给 PR 的 GitHub Actions）。 */
import { spawn } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'

const root = process.cwd()
const checkFast = JSON.parse(readFileSync(resolve(root, 'package.json'), 'utf8')).scripts?.[
  'check:fast'
]
const steps = String(checkFast ?? '')
  .split('&&')
  .map((step) => step.trim())
  .filter((step) => step !== '')

if (steps.length === 0) {
  console.error('[pre-push] package.json 缺少 check:fast')
  process.exit(1)
}

const labelOf = (command) => {
  const parts = command.split(/\s+/)
  if (parts[0] === 'pnpm' && parts[1] === 'run' && parts[2] !== undefined) return parts[2]
  if (parts[0] === 'pnpm' && parts[1] !== undefined) return parts[1]
  return command.length <= 40 ? command : `${command.slice(0, 39)}…`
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

const started = Date.now()
console.log(`[pre-push] 并行执行 ${steps.length} 项闸门：${steps.map(labelOf).join('、')}`)
const results = await Promise.all(
  steps.map(async (command) => ({ command, ...(await run(command)) })),
)
const failed = results.filter((result) => result.code !== 0)
for (const result of results) {
  console.log(
    `${result.code === 0 ? '✓' : '✗'} ${labelOf(result.command)}（${result.seconds.toFixed(1)}s）`,
  )
}
if (failed.length > 0) {
  for (const result of failed) {
    console.error(
      `\n[pre-push] ${labelOf(result.command)} 失败（退出码 ${result.code}）：\n${result.output.trimEnd()}`,
    )
  }
  process.exitCode = 1
} else {
  console.log(`[pre-push] 全部闸门通过（${((Date.now() - started) / 1000).toFixed(1)}s）`)
}
