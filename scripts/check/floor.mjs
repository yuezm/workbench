#!/usr/bin/env node
// floor-guard.mjs — diff 范围内守护 CONSTRAINTS.md 的 Floor。
// 来源: 基于 constraint-driven-development 的 references/floor-guard.md 参考实现裁剪，
//       仅保留本仓库需要的模式；contract 保持不变（exit 0/1/2、只报规则与位置、不报密文值）。
import { execFileSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { BASE_MISSING_HINT, resolveBase } from '../git/base-ref.mjs'

const base = resolveBase()
const argBase = base?.ref ?? ''

const git = (args) => {
  try {
    // maxBuffer 放宽到 64 MB：内核拆分这类大改动会让默认 1 MB 溢出（ENOBUFS 被吞成 diff 失败）
    return execFileSync('git', args, {
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'pipe'],
      maxBuffer: 64 * 1024 * 1024,
    })
  } catch {
    return null
  }
}
const bail = (msg) => {
  console.error('floor-guard: ' + msg)
  process.exit(2)
}

const top = git(['rev-parse', '--show-toplevel'])?.trim()
if (!top) bail('not inside a git work tree')
process.chdir(top)

if (!argBase) bail(BASE_MISSING_HINT)
const mergeBase = git(['merge-base', argBase, 'HEAD'])?.trim()
if (!mergeBase) bail('no merge base against ' + argBase + '（' + BASE_MISSING_HINT + '）')

const tracked = git(['diff', '--unified=0', mergeBase, '--'])
if (tracked === null) bail('could not diff against ' + mergeBase)

