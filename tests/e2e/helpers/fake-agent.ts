/** 提示词只经 stdin 传给子进程；回显字数供断言确认真实送达而非仅启动。 */
import { chmodSync, writeFileSync } from 'node:fs'
import path from 'node:path'

/** 假智能体的回复标记：e2e 断言靠它在消息流 / run 输出里定位。 */
export const FAKE_AGENT_MARKER = 'FAKE-AGENT-REPLY'

export interface FakeAgentOptions {
  /** 回话正文（可含 `{promptChars}` 占位；缺省带标记） */
  reply?: string
  /** 回执块：原样写进 ```json 围栏（闸门判定 / 卡片等） */
  receiptBlock?: Record<string, unknown>
  /** 子进程退出码（缺省 0） */
  exitCode?: number
}

/** 假智能体脚本正文：读 stdin 的提示词，回固定答复 + 可选回执块。 */
function scriptSource(options: FakeAgentOptions): string {
  const reply = options.reply ?? `${FAKE_AGENT_MARKER}: 已收到 {promptChars} 字提示词`
  const exitCode = options.exitCode ?? 0
  const outputLines = [reply]
  if (options.receiptBlock !== undefined) {
    outputLines.push('', '```json', JSON.stringify(options.receiptBlock), '```')
  }
  return [
    '// 假智能体（E2E 用）：读 stdin 的提示词，回固定答复。',
    `const OUTPUT_LINES = ${JSON.stringify(outputLines)}`,
    `const EXIT_CODE = ${exitCode}`,
    'let input = ""',
    "process.stdin.setEncoding('utf8')",
    'process.stdin.on("data", (chunk) => { input += chunk })',
    'process.stdin.on("end", () => {',
    '  const body = OUTPUT_LINES.join("\\n").replace("{promptChars}", String(input.length))',
    '  process.stdout.write(body + "\\n")',
    '  process.exit(EXIT_CODE)',
    '})',
    '',
  ].join('\n')
}

/** Windows 经 .cmd 包装；子进程环境干净，启动器需写死本机 node 绝对路径。 */
export function writeFakeAgent(dir: string, options: FakeAgentOptions = {}): string {
  const scriptPath = path.join(dir, 'fake-agent.mjs')
  writeFileSync(scriptPath, scriptSource(options), 'utf8')

  if (process.platform === 'win32') {
    const launcherPath = path.join(dir, 'fake-agent.cmd')
    writeFileSync(
      launcherPath,
      ['@echo off', `"${process.execPath}" "${scriptPath}" %*`, ''].join('\r\n'),
      'utf8',
    )
    return launcherPath
  }

  const launcherPath = path.join(dir, 'fake-agent.sh')
  writeFileSync(
    launcherPath,
    ['#!/bin/sh', `exec "${process.execPath}" "${scriptPath}" "$@"`, ''].join('\n'),
    'utf8',
  )
  chmodSync(launcherPath, 0o755)
  return launcherPath
}
