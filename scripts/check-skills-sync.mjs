#!/usr/bin/env node
/**
 * check-skills-sync.mjs — 确保 `.claude/skills/` 镜像与 `.agents/skills/` 完全一致。
 * `.agents/skills/` 是入库原样，`.claude/skills/` 供 Claude Code 读取的镜像；两边由仓库手工同步，机器比对防分叉。
 * 用法：node scripts/check-skills-sync.mjs [repoRoot=当前目录]
 */
import { readdirSync, readFileSync, existsSync } from 'node:fs'
import { join, resolve } from 'node:path'

const ROOT = resolve(process.argv[2] ?? process.cwd())

function collect(dir) {
  const files = new Map()
  const walk = (abs, rel) => {
    for (const entry of readdirSync(abs, { withFileTypes: true })) {
      const r = rel === '' ? entry.name : `${rel}/${entry.name}`
      if (entry.isDirectory()) walk(join(abs, entry.name), r)
      else if (entry.isFile()) files.set(r, readFileSync(join(abs, entry.name)))
    }
  }
  if (existsSync(dir)) walk(dir, '')
  return files
}

const agentsDir = join(ROOT, '.agents', 'skills')
const claudeDir = join(ROOT, '.claude', 'skills')
if (!existsSync(agentsDir) && !existsSync(claudeDir)) {
  console.log('check-skills-sync: 无 skills 目录，跳过')
  process.exit(0)
}

const a = collect(agentsDir)
const b = collect(claudeDir)
const problems = []
for (const [rel, buf] of a) {
  if (!b.has(rel)) problems.push(`只在 .agents/skills：${rel}`)
  else if (!buf.equals(b.get(rel))) problems.push(`内容不一致：${rel}`)
}
for (const rel of b.keys()) {
  if (!a.has(rel)) problems.push(`只在 .claude/skills：${rel}`)
}

if (problems.length > 0) {
  console.error(
    `check-skills-sync: .agents/skills 与 .claude/skills 不同步（${problems.length} 处）：`,
  )
  for (const p of problems.slice(0, 30)) console.error(`  - ${p}`)
  console.error('请把 .agents/skills 的改动原样复制到 .claude/skills（或反向同步）后再提交。')
  process.exit(1)
}
console.log(`check-skills-sync: 一致（${a.size} 个文件）`)