// 解析 git diff：--- / +++ 仅在 diff 行到首个 @@ 之间的头部区识别，hunk 内一律当内容。
const added = []
const removed = []
const deleted = []
const addedPaths = new Set()
const pathOf = (s) => s.replace(/^[ab]\//, '')
let file = ''
let oldFile = ''
let inHeader = false
for (const line of tracked.split('\n')) {
  if (line.startsWith('diff ')) inHeader = true
  else if (line.startsWith('@@')) inHeader = false
  else if (inHeader) {
    if (line.startsWith('--- ')) oldFile = pathOf(line.slice(4))
    else if (line.startsWith('+++ ')) {
      const newFile = pathOf(line.slice(4))
      file = newFile === '/dev/null' ? oldFile : newFile
      if (newFile === '/dev/null') deleted.push(file)
      else addedPaths.add(newFile)
    }
  } else if (line.startsWith('+')) added.push({ file, text: line.slice(1) })
  else if (line.startsWith('-')) removed.push({ file, text: line.slice(1) })
}

// 未跟踪文件：git diff 看不到，整文件视为新增行（直接读文件，避免 /dev/null 在 Windows 上的兼容问题）。
const untracked = git(['ls-files', '--others', '--exclude-standard'])
if (untracked === null) bail('could not list untracked files')
for (const f of untracked.split('\n').filter(Boolean)) {
  let content = ''
  try {
    content = readFileSync(f, 'utf8')
  } catch {
    continue
  }
  const normalized = f.replace(/\\/g, '/')
  // 未跟踪的新文件同样是「新增路径」（迁移判定要用到）
  addedPaths.add(normalized)
  for (const text of content.split('\n')) added.push({ file: normalized, text })
}

const findings = []
const flag = (rule, f, text) => findings.push({ rule, file: f, text: text.trim().slice(0, 120) })
const isTest = (f) => /\.(test|spec)\.|_test\.|test_/.test(f)
// 规则页与详情页（2026-11-18 拆分）：CONSTRAINTS.md 只放「有命令、可判定」的规则；
// 复核记录 / 例外理由 / 实测值演进在详情页。两处正文都会合法引用 `@ts-ignore` 这类字样，
// 一律不做代码类扫描（它们不是源码）。
// 规则与详情页的路径只写一份：scripts/check/doc-rules.json，doc-lint 读同一份。
let DOC_RULES
try {
  DOC_RULES = JSON.parse(readFileSync(new URL('./doc-rules.json', import.meta.url), 'utf8'))
} catch {
  bail('doc-rules.json 缺失或 JSON 非法')
}
const HISTORY_BASE = DOC_RULES.ledgerFile.split('/').pop()
const CONSTRAINTS_BASE = DOC_RULES.constraintsFile
// 规则与阈值只认 CONSTRAINTS.md；历史台账是已关闭例外存档，删改不判 rule-removed，也不给迁移豁免——
// 否则把规则行挪进台账删除即可绕过 rule-removed。isConstraints 此处仅用于豁免代码类正则扫描。
const isConstraints = (f) => f === CONSTRAINTS_BASE || f.split('/').pop() === HISTORY_BASE
const isRuleFile = (f) => f === CONSTRAINTS_BASE
// 例外行同时接受 EX-001 与 E12/W3 两种首格写法。
const isExceptionRow = (t) => /^\| *(?:W|E)X?-?\d+ *\|/.test(t.trim())

const SUPPRESSIONS =
  /@ts-ignore|@ts-nocheck|eslint-disable|biome-ignore|# *noqa|# *type: *ignore|istanbul ignore|nosemgrep|gitleaks:allow|Stryker disable/
const STUBS =
  /throw new (Error|NotImplemented).*[Nn]ot implemented|catch\s*\(\w*\)\s*\{\s*\}|catch\s*\{\s*\}|\bTODO\b|\bpass\s*# *stub/
const SKIPS = /\.(skip|todo)\b|\bxit\(|\bxdescribe\(|@pytest\.mark\.skip|t\.Skip\(/

const exceptionKeyOf = (t) =>
  t
    .trim()
    .split('|')
    .map((c) => c.trim())
    .filter(Boolean)[0] ?? ''

// 只把基线中不存在的例外键视为新增，改写既有例外不算新放宽。
const baseExceptionKeys = new Map()
const baseKeysOf = (file) => {
  if (!baseExceptionKeys.has(file)) {
    const raw = git(['show', `${mergeBase}:${file}`])
    const keys = new Set()
    for (const line of (raw ?? '').split('\n')) {
      if (isExceptionRow(line)) keys.add(exceptionKeyOf(line))
    }
    baseExceptionKeys.set(file, keys)
  }
  return baseExceptionKeys.get(file)
}

for (const { file, text } of added) {
  // 守卫脚本自身、以及 CONSTRAINTS.md / CONSTRAINTS-HISTORY.md 正文（会合法地引用 @ts-ignore 等字样）不算违规。
  if (file.startsWith('scripts/')) continue
  // `.agents/skills/` 的第三方 skill 按上游原样入库，不属于本仓库底线检查范围；`.claude/skills/` 是它的镜像。
  if (file.startsWith('.agents/') || file.startsWith('.claude/skills/')) continue
  if (isConstraints(file)) {
    if (isExceptionRow(text) && !baseKeysOf(file).has(exceptionKeyOf(text))) {
      flag('new-exception', file, text)
    }
    continue
  }
  if (SUPPRESSIONS.test(text)) flag('silenced-checker', file, text)
  if (STUBS.test(text)) flag('unfinished-work', file, text)
  if (SKIPS.test(text)) flag('test-made-easier', file, text)
}

// 只有同文件断言净减少才算放松；源码一并删除的测试属于死代码清理。
const deletedSet = new Set(deleted)
const sourceOf = (f) =>
  f.replace(/\.(test|spec)\.(ts|tsx)$/, '.$2').replace(/_test\.(go|py)$/, '.$1')
// 测试与源码目录不同构，须查镜像路径，才能识别源码与测试一并删除。
const sourceCandidates = (f) => {
  const candidates = [sourceOf(f)]
  if (f.startsWith('tests/')) {
    candidates.push('src/' + f.slice('tests/'.length).replace(/\.(test|spec)\.(ts|tsx)$/, '.$2'))
  }
  return candidates
}
// 拆包后按源文件名兜底匹配被删测试，识别源码与其测试一并删除。
const stemOf = (p) =>
  (p.split('/').pop() ?? '').replace(/\.(test|spec)\.(ts|tsx)$/, '').replace(/\.(ts|tsx)$/, '')
const deletedSourceStems = new Set(
  deleted.filter((f) => !isTest(f) && /\.(ts|tsx)$/.test(f)).map(stemOf),
)
// 功能整体下线时，仅当登记的全部源码都在本次改动中被动过，才豁免测试与断言减少。
const FEATURE_REMOVALS = {
  'tests/tools/git-mr-github.test.ts': {
    sources: ['scripts/git/submit-mr.mjs', 'package.json'],
    reason:
      '旧提交脚本 submit-mr 及其 pnpm git:mr 入口整体退役（由代码托管连接器替代），GitHub 通道用例随脚本删除',
  },
  'tests/e2e/pomodoro.spec.ts': {
    sources: [
      'packages/client/app-pomodoro/src/index.tsx',
      'packages/client/shell/src/registry.ts',
    ],
    reason: '番茄时钟 app 整体删除（包、registry 行、规格）',
  },
  'tests/e2e/chat-execution.spec.ts': {
    sources: [
      'packages/client/app-ai-workflow/src/components/ChatPanel.tsx',
      'packages/client/app-ai-workflow/src/hooks/useChat.ts',
    ],
    reason: '聊天功能整体删除（面板、状态机、会话清单），工作台只跑自动化',
  },
  'tests/e2e/ai-workflow.spec.ts': {
    sources: ['packages/client/app-ai-workflow/src/AiWorkflowPage.tsx'],
    reason: '侧栏栏目切换（任务 / 聊天）随聊天一起删除，只留项目 + 工作流',
  },
  'tests/e2e/project-dimension.spec.ts': {
    sources: ['packages/client/app-ai-workflow/src/AiWorkflowPage.tsx'],
    reason: '项目维度用例里的会话清单断言随聊天删除，只验看板切换',
  },
  'tests/e2e/rules.spec.ts': {
    sources: ['packages/contract/app-events/src/index.ts'],
    reason: 'app 插件事件白名单清空（番茄移除后无 app 发事件），规则改由 webhook 来源覆盖',
  },
  'tests/e2e/smoke.spec.ts': {
    sources: ['packages/client/shell/src/registry.ts'],
    reason: '顶部栏只剩一个 app，切番茄与栏目断言随功能删除',
  },
  'tests/renderer/src/apps/ai-workflow/AiWorkflowPage.test.tsx': {
    sources: [
      'packages/client/app-ai-workflow/src/AiWorkflowPage.tsx',
      'packages/client/app-ai-workflow/src/components/ChatPanel.tsx',
      'packages/client/app-ai-workflow/src/components/WorkspaceNav.tsx',
      'packages/client/app-ai-workflow/src/hooks/useChat.ts',
    ],
    reason: '聊天栏目整体移除（会话清单 / 消息流 / 栏目切换），页面用例只留任务栏',
  },
  'tests/renderer/src/apps/ai-workflow/components/ApprovalBar.test.tsx': {
    sources: ['packages/client/app-ai-workflow/src/components/ApprovalBar.tsx'],
    reason: '卡片落点只剩任务一种，会话落点的标签与跳转断言随落点一起删除',
  },
  'tests/e2e/ui-geometry.spec.ts': {
    sources: ['packages/client/app-pomodoro/src/components/TimerDisplay.tsx'],
    reason: '几何审计里的番茄钟一屏随 app 删除（大号倒计时的字号豁免一并取消）',
  },
  'tests/host/commands.test.ts': {
    sources: ['packages/contract/app-events/src/index.ts'],
    reason: 'app 插件事件白名单清空（番茄移除后无 app 发事件），只留拒绝路径',
  },
  'tests/plugins/channels/feishu.test.ts': {
    sources: [
      'packages/plugins/channel-feishu/src/index.ts',
      'packages/plugins/channel-feishu/src/inbound.ts',
    ],
    reason: '飞书关掉入站与进展回帖（只推需要拍板的卡），入站解析 / 派活 / 回执用例随入口删除',
  },
  'tests/renderer/src/apps/ai-workflow/components/FeishuConnections.test.tsx': {
    sources: [
      'packages/client/app-ai-workflow/src/components/FeishuConnections.tsx',
      'packages/client/app-ai-workflow/src/components/FeishuConnectionDialog.tsx',
    ],
    reason: '连接不再绑「派给哪个智能体」（飞书不做聊天），相关交互断言随字段删除',
  },
  'tests/renderer/src/apps/ai-workflow/components/KanbanBoard.test.tsx': {
    sources: [
      'packages/client/app-ai-workflow/src/components/KanbanBoard.tsx',
      'packages/client/app-ai-workflow/src/AiWorkflowPage.tsx',
    ],
    reason:
      '列内快速新建整体下线（M41：新建入口收敛到弹窗），就地建卡的整组用例随入口删除；等价断言迁到 AiWorkflowPage / TaskDialog 的弹窗路径用例与 thread.spec 的 e2e',
  },
  'tests/tools/skills-sync.test.ts': {
    sources: ['scripts/check-skills-sync.mjs'],
    reason: '.claude 已改为指向 .agents 的符号链接，skills 镜像同步门禁整体下线',
  },
  'tests/renderer/src/apps/ai-workflow/components/ThreadDetailPage.test.tsx': {
    sources: ['packages/client/app-ai-workflow/src/components/ThreadDetailPage.tsx'],
    reason:
      '线程详情整体移除绑定入口（BindSection 与 thread.bind 提交），绑定表单相关断言随功能删除；不渲染入口由剩余断言与 thread.spec 冻结',
  },
  'tests/host/store/views.test.ts': {
    sources: [
      'packages/client/app-ai-workflow/src/components/StageMetrics.tsx',
      'packages/core/protocol/src/views.ts',
      'packages/host/store/src/views.ts',
    ],
    reason:
      '阶段指标整体下线（删除 StageMetrics 组件、workflow.stage-metrics 协议视图与宿主实现），指标专项断言随功能删除；其余视图用例保留',
  },
  'tests/renderer/src/apps/ai-workflow/components/WorkflowManager.test.tsx': {
    sources: [
      'packages/client/app-ai-workflow/src/components/WorkflowEditor.tsx',
      'packages/client/app-ai-workflow/src/components/WorkflowManager.tsx',
    ],
    reason:
      '工作流旧弹窗编辑器与清单内选中态整体下线（入口改为 /settings/workflows/<id> 阶段画布），编辑/保存/指标断言迁至画布编辑、画布页与导航测试；清单排序、空态、新建菜单与删除断言保留',
  },
}
const touchedSources = new Set([...addedPaths, ...deleted])
for (const { file: changed } of [...added, ...removed]) touchedSources.add(changed)
// merge-base diff 看不到已提交的新增后删除，须取提交范围路径并集，删除豁免才命中。
const rangeLog = git([
  'log',
  '--name-only',
  '--no-renames',
  '--pretty=format:',
  `${mergeBase}..HEAD`,
])
if (rangeLog === null) bail('could not list changed paths in range')
for (const p of rangeLog.split('\n')) {
  const path = p.trim().replace(/^"|"$/g, '')
  if (path !== '') touchedSources.add(path.replace(/\\/g, '/'))
}
const worktreeStatus = git(['status', '--porcelain'])
if (worktreeStatus === null) bail('could not read working tree status')
for (const line of worktreeStatus.split('\n')) {
  const raw = line.slice(3).trim().replace(/^"|"$/g, '')
  if (raw === '') continue
  for (const p of raw.split(' -> ')) touchedSources.add(p.trim().replace(/^"|"$/g, ''))
}
const featureRemoval = (file) => {
  const entry = FEATURE_REMOVALS[file]
  if (entry === undefined) return null
  return entry.sources.every((source) => touchedSources.has(source)) ? entry : null
}

// git 可能识别不出搬家而退化为 delete+add，用等价覆盖的路径映射兜底。
const RELOCATED_TESTS = {
  'tests/main/ai-workflow/repository.chat.test.ts': 'tests/host/chat.test.ts',
  'tests/main/ai-workflow/ipc.test.ts': 'tests/host/ipc.test.ts',
  'tests/main/ai-workflow/repository.extra.test.ts': 'tests/host/ipc.test.ts',
  'tests/host/ipc.test.ts': 'tests/host/commands.test.ts',
  'tests/main/index.test.ts': 'tests/server/assembly.test.ts',
  'tests/host/boot.test.ts': 'tests/server/assembly.test.ts',
  'tests/e2e-packaged/packaged-sqlite.spec.ts': 'tests/server/assembly.test.ts',
  'tests/main/workdir.test.ts': 'tests/server/workdir.test.ts',
  'tests/main/workdir-mkdir-error.test.ts': 'tests/server/workdir-mkdir-error.test.ts',
  'tests/main/run-approvals.test.ts': 'tests/server/run-approvals.test.ts',
  'tests/main/run-approvals-read-error.test.ts': 'tests/server/run-approvals-read-error.test.ts',
  'tests/main/ai-workflow/runtime/dsh.test.ts': 'tests/plugins/executors/dsh/dsh.test.ts',
  'tests/main/ai-workflow/runtime/detect.test.ts': 'tests/plugins/executors/dsh/detect.test.ts',
  'tests/main/ai-workflow/runtime/registry.test.ts': 'tests/plugins/registry.test.ts',
  'tests/main/ai-workflow/runtime/executor-port.test.ts':
    'tests/plugins/executors/dsh/port.test.ts',
  'tests/main/ai-workflow/runtime/process.test.ts': 'tests/host/process.test.ts',
  'tests/main/ai-workflow/runtime/executable.test.ts': 'tests/host/executable.test.ts',
  'tests/kernel/cron.test.ts': 'tests/kernel/core/cron.test.ts',
  'tests/kernel/prompt.test.ts': 'tests/kernel/scopes/prompt.test.ts',
  'tests/kernel/thread-context.test.ts': 'tests/kernel/scopes/thread-context.test.ts',
  'tests/tools/check-all-runner.test.ts': 'tests/tools/gate-runner.test.ts',
  'tests/tools/pre-push-parallel.test.ts': 'tests/tools/gate-runner.test.ts',
}
const migratedCounterpart = (f) => {
  const relocated = RELOCATED_TESTS[f]
  if (relocated !== undefined && addedPaths.has(relocated)) return relocated
  const strip = (p) => p.replace(/^(src|tests)\//, '')
  for (const g of addedPaths) {
    if (strip(g) === strip(f)) return g
  }
  return null
}
// 断言迁出只在承接方断言净增覆盖净减时放行，承接方没涨仍阻断。
const ASSERTION_MIGRATIONS = {
  'tests/renderer/src/apps/ai-workflow/components/RuntimeDialog.test.tsx':
    'tests/renderer/src/apps/ai-workflow/components/AgentDialog.test.tsx',
}
for (const f of deleted) {
  if (f.startsWith('.agents/skills/') || f.startsWith('.claude/skills/')) continue
  if (!isTest(f)) continue
  if (sourceCandidates(f).some((source) => deletedSet.has(source))) continue
  if (deletedSourceStems.has(stemOf(f))) continue
  if (migratedCounterpart(f)) continue
  if (featureRemoval(f) !== null) continue
  flag('test-deleted', f, 'file deleted')
}
const assertionRe = /\b(expect|assert|should)\b/
const countBy = (list) => {
  const counts = new Map()
  for (const { file, text } of list) {
    if (!isTest(file) || !assertionRe.test(text)) continue
    counts.set(file, (counts.get(file) ?? 0) + 1)
  }
  return counts
}
const removedAssertions = countBy(removed)
const addedAssertions = countBy(added)
for (const [file, removedCount] of removedAssertions) {
  if (deletedSet.has(file)) continue
  const addedCount = addedAssertions.get(file) ?? 0
  if (removedCount <= addedCount) continue
  const counterpart = ASSERTION_MIGRATIONS[file]
  const movedIn = counterpart
    ? Math.max(
        0,
        (addedAssertions.get(counterpart) ?? 0) - (removedAssertions.get(counterpart) ?? 0),
      )
    : 0
  if (counterpart !== undefined && removedCount <= addedCount + movedIn) continue
  if (featureRemoval(file) !== null) continue
  flag('assertion-removed', file, `assertions ${removedCount} -> ${addedCount}`)
}

// 1b/2c. CONSTRAINTS.md 的规则被放松或删除（与参考实现一致的阈值方向判定）。
// 链接目标是文档坐标，不是规则内容（2026-11-28）：文档搬家会改 Markdown 链接路径
// （`docs/testing/x.md` → `./x.md`），规则文案、阈值数字、例外理由一字未动，却因为整行文本
// 变了被判成「删规则 / 新增例外」。比对前先把 `](…)` 抹平，其余（文案、数字、示例）仍逐字比对。
const stripLinks = (t) => t.replace(/\]\([^)]*\)/g, '](…)')
const ruleKey = (t) => {
  const s = stripLinks(t).trim()
  if (s.startsWith('|'))
    return (
      s
        .split('|')
        .map((c) => c.trim())
        .filter(Boolean)[0] ?? ''
    )
  if (/^[-*] /.test(s)) return s.slice(2).split(':')[0].trim()
  return null
}
const isException = isExceptionRow
const MIN_BEFORE = /(>=|>|≥|at least|minimum|\bmin\b|no less than|not fall|not drop)\s*$/
const MAX_BEFORE =
  /(<=|<|≤|at most|maximum|\bmax\b|no more than|under|below|not grow|not exceed)\s*$/
const MIN_AFTER = /^\s*\S*\s*(or more|or higher|must not fall|must not drop)/
const MAX_AFTER = /^\s*\S*\s*(or less|or lower|must not grow|must not exceed)/
const thresholds = (tEntry) => {
  const out = []
  const t = stripLinks(tEntry)
  const re = /\d+(?:\.\d+)?/g
  let m
  while ((m = re.exec(t))) {
    const before = t.slice(Math.max(0, m.index - 24), m.index).toLowerCase()
    const after = t.slice(m.index + m[0].length, m.index + m[0].length + 40).toLowerCase()
    const dir =
      MIN_BEFORE.test(before) || MIN_AFTER.test(after)
        ? 'min'
        : MAX_BEFORE.test(before) || MAX_AFTER.test(after)
          ? 'max'
          : null
    out.push({ n: Number(m[0]), dir })
  }
  return out
}
// 已登记的规则改写：旧规则在新架构下不再成立（不是放松），由右侧新规则等价替代。
const REWRITTEN_RULES = {
  '`src/renderer/**` 禁止 import `electron` 与 Node 内置（`fs` / `path` / `os` / `child_process` / `crypto` / `node':
    '`packages/client/**` 禁止 import Node 内置（`node',
  '`src/renderer/**` 禁止 import Node 内置（`node':
    '`packages/client/**` 禁止 import Node 内置（`node',
  '`src/main/**` 禁止 import `renderer`（依赖方向单向：renderer → main）。':
    '`apps/server/**`（+ `packages/api/http/**`）禁止 import `renderer`，也不得直接 import 具体插件实现（只经 `plugins/registry`；依赖方向 server → host + 注册表单向）。',
  '`src/server/**` 禁止 import `renderer`，也不得直接 import 具体插件实现（只经 `plugins/registry`；依赖方向 server → host + 注册表单向）。':
    '`apps/server/**`（+ `packages/api/http/**`）禁止 import `renderer`，也不得直接 import 具体插件实现（只经 `plugins/registry`；依赖方向 server → host + 注册表单向）。',
  '测试同层同规：`tests/renderer/**` 禁 Electron/Node 内置，`tests/main/**` 禁 import `renderer`（ESLint 按同一规则集执行，门禁强度不因测试目录搬家而下降）。':
    '测试同层同规：`tests/renderer/**` 禁 Node 内置与服务端 import，`tests/server/**` 禁 import `renderer`（ESLint 按同一规则集执行，门禁强度不因测试目录搬家而下降）。',
  '测试同层同规：`tests/renderer/**` 禁 Node 内置与服务端 import，`tests/server/**` 禁 import `renderer`（ESLint 按同一规则集执行，门禁强度不因测试目录搬家而下降）。':
    '测试同层同规：`tests/renderer/**` 禁 Node 内置与服务端 import，`tests/server/**` 禁 import 前端包（`@workbench/client-*`）与具体插件实现（ESLint 按同一规则集执行，门禁强度不因测试目录搬家而下降）。',
  'app 之间不互相 import、app 只依赖 shell（`AppDefinition` 契约 + 桥接）——**暂无自动检查，靠 code review**。':
    'app 之间不互相 import、app 只依赖 shell（`AppPlugin` 契约 + 桥接）——**暂无自动检查，靠 code review**。',
  '路径列的 src/** 是登记当时的命名（当时代码在 src/ 下）；现在对应 packages/** 与 \u0007pps/**，EX-018 起登记的直接写 packages/**。':
    '例外索引行已下线（2026-11-26）：EX-001…EX-020 只在 CONSTRAINTS-HISTORY 的明细里出现；路径列当时写 src/**，2026-11-19 包拆分后对应 packages/** 与 apps/**。',
  打包验收: '服务冒烟',
  '规则行从本文件迁到详情页时，`floor-guard` 认「同一行文本在详情页逐字出现」为等价迁移；迁走即消失（详情页里也没有）照样判 `rule-removed`。':
    '规则行不得直接迁出本文件（`floor-guard` 只认本文件的规则行与历史台账归档，迁到其它详情页不豁免 `rule-removed`）；确需改写时须在 `scripts/check/floor.mjs` 的 `REWRITTEN_RULES` 登记旧键到新键的等价替代。',
  '规则行不得直接迁出本文件（`floor-guard` 只认本文件的规则行与历史台账归档，迁到其它详情页不豁免 `rule-removed`）；确需改写时须在 `scripts/floor-guard.mjs` 的 `REWRITTEN_RULES` 登记旧键到新键的等价替代。':
    '规则行不得直接迁出本文件（`floor-guard` 只认本文件的规则行与历史台账归档，迁到其它详情页不豁免 `rule-removed`）；确需改写时须在 `scripts/check/floor.mjs` 的 `REWRITTEN_RULES` 登记旧键到新键的等价替代。',
}
const removedRules = removed.filter((l) => isRuleFile(l.file) && ruleKey(l.text) !== null)
const addedRules = added.filter((l) => isRuleFile(l.file) && ruleKey(l.text) !== null)
for (const r of removedRules) {
  const a = addedRules.find((x) => ruleKey(x.text) === ruleKey(r.text))
  if (!a) {
    const replacement = REWRITTEN_RULES[ruleKey(r.text)]
    if (replacement !== undefined && addedRules.some((x) => ruleKey(x.text) === replacement)) {
      continue
    }
    if (!isException(r.text)) flag('rule-removed', r.file, r.text)
    continue
  }
  const before = thresholds(r.text)
  const after = thresholds(a.text)
  let verdict = null
  for (const dir of ['min', 'max', null]) {
    const was = before.filter((x) => x.dir === dir)
    const now = after.filter((x) => x.dir === dir)
    was.forEach((b, i) => {
      const n = now[i]
      if (verdict) return
      if (!n) verdict = 'threshold-removed'
      else if (n.n === b.n) return
      else if (dir === 'min' ? n.n < b.n : dir === 'max' ? n.n > b.n : n.n < b.n) {
        // 无方向标注的指标（如覆盖率四元组）按「不得下降」判定：提高不算放松
        verdict = dir ? 'threshold-loosened' : 'threshold-changed'
      }
    })
  }
  if (verdict) flag(verdict, r.file, r.text + '  ->  ' + a.text)
}

// 1c. 文档规则门禁防放松：对比基线完整文件（不看 diff 上下文，避免行未改动而漏判）。
// 覆盖四件事：RULE-docs 阈值表不删行/不放大上限/不抹掉 error、doc-lint 的 error 规则 id 不降级或删除、
// BUDGET 上限不放大且禁止 --max-* 参数放宽、doc-rules.json 的命名槽位不删键且 historyFiles 白名单不扩容。
const fileAt = (ref, file) => git(['show', `${ref}:${file}`])
const readCurrent = (file) => {
  try {
    return readFileSync(file, 'utf8')
  } catch {
    return null
  }
}
const DOC_RULES_DOC = 'docs/rules/RULE-docs.md'
const DOC_LINT_SCRIPT = 'scripts/check/doc-lint.mjs'
const DOC_RULES_JSON = 'scripts/check/doc-rules.json'
// 随 docs/changes/ 机制整体下线退役的 doc-lint 规则与白名单外不得删除的保护名单对齐，仅限这 9 条。
const RETIRED_DOC_LINT_RULES = new Set([
  'delta-target',
  'delta-section-unknown',
  'delta-requirement-outside',
  'delta-requirement-format',
  'delta-empty',
  'delta-empty-section',
  'delta-removal-reason',
  'change-incomplete',
  'change-tasks-open',
])
// 随 docs/changes/ 机制整体下线退役的 RULE-docs 阈值表行。
const RETIRED_DOC_THRESHOLD_ROWS = new Set(['变更与 SPEC 结构'])

const docRulesBase = fileAt(mergeBase, DOC_RULES_DOC)
if (docRulesBase !== null) {
  const curText = readCurrent(DOC_RULES_DOC)
  if (curText === null) {
    flag('rule-removed', DOC_RULES_DOC, '文件被删除')
  } else {
    const tableRows = (text) => {
      const s = text.indexOf('## 体检阈值')
      if (s < 0) return new Map()
      const rest = text.slice(s)
      const next = rest.slice(3).search(/^## /m)
      const block = next >= 0 ? rest.slice(0, next + 3) : rest
      const map = new Map()
      for (const line of block.split('\n')) {
        const t = line.trim()
        if (!t.startsWith('|') || /^[|\s:-]+$/.test(t)) continue
        const cells = t.split('|').map((c) => c.trim())
        const key = stripLinks(cells[1] ?? '')
        if (key && key !== '规则') map.set(key, stripLinks(t))
      }
      return map
    }
    // 收紧时可能把宽松档并进严格档（如 120/200 合成 120）或合并相近条目；
    // 判据是「最小上限不得变大」+「基线标了 error 的不得去掉 error」，而非逐位置数字比对。
    const beforeRows = tableRows(docRulesBase)
    const afterRows = tableRows(curText)
    for (const [key, bText] of beforeRows) {
      const aText = afterRows.get(key)
      if (!aText) {
        if (RETIRED_DOC_THRESHOLD_ROWS.has(key)) continue
        flag('rule-removed', DOC_RULES_DOC, `体检阈值行被删：${key}`)
        continue
      }
      const bNums = thresholds(bText).map((x) => x.n)
      const aNums = thresholds(aText).map((x) => x.n)
      if (bNums.length > 0) {
        const bMin = Math.min(...bNums)
        const aMin = aNums.length > 0 ? Math.min(...aNums) : Number.POSITIVE_INFINITY
        if (aMin > bMin)
          flag('threshold-loosened', DOC_RULES_DOC, `${key} 上限变大: ${bMin} -> ${aMin}`)
      }
      if (bText.includes('error') && !aText.includes('error'))
        flag('threshold-loosened', DOC_RULES_DOC, `${key} 不再标 error`)
    }
  }
}

const lintBase = fileAt(mergeBase, DOC_LINT_SCRIPT)
if (lintBase !== null) {
  const curText = readCurrent(DOC_LINT_SCRIPT)
  if (curText === null) {
    flag('rule-removed', DOC_LINT_SCRIPT, '文件被删除')
  } else {
    const errorIds = (text) => {
      const ids = new Set()
      for (const m of text.matchAll(/add\(\s*['"]error['"]\s*,\s*['"]([^'"]+)['"]/g)) ids.add(m[1])
      return ids
    }
    const curIds = errorIds(curText)
    for (const id of errorIds(lintBase)) {
      if (!curIds.has(id) && !RETIRED_DOC_LINT_RULES.has(id))
        flag('rule-removed', DOC_LINT_SCRIPT, `error 规则 ${id} 被删除或降为 warn`)
    }
    const budgetOf = (text) => {
      const m = /const BUDGET = \{([\s\S]*?)\}/.exec(text)
      const map = new Map()
      if (!m) return map
      for (const line of m[1].split('\n')) {
        const kv = /^\s*([A-Za-z]+)\s*:\s*(.+?),?\s*$/.exec(line)
        if (!kv) continue
        const nums = kv[2].match(/\d+(?:\.\d+)?/g)?.map(Number) ?? []
        map.set(kv[1], nums.length > 0 ? Math.min(...nums) : Number.NaN)
      }
      return map
    }
    const bBudget = budgetOf(lintBase)
    const aBudget = budgetOf(curText)
    for (const [k, v] of bBudget) {
      let nv = aBudget.get(k)
      // 收紧合并登记：hardLine（200 才判 error）取消、直接由 maxLine（120）判 error 属收紧，不算删除。
      if (nv === undefined && k === 'hardLine') nv = aBudget.get('maxLine')
      if (nv === undefined || nv > v)
        flag('threshold-loosened', DOC_LINT_SCRIPT, `BUDGET.${k}: ${v} -> ${nv}`)
    }
    if (curText.includes("'max-") || curText.includes('"max-') || curText.includes('--max-'))
      flag('threshold-loosened', DOC_LINT_SCRIPT, '禁止通过命令行 --max-* 参数放宽 doc-lint 阈值')
  }
}

const rulesJsonBase = fileAt(mergeBase, DOC_RULES_JSON)
if (rulesJsonBase !== null) {
  const curRaw = readCurrent(DOC_RULES_JSON)
  try {
    const b = JSON.parse(rulesJsonBase)
    const a = curRaw === null ? null : JSON.parse(curRaw)
    if (!a) {
      flag('rule-removed', DOC_RULES_JSON, '文件被删除或 JSON 非法')
    } else {
      for (const k of Object.keys(b.slotFilePatterns ?? {})) {
        if (!a.slotFilePatterns || !Object.hasOwn(a.slotFilePatterns, k))
          flag('rule-removed', DOC_RULES_JSON, `槽位命名规则 ${k} 被删除`)
      }
      const bHistory = new Set(b.historyFiles ?? (b.ledgerFile ? [b.ledgerFile] : []))
      for (const f of a.historyFiles ?? []) {
        if (!bHistory.has(f))
          flag('threshold-loosened', DOC_RULES_JSON, `新增 history 白名单：${f}`)
      }
    }
  } catch {
    flag('rule-removed', DOC_RULES_JSON, '基线或当前 JSON 解析失败')
  }
}

if (findings.length === 0) {
  console.log('floor-guard: clean')
  process.exit(0)
}
console.error('floor-guard: ' + findings.length + ' floor violation(s):')
for (const f of findings) console.error(`  [${f.rule}] ${f.file}: ${f.text}`)
console.error('\n每条都是「降低门槛」的动作。修代码，或走已登记的例外。')
process.exit(1)
