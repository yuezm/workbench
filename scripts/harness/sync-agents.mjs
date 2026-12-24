/**
 * @description 不同种类的Agent同用一个.agents目录，将 .agents 目录下的 agent 配置同步到 .claude、.cursor、.opencode、.codex 目录下
 */
import chalk from 'chalk'
import fs from 'fs'
import inquirer from 'inquirer'
import path from 'path'

// 使用 process.cwd() 获取执行命令时的当前项目根目录
const projectRoot = process.cwd()

/**
 * 解析 agent markdown 文件的 YAML frontmatter，返回 { attrs, body }
 * 字段: name, description, model, level, disallowedTools
 */
function parseYamlFrontmatter(content) {
  const match = content.match(/^---\r?\n([\s\S]*?)\r?\n---\r?\n([\s\S]*)$/)
  if (!match) return null

  const [, frontmatterStr, body] = match
  const attrs = {}
  for (const line of frontmatterStr.split('\n')) {
    const kv = line.match(/^(\w+):\s*(.+)$/)
    if (kv) attrs[kv[1]] = kv[2].trim()
  }
  return { attrs, body }
}

/**
 * 将 disallowedTools 字符串转为 OpenCode permission 对象
 * disallowedTools: "Write, Edit" → { edit: "deny" }
 * disallowedTools: "Write, Edit, Bash" → { edit: "deny", bash: "deny" }
 */
function disallowedToolsToPermission(disallowedTools) {
  if (!disallowedTools) return null
  const tools = disallowedTools.split(',').map((s) => s.trim().toLowerCase())
  const perm = {}
  if (tools.includes('write') || tools.includes('edit')) {
    perm.edit = 'deny'
  }
  if (tools.includes('bash')) {
    perm.bash = 'deny'
  }
  return Object.keys(perm).length > 0 ? perm : null
}

/**
 * 判断 agent 是否为只读模式
 * 有 Write/Edit 限制 → read-only
 */
function isReadOnly(disallowedTools) {
  if (!disallowedTools) return false
  const tools = disallowedTools.split(',').map((s) => s.trim().toLowerCase())
  return tools.includes('write') || tools.includes('edit')
}

// ============================================================
// 格式转换函数
// ============================================================

/**
 * 将 YAML attrs + body → OpenCode YAML frontmatter 字符串
 */
function buildOpenCodeFrontmatter(attrs) {
  const lines = []

  if (attrs.description) {
    lines.push(`description: ${attrs.description}`)
  }
  lines.push('mode: subagent')

  return lines.join('\n')
}

/**
 * 将 YAML attrs + body → Codex TOML 字符串
 * 参考: https://developers.openai.com/codex/subagents
 */
function buildCodexToml(attrs, body) {
  const lines = []

  // name: agent 名称
  if (attrs.name) {
    lines.push(`name = "${attrs.name}"`)
  }

  // description: 描述
  if (attrs.description) {
    lines.push(`description = "${attrs.description}"`)
  }

  // model: 固定使用 gpt-5.5
  lines.push('model = "gpt-5.5"')

  // model_reasoning_effort: 推理强度 (可选)
  if (attrs.model_reasoning_effort) {
    lines.push(`model_reasoning_effort = "${attrs.model_reasoning_effort}"`)
  }

  // sandbox_mode: 沙箱模式
  const readOnly = isReadOnly(attrs.disallowedTools)
  lines.push(`sandbox_mode = "${readOnly ? 'read-only' : 'read-write'}"`)

  // developer_instructions: 系统提示词 (多行字符串)
  if (body && body.trim()) {
    lines.push(`developer_instructions = """`)
    lines.push(body.trimEnd())
    lines.push(`"""`)
  }

  return lines.join('\n') + '\n'
}

// ============================================================
// 同步函数：.agents/agents/*.md → 目标平台
// ============================================================

const SOURCE_DIR = '.agents/agents'
const OPENCODE_AGENTS_DIR = '.opencode/agents'
const CODEX_AGENTS_DIR = '.codex/agents'

/**
 * 收集所有源 agent 文件，统一解析
 * 返回 [{ file, attrs, body }, ...]
 */
function collectSourceAgents() {
  const sourceDir = path.resolve(projectRoot, SOURCE_DIR)

  if (!fs.existsSync(sourceDir)) {
    return null
  }

  const files = fs.readdirSync(sourceDir).filter((f) => f.endsWith('.md'))
  if (files.length === 0) return []

  const agents = []
  for (const file of files) {
    const sourcePath = path.join(sourceDir, file)
    const content = fs.readFileSync(sourcePath, 'utf-8')
    const parsed = parseYamlFrontmatter(content)

    if (!parsed) {
      console.warn(chalk.yellow(`⚠️ ${file} 无有效 frontmatter，跳过`))
      continue
    }

    agents.push({ file, attrs: parsed.attrs, body: parsed.body })
  }

  return agents
}

