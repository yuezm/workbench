#!/usr/bin/env node
/** push 与建 MR 同事务避免半完成，合并留人审批；无 CI 时 auto-merge 会立即合并，须显式开启。 */
import { spawnSync } from 'node:child_process'
import { existsSync, readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import {
  findMergeRequestUrl,
  git,
  inspectWorkspace,
  listSection,
  parseRemote,
  problemsOf,
} from './lib.mjs'

const VALUE_FLAGS = new Map([
  ['--target', 'target'],
  ['--source', 'source'],
  ['--remote', 'remote'],
  ['--title', 'title'],
  ['--description', 'description'],
  ['--description-file', 'descriptionFile'],
  ['--notify-url', 'notifyUrl'],
])

const opts = {
  target: null,
  source: null,
  remote: null,
  title: null,
  description: null,
  descriptionFile: null,
  notifyUrl: process.env.WB_NOTIFY_URL ?? 'http://127.0.0.1:9001/api/notify',
  labels: [],
  allowDirty: false,
  allowUntracked: false,
  noVerify: false,
  noFetch: false,
  dryRun: false,
  autoMerge: false,
  mergeNow: false,
  removeSourceBranch: true,
  notify: true,
  json: true,
}

function die(code, message) {
  console.log(`[git:mr] ${message}`)
  process.exit(code)
}

function info(message) {
  if (message !== '') console.log(`[git:mr] ${message}`)
}

function warn(message) {
  console.warn(`[git:mr] ${message}`)
}

const HELP = [
  '用法：pnpm git:mr [--dry-run --target main]（带不带 `--` 分隔符都接受）',
  '  --target <branch>          目标分支（默认 .gitlab-mr.json > 远端默认分支）',
  '  --source <branch>          源分支（默认当前分支）',
  '  --remote <name>            远端名（默认 origin）',
  '  --title / --description / --description-file',
  '  --label <name>             MR / PR 标签，可重复',
  '  --allow-dirty              允许已跟踪文件的未提交改动',
  '  --allow-untracked          允许未跟踪文件',
  '  --no-verify                跳过 git 自己的 pre-push 钩子（本仓默认启用 .githooks）',
  '  --no-fetch                 不先 fetch 目标分支（默认会 fetch，避免返工时重复提交）',
  '  --dry-run                  只打印将执行的命令（GitHub 通道含 PR 请求）',
  '  --no-auto-merge            兼容旧调用：现在就是默认行为，不设自动合并',
  '  --auto-merge               建 MR 并设「流水线通过即合并」（GitLab 专用）',
  '  --merge-now                建完立即合并（GitLab 专用，需 GITLAB_TOKEN）',
  '  --keep-source-branch       合并后保留源分支',
  '  --no-notify                不发通知',
  '  --no-json                  不输出回执块',
  '',
  'GitHub 远端（github.com）：用 GH_TOKEN / GITHUB_TOKEN，或已登录的 gh（gh auth token）；',
  '凭据在推送前检查，缺凭据时不推送、不建 PR。只创建 PR，合并由人在 GitHub 上审批。',
].join('\n')

const argv = process.argv.slice(2)
for (let i = 0; i < argv.length; i += 1) {
  const arg = argv[i]
  // pnpm / npm 会把分隔符 `--` 原样透传给脚本；它不是选项，忽略即可。
  if (arg === '--') continue
  if (VALUE_FLAGS.has(arg)) {
    const value = argv[i + 1]
    if (value === undefined) die(2, `${arg} 缺少取值`)
    i += 1
    opts[VALUE_FLAGS.get(arg)] = value
    continue
  }
  if (arg === '--label') {
    const value = argv[i + 1]
    if (value === undefined) die(2, '--label 缺少取值')
    i += 1
    opts.labels.push(value)
    continue
  }
  switch (arg) {
    case '--allow-dirty':
      opts.allowDirty = true
      break
    case '--allow-untracked':
      opts.allowUntracked = true
      break
    case '--no-verify':
      opts.noVerify = true
      break
    case '--no-fetch':
      opts.noFetch = true
      break
    case '--dry-run':
      opts.dryRun = true
      break
    case '--no-auto-merge':
      opts.autoMerge = false
      break
    case '--auto-merge':
      opts.autoMerge = true
      break
    case '--merge-now':
      opts.mergeNow = true
      break
    case '--keep-source-branch':
      opts.removeSourceBranch = false
      break
    case '--no-notify':
      opts.notify = false
      break
    case '--no-json':
      opts.json = false
      break
    case '-h':
    case '--help':
      console.log(HELP)
      process.exit(0)
    default:
      die(2, `未知参数：${arg}`)
  }
}

let state
try {
  state = inspectWorkspace(process.cwd())
} catch (error) {
  die(2, `环境不满足：${error.message}`)
}

// --allow-dirty 只放行「已跟踪文件的改动」；未跟踪仍由 --allow-untracked 单独放行
const blocking = problemsOf(state, { allowUntracked: opts.allowUntracked }).filter(
  (problem) => !(opts.allowDirty && /未提交|未暂存/.test(problem)),
)
if (blocking.length > 0) {
  console.log('[git:mr] 工作区有遗留物，先清理再推送：')
  for (const problem of blocking) console.log(`  · ${problem}`)
  const sections = [
    listSection('已暂存未提交', state.staged),
    listSection('已改动未暂存', state.unstaged),
    listSection('未跟踪文件', state.untracked),
  ].filter((section) => section !== '')
  if (sections.length > 0) console.log(`\n${sections.join('\n\n')}`)
  process.exit(1)
}

const remote = opts.remote ?? 'origin'
const remotes = git(['remote'])
  .out.split(/\r?\n/)
  .filter((line) => line.trim() !== '')
if (!remotes.includes(remote))
  die(2, `远端 ${remote} 不存在（可用：${remotes.join('、') || '无'}）`)

const parsedRemote = parseRemote(git(['remote', 'get-url', remote]).out)
if (parsedRemote === null) die(2, `无法解析远端地址：${git(['remote', 'get-url', remote]).out}`)
const isGitHub = parsedRemote.host.toLowerCase() === 'github.com'
const noun = isGitHub ? 'PR' : 'MR'
const githubApiBase = (process.env.GITHUB_API_URL ?? 'https://api.github.com').replace(/\/+$/, '')
if (isGitHub && (opts.autoMerge || opts.mergeNow))
  die(
    2,
    'GitHub 通道只创建 PR，合并在 GitHub 上由人审批：--auto-merge / --merge-now 仅 GitLab 支持',
  )

const source = opts.source ?? state.branch
if (source === 'HEAD' || source === '') die(2, '当前处于 detached HEAD，必须用 --source 指定分支')

const repoConfig = readRepoConfig(state.root)
let target = opts.target ?? repoConfig.targetBranch ?? null
if (target === null) {
  const symref = git(['symbolic-ref', '--short', `refs/remotes/${remote}/HEAD`], {
    allowFail: true,
  })
  if (symref.code === 0 && symref.out !== '')
    target = symref.out.replace(new RegExp(`^${remote}/`), '')
}
if (target === null) die(2, '无法确定目标分支：用 --target 指定，或在仓库根放 .gitlab-mr.json')

// 先 fetch 更新目标远端引用，避免把已合入主干的旧提交重复算进返工 MR。
if (!opts.noFetch) {
  const fetched = git(['fetch', '--quiet', remote, target], { cwd: state.root, allowFail: true })
  if (fetched.code !== 0) {
    warn(
      `fetch ${remote} ${target} 失败：${fetched.err || '未知原因'}（按本地远端引用判断，可能重复提交）`,
    )
  }
}

const targetRef = [`refs/remotes/${remote}/${target}`, `refs/heads/${target}`].find(
  (ref) => git(['rev-parse', '--verify', '--quiet', ref], { allowFail: true }).code === 0,
)
if (targetRef === undefined) die(2, `目标分支 ${target} 在本地和 ${remote} 上都不存在`)

const sameBranch = source === target
const aheadCount = sameBranch
  ? Number(git(['rev-list', '--count', `${targetRef}..HEAD`], { allowFail: true }).out || '0')
  : Number(
      git(['rev-list', '--count', `${targetRef}..refs/heads/${source}`], { allowFail: true }).out ||
        '0',
    )
const commits = git([
  'log',
  '--no-merges',
  '--pretty=%h %s',
  '-20',
  `${targetRef}..refs/heads/${source}`,
])
  .out.split(/\r?\n/)
  .filter((line) => line.trim() !== '')

// 凭据在推送前检查：GitHub 缺凭据时先失败，避免只推了分支却建不出 PR。
let githubAuth = null
if (isGitHub && !sameBranch) {
  githubAuth = resolveGitHubToken()
  if (githubAuth === null && !opts.dryRun)
    die(
      2,
      'GitHub 通道需要凭据才能创建 PR：设置 GH_TOKEN 或 GITHUB_TOKEN，或安装并登录 gh（gh auth token）。' +
        '本轮没有推送，也没有建 PR。',
    )
  if (githubAuth === null)
    warn(
      '未检测到 GitHub 凭据（GH_TOKEN / GITHUB_TOKEN / gh auth token）；实际执行会在推送前失败。',
    )
}

// 同源分支已有 open MR / PR 时再次 push 会更新它，不需要也不能再开一张。
let existingMergeRequest = null
if (!sameBranch) existingMergeRequest = await lookupPullRequest(source, target)

/** 没有新提交时：若已有 open MR（返工但本轮没改代码），复用它的链接，别当失败。 */
if (!sameBranch && aheadCount <= 0) {
  if (existingMergeRequest !== null) {
    await finish({
      url: existingMergeRequest,
      notice: `没有新提交，复用已打开的 ${noun}（${source} → ${target}）：${existingMergeRequest}`,
      merged: null,
    })
  }
  die(
    1,
    `${source} 相对 ${target} 没有新提交，也没有可复用的 open ${noun}。\n` +
      (isGitHub
        ? '（查已有 PR 走 GitHub API，需要可用凭据）'
        : '（查已有 MR 需要 GITLAB_TOKEN；没有 token 时只能靠 push 输出里的链接判断）'),
  )
}

const clamp = (text, max) => {
  const value = String(text ?? '').trim()
  return value.length <= max ? value : `${value.slice(0, max - 1)}…`
}

/** push option 里不能有换行（git 会直接拒），压平。 */
const flatten = (text) =>
  String(text ?? '')
    .replace(/\s*\r?\n\s*/g, ' ')
    .trim()

function descriptionOf() {
  if (opts.description !== null) return opts.description
  if (opts.descriptionFile !== null) {
    const file = resolve(opts.descriptionFile)
    if (!existsSync(file)) die(2, `描述文件不存在：${file}`)
    return readFileSync(file, 'utf8')
      .replace(/^\uFEFF/, '')
      .trim()
  }
  return sameBranch
    ? `workbench 提交与推送：直接更新 ${target}（${aheadCount} 个提交）`
    : `workbench 提交与推送：${source} → ${target}（${aheadCount} 个提交）`
}

const title = clamp(
  opts.title ?? git(['log', '-1', '--pretty=%s', `refs/heads/${source}`]).out,
  200,
)
const description = flatten(clamp(descriptionOf(), 1500))

/** 主干类分支永远不从 MR 侧删除：合并后删掉 develop / main 是最贵的一次误操作。 */
const PROTECTED_SOURCE = /^(main|master|develop|trunk|release\/.+)$/
const keepSource = !opts.removeSourceBranch || sameBranch || PROTECTED_SOURCE.test(source)

function pushArgs({ withAutoMerge }) {
  const base = ['push']
  if (opts.noVerify) base.push('--no-verify')
  base.push(remote, `HEAD:refs/heads/${source}`)
  // GitHub 的建 PR 走 REST，不认 GitLab 的 push options。
  if (sameBranch || isGitHub) return base
  const options = [
    'merge_request.create',
    `merge_request.target=${target}`,
    `merge_request.title=${title}`,
    `merge_request.description=${description}`,
  ]
  if (!keepSource) options.push('merge_request.remove_source_branch')
  for (const label of opts.labels) options.push(`merge_request.label=${label}`)
  if (withAutoMerge) options.push('merge_request.merge_when_pipeline_succeeds')
  return [...base, ...options.flatMap((option) => ['-o', option])]
}

function runPush(pushArgv) {
  const result = spawnSync('git', pushArgv, {
    cwd: state.root,
    encoding: 'utf8',
    windowsHide: true,
  })
  if (result.error) die(2, `无法执行 git push：${result.error.message}`)
  return { code: result.status ?? 1, stdout: result.stdout ?? '', stderr: result.stderr ?? '' }
}

info(
  sameBranch
    ? `直接推送主干 ${source}（${aheadCount} 个提交，不建 MR）`
    : `源分支 ${source} → 目标分支 ${target}（${aheadCount} 个提交）`,
)
if (!sameBranch) {
  info(`${noun} 标题：${title}`)
  info(
    opts.autoMerge
      ? '合并方式：建 MR 并设「流水线通过即合并」（--auto-merge；本仓没有流水线，等于立即合并）'
      : isGitHub
        ? '合并方式：只建 PR，合并由人在 GitHub 上审批'
        : '合并方式：只建 MR，合并由人在 GitLab 上审批',
  )
  if (existingMergeRequest !== null) {
    info(`该分支已有 open ${noun}，本轮推送会更新它：${existingMergeRequest}`)
  }
}

if (opts.dryRun) {
  const args = pushArgs({ withAutoMerge: opts.autoMerge && !sameBranch })
  console.log('\n[git:mr] --dry-run，以下命令不会执行：')
  console.log(
    `  git ${args.map((arg) => (/[\s"]/.test(arg) ? JSON.stringify(arg) : arg)).join(' ')}`,
  )
  if (isGitHub && !sameBranch) {
    const action =
      existingMergeRequest !== null
        ? `复用已有 PR ${existingMergeRequest}`
        : `POST ${githubApiBase}/repos/${parsedRemote.projectPath}/pulls（${source} → ${target}，标题：${title}）`
    console.log(`  GitHub API：${action}`)
  }
  process.exit(0)
}

let result = runPush(pushArgs({ withAutoMerge: opts.autoMerge && !sameBranch }))
if (
  result.code !== 0 &&
  opts.autoMerge &&
  !sameBranch &&
  `${result.stdout}\n${result.stderr}`.includes('is not a valid push option')
) {
  warn('实例不认 merge_when_pipeline_succeeds，退回「只建 MR」重试一次')
  result = runPush(pushArgs({ withAutoMerge: false }))
}

const combined = `${result.stdout}\n${result.stderr}`.trim()
if (result.code !== 0) {
  console.log(combined)
  die(1, `git push 失败（退出码 ${result.code}）`)
}
for (const line of combined.split(/\r?\n/)) {
  const text = line.trim()
  if (text !== '')
    console.log(text.startsWith('remote:') ? `  ${text.slice(7).trim()}` : `  ${text}`)
}

if (sameBranch) {
  const url = isGitHub
    ? `${parsedRemote.webBase}/commit/${git(['rev-parse', source]).out}`
    : `${parsedRemote.webBase}/-/commits/${source}`
  await finish({
    url,
    notice: `主干 ${source} 已更新（${aheadCount} 个提交）：${url}`,
    merged: null,
  })
}

if (isGitHub) {
  let pullUrl = existingMergeRequest
  let updated = existingMergeRequest !== null
  let createdNumber = null
  if (pullUrl === null) {
    const created = await createGitHubPullRequest(githubAuth.token, {
      title,
      description,
      source,
      target,
    })
    if (created.ok && created.url !== null) {
      pullUrl = created.url
      createdNumber = created.number
    } else if (created.status === 422) {
      const again = await lookupGitHubPullRequest(githubAuth.token, source, target)
      if (again !== null) {
        pullUrl = again
        updated = true
      }
    }
    if (pullUrl === null) {
      console.log(created.body)
      die(
        1,
        `分支已推送，但 GitHub 创建 PR 失败（HTTP ${created.status}）：${created.body}\n` +
          '按报错处理后重跑即可，同名分支会复用。',
      )
    }
  } else {
    createdNumber = numberOfPullRequest(pullUrl)
  }
  const number = createdNumber ?? numberOfPullRequest(pullUrl)
  if (opts.labels.length > 0 && number !== null)
    await labelGitHubPullRequest(githubAuth.token, number, opts.labels)
  await finish({
    url: pullUrl,
    notice: updated
      ? `PR #${number ?? '?'} 已更新（${source} → ${target}）：${pullUrl}`
      : `PR #${number ?? '?'} 已创建（${source} → ${target}）：${pullUrl}`,
    merged: null,
  })
}

let mergeRequestUrl = findMergeRequestUrl(combined)
if (mergeRequestUrl === null)
  mergeRequestUrl = existingMergeRequest ?? (await lookupMergeRequest(source, target))
if (mergeRequestUrl === null) {
  die(
    1,
    '推送成功，但没有解析到 MR 链接。手工确认：' +
      `${parsedRemote.webBase}/-/merge_requests\n` +
      '常见原因：该分支已推过（git 输出 No new changes，不会重建 MR）、实例未启用 push options、' +
      '或没有 GITLAB_TOKEN 可供查询已存在的 MR。',
  )
}

const iid = /\/merge_requests\/(\d+)/.exec(mergeRequestUrl)?.[1] ?? '?'
const updated = existingMergeRequest !== null && mergeRequestUrl === existingMergeRequest

let merged = null
if (opts.mergeNow) {
  const token = (process.env.GITLAB_TOKEN ?? '').trim()
  if (token === '') die(1, '--merge-now 需要 GITLAB_TOKEN（api scope）')
  const path = `/api/v4/projects/${encodeURIComponent(parsedRemote.projectPath)}/merge_requests/${iid}/merge`
  const response = await api(`${parsedRemote.apiBase}${path}`, token)
  if (!response.ok) {
    die(
      1,
      `建 MR 成功但立即合并失败（HTTP ${response.status}）：${response.body}\nMR：${mergeRequestUrl}`,
    )
  }
  merged = iid
}

await finish({
  url: mergeRequestUrl,
  notice:
    merged !== null
      ? `MR !${iid} 已合并到 ${target}：${mergeRequestUrl}`
      : updated
        ? `MR !${iid} 已更新（${source} → ${target}）${opts.autoMerge ? '，流水线重跑后自动合并' : ''}：${mergeRequestUrl}`
        : `MR !${iid} 已创建（${source} → ${target}）${opts.autoMerge ? '，流水线通过即自动合并' : ''}：${mergeRequestUrl}`,
  merged,
})

async function api(url, token) {
  try {
    const response = await fetch(url, {
      method: 'PUT',
      headers: { 'PRIVATE-TOKEN': token, 'content-type': 'application/json' },
      body: '{}',
    })
    return { ok: response.ok, status: response.status, body: (await response.text()).slice(0, 500) }
  } catch (error) {
    return { ok: false, status: 0, body: error instanceof Error ? error.message : String(error) }
  }
}

function resolveGitHubToken() {
  for (const key of ['GH_TOKEN', 'GITHUB_TOKEN']) {
    const value = (process.env[key] ?? '').trim()
    if (value !== '') return { token: value, source: key }
  }
  const gh = spawnSync('gh', ['auth', 'token'], {
    encoding: 'utf8',
    windowsHide: true,
    shell: process.platform === 'win32',
  })
  const value = (gh.stdout ?? '').trim()
  if (gh.status === 0 && value !== '') return { token: value, source: 'gh auth token' }
  return null
}

function githubHeaders(token) {
  return {
    authorization: `Bearer ${token}`,
    accept: 'application/vnd.github+json',
    'x-github-api-version': '2022-11-28',
    'user-agent': 'workbench-git-mr',
  }
}

async function lookupPullRequest(sourceBranch, targetBranch) {
  if (!isGitHub) return lookupMergeRequest(sourceBranch, targetBranch)
  if (githubAuth === null) return null
  return lookupGitHubPullRequest(githubAuth.token, sourceBranch, targetBranch)
}

/** 同仓库同源分支已有 open PR 时复用它的页面链接。 */
async function lookupGitHubPullRequest(token, sourceBranch, targetBranch) {
  const owner = parsedRemote.projectPath.split('/')[0]
  const query =
    '?state=open' +
    `&head=${encodeURIComponent(`${owner}:${sourceBranch}`)}` +
    `&base=${encodeURIComponent(targetBranch)}` +
    '&per_page=1'
  const url = `${githubApiBase}/repos/${parsedRemote.projectPath}/pulls${query}`
  try {
    const response = await fetch(url, { headers: githubHeaders(token) })
    if (!response.ok) return null
    const body = await response.json()
    const first = Array.isArray(body) ? body[0] : null
    return typeof first?.html_url === 'string' ? first.html_url : null
  } catch {
    return null
  }
}

async function createGitHubPullRequest(
  token,
  { title: prTitle, description: body, source: sourceBranch, target: targetBranch },
) {
  const url = `${githubApiBase}/repos/${parsedRemote.projectPath}/pulls`
  try {
    const response = await fetch(url, {
      method: 'POST',
      headers: { ...githubHeaders(token), 'content-type': 'application/json' },
      body: JSON.stringify({ title: prTitle, head: sourceBranch, base: targetBranch, body }),
    })
    const raw = await response.text()
    let data = null
    try {
      data = JSON.parse(raw)
    } catch {
      // 非 JSON 错误体原样带回，供上层打印。
    }
    return {
      ok: response.ok,
      status: response.status,
      url: response.ok && typeof data?.html_url === 'string' ? data.html_url : null,
      number: response.ok && typeof data?.number === 'number' ? data.number : null,
      body: raw.slice(0, 800),
    }
  } catch (error) {
    return {
      ok: false,
      status: 0,
      url: null,
      number: null,
      body: error instanceof Error ? error.message : String(error),
    }
  }
}

async function labelGitHubPullRequest(token, number, labels) {
  try {
    const response = await fetch(
      `${githubApiBase}/repos/${parsedRemote.projectPath}/issues/${number}/labels`,
      {
        method: 'POST',
        headers: { ...githubHeaders(token), 'content-type': 'application/json' },
        body: JSON.stringify({ labels }),
      },
    )
    if (!response.ok) warn(`PR #${number} 标签写入失败（HTTP ${response.status}），PR 本身已创建`)
  } catch (error) {
    warn(
      `PR #${number} 标签写入失败（${error instanceof Error ? error.message : String(error)}），PR 本身已创建`,
    )
  }
}

function numberOfPullRequest(url) {
  const match = /\/pull\/(\d+)/.exec(url)
  return match === null ? null : Number(match[1])
}

/** 有 token 时查同源分支的已存在 MR（重复执行时 push 不会重建 MR）。 */
async function lookupMergeRequest(sourceBranch, targetBranch) {
  const token = (process.env.GITLAB_TOKEN ?? '').trim()
  if (token === '') return null
  const query =
    '?state=opened' +
    `&source_branch=${encodeURIComponent(sourceBranch)}` +
    `&target_branch=${encodeURIComponent(targetBranch)}`
  const url =
    `${parsedRemote.apiBase}/api/v4/projects/` +
    `${encodeURIComponent(parsedRemote.projectPath)}/merge_requests${query}`
  try {
    const response = await fetch(url, { headers: { 'PRIVATE-TOKEN': token } })
    if (!response.ok) return null
    const body = await response.json()
    const first = Array.isArray(body) ? body[0] : null
    return typeof first?.web_url === 'string' ? first.web_url : null
  } catch {
    return null
  }
}

async function finish({ url, notice, merged: mergedIid }) {
  if (opts.notify && opts.notifyUrl !== '') await notify(notice)
  if (opts.json) {
    console.log('\n```json')
    console.log(
      JSON.stringify(
        {
          notices: [notice],
          deliverables: {
            branch: source,
            base: target,
            commits: commits.map((line) => line.split(' ')[0]).slice(0, 20),
            files: [],
            gates: [],
          },
          ...(mergedIid === null ? {} : { merged: mergedIid }),
        },
        null,
        2,
      ),
    )
    console.log('```')
  }
  info(`完成：${url}`)
  process.exit(0)
}

async function notify(body) {
  notifyLark(body)
  try {
    const response = await fetch(opts.notifyUrl, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ title: '提交与推送：已完成', body }),
    })
    if (!response.ok) warn(`工作台通知未送达（HTTP ${response.status}），不影响推送结果`)
  } catch (error) {
    warn(`工作台通知未送达（${error.message}），不影响推送结果`)
  }
}

/** 已完成的通知直发飞书私聊，不走只投待审批卡片的工作台通道。 */
function notifyLark(text) {
  const to = (process.env.WB_LARK_TO ?? '').trim()
  if (to === '') return
  const result = spawnSync('lark-cli', ['im', '+messages-send', '--user-id', to, '--text', text], {
    encoding: 'utf8',
    windowsHide: true,
    shell: true,
  })
  if (result.error || result.status !== 0) {
    warn(`飞书消息未送达（${result.error?.message ?? `退出码 ${result.status}`}），不影响推送结果`)
  }
}

function readRepoConfig(root) {
  const file = resolve(root, '.gitlab-mr.json')
  if (!existsSync(file)) return {}
  try {
    return JSON.parse(readFileSync(file, 'utf8').replace(/^\uFEFF/, ''))
  } catch (error) {
    die(2, `.gitlab-mr.json 解析失败：${error.message}`)
  }
}