/**
 * 同步 → .opencode/agents/*.md (OpenCode YAML 格式)
 */
function syncOpenCodeAgents(agents) {
  const targetDir = path.resolve(projectRoot, OPENCODE_AGENTS_DIR)
  fs.mkdirSync(targetDir, { recursive: true })

  let count = 0
  for (const { file, attrs, body } of agents) {
    const openCodeFrontmatter = buildOpenCodeFrontmatter(attrs)
    const openCodeContent = `---\n${openCodeFrontmatter}\n---\n${body}`
    const targetPath = path.join(targetDir, file)

    fs.writeFileSync(targetPath, openCodeContent, 'utf-8')
    const agentName = path.basename(file, '.md')
    console.log(chalk.green(`  ✅ OpenCode: ${agentName} (→ ${OPENCODE_AGENTS_DIR}/${file})`))
    count++
  }

  return count
}

/**
 * 同步 → .codex/agents/*.toml (Codex TOML 格式)
 */
function syncCodexAgents(agents) {
  const targetDir = path.resolve(projectRoot, CODEX_AGENTS_DIR)
  fs.mkdirSync(targetDir, { recursive: true })

  let count = 0
  for (const { file, attrs, body } of agents) {
    const tomlContent = buildCodexToml(attrs, body)
    const agentName = attrs.name || path.basename(file, '.md')
    const targetFile = `${agentName}.toml`
    const targetPath = path.join(targetDir, targetFile)

    fs.writeFileSync(targetPath, tomlContent, 'utf-8')
    console.log(chalk.magenta(`  ✅ Codex:    ${agentName} (→ ${CODEX_AGENTS_DIR}/${targetFile})`))
    count++
  }

  return count
}

/**
 * 清除 .opencode/agents/ 目录
 */
function cleanOpenCodeAgents() {
  const targetDir = path.resolve(projectRoot, OPENCODE_AGENTS_DIR)
  if (fs.existsSync(targetDir)) {
    fs.rmSync(targetDir, { force: true, recursive: true })
    console.log(chalk.magenta(`🗑️ 已清除目录: ${OPENCODE_AGENTS_DIR}`))
  } else {
    console.log(chalk.gray(`  ${OPENCODE_AGENTS_DIR} 不存在，无需清理`))
  }
}

/**
 * 清除 .codex/agents/ 目录
 */
function cleanCodexAgents() {
  const targetDir = path.resolve(projectRoot, CODEX_AGENTS_DIR)
  if (fs.existsSync(targetDir)) {
    fs.rmSync(targetDir, { force: true, recursive: true })
    console.log(chalk.magenta(`🗑️ 已清除目录: ${CODEX_AGENTS_DIR}`))
  } else {
    console.log(chalk.gray(`  ${CODEX_AGENTS_DIR} 不存在，无需清理`))
  }
}

// ============================================================
// 第一段：创建 .agents 目录到各平台配置目录的软链接
// ============================================================

/**
 * 将 .agents 软链接到指定平台目录（如 .claude、.cursor）
 */
function linkAgentsDirectory(linkDirName) {
  const targetDir = path.resolve(projectRoot, '.agents')
  const linkDir = path.resolve(projectRoot, linkDirName)

  if (!fs.existsSync(targetDir)) {
    console.error(chalk.red.bold(`❌ 错误: 目标文件夹不存在，请先创建: ${targetDir}`))
    process.exit(1)
  }

  const linkParentDir = path.dirname(linkDir)
  if (!fs.existsSync(linkParentDir)) {
    fs.mkdirSync(linkParentDir, { recursive: true })
  }

  // 强删可能已存在的损坏链接/目录
  fs.rmSync(linkDir, { force: true, recursive: true })

  try {
    fs.symlinkSync(targetDir, linkDir, 'junction')
    console.log(chalk.green(`✅ 成功! 目录软链接已创建: ${linkDir} → ${targetDir}`))
  } catch (err) {
    console.error(chalk.red(`❌ 创建目录软链接失败 (${linkDirName}): ${err.message}`))
  }
}

function linkClaudeDirectory() {
  linkAgentsDirectory('.claude')
}

function linkCursorDirectory() {
  linkAgentsDirectory('.cursor')
}

/**
 * 清除指定平台的 .agents 目录软链接
 */
function cleanAgentsDirectoryLink(linkDirName) {
  const linkDir = path.resolve(projectRoot, linkDirName)
  try {
    fs.rmSync(linkDir, { force: true, recursive: true })
    console.log(chalk.magenta(`🗑️ 已清除目录/链接: ${linkDir}`))
  } catch (err) {
    console.error(chalk.red(`❌ 清除目录链接失败 (${linkDirName}): ${err.message}`))
  }
}

function cleanClaudeDirectory() {
  cleanAgentsDirectoryLink('.claude')
}

function cleanCursorDirectory() {
  cleanAgentsDirectoryLink('.cursor')
}

/**
 * 执行：创建链接组合（Claude + OpenCode + Codex）
 */
function runLink() {
  // 1. .agents → .claude / .cursor 目录软链接
  console.log(chalk.cyan.bold('\n--- 1. 开始创建目录软链接 ---'))
  linkClaudeDirectory()
  linkCursorDirectory()

  // 2. 收集源 agent 配置
  console.log(chalk.cyan.bold('\n--- 2. 开始同步 Agent 配置 ---'))
  const agents = collectSourceAgents()

  if (agents === null) {
    console.log(chalk.yellow(`⚠️ 源目录不存在: ${path.resolve(projectRoot, SOURCE_DIR)}`))
  } else if (agents.length === 0) {
    console.log(chalk.yellow('⚠️ 无有效 agent 文件，跳过'))
  } else {
    // 同步到 OpenCode (.opencode/agents/)
    const openCodeCount = syncOpenCodeAgents(agents)
    // 同步到 Codex (.codex/agents/)
    const codexCount = syncCodexAgents(agents)

    console.log(
      chalk.green(
        `\n📦 已同步 ${agents.length} 个 agent (OpenCode: ${openCodeCount}, Codex: ${codexCount})\n`,
      ),
    )
  }

  console.log(chalk.green.bold('\n✨ 所有创建操作执行完毕!\n'))
}

/**
 * 执行：清除链接组合（Claude + OpenCode + Codex）
 */
function runClean() {
  // 1. 移除 .claude / .cursor 目录软链接
  console.log(chalk.cyan.bold('\n--- 1. 开始清除目录链接 ---'))
  cleanClaudeDirectory()
  cleanCursorDirectory()

  // 2. 清除 OpenCode 和 Codex agents
  console.log(chalk.cyan.bold('\n--- 2. 开始清理 Agent 配置 ---'))
  cleanOpenCodeAgents()
  cleanCodexAgents()

  console.log(chalk.green.bold('\n✨ 所有清理操作执行完毕!\n'))
}

/**
 * 主程序入口：支持交互式菜单和 CLI 参数两种模式
 *
 * 交互模式: node ./scripts/harness/sync-agents.mjs
 * CLI 模式:  node ./scripts/harness/sync-agents.mjs [link|clean]
 */
async function main() {
  const cliAction = process.argv[2]

  if (cliAction) {
    // CLI 非交互模式
    const map = {
      link: runLink,
      clean: runClean,
    }

    const fn = map[cliAction]
    if (fn) {
      console.log(
        chalk.bgBlue.white.bold(
          ' 🤖 多平台 Agent 配置同步工具 (.agents → Claude / Cursor / OpenCode / Codex) ',
        ),
      )
      console.log('')
      fn()
      console.log(chalk.green.bold('✨ 操作完毕!\n'))
    } else {
      console.error(chalk.red(`❌ 未知操作: ${cliAction}`))
      console.log(chalk.gray(`可用: ${Object.keys(map).join(', ')}`))
      process.exit(1)
    }
    return
  }
  console.log(
    chalk.bgBlue.white.bold(
      ' 🤖 多平台 Agent 配置同步工具 (.agents → Claude / Cursor / OpenCode / Codex) ',
    ),
  )
  console.log('')

  const answers = await inquirer.prompt([
    {
      type: 'select',
      name: 'action',
      message: chalk.yellow('请选择要执行的操作:'),
      choices: [
        {
          name: '🚀 同步全部 (Claude/Cursor junction + agent配置转换)',
          value: 'link',
        },
        {
          name: '🧹 清除全部 (移除 .claude/.cursor、.opencode/agents、.codex/agents)',
          value: 'clean',
        },
        {
          name: '❌ 退出',
          value: 'exit',
        },
      ],
    },
  ])

  switch (answers.action) {
    case 'link':
      runLink()
      break
    case 'clean':
      runClean()
      break
    case 'exit':
      console.log(chalk.gray('👋 已安全退出。'))
      break
  }
}

// 启动脚本
main()
