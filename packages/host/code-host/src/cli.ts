/** 连接器命令行客户端：只认宿主注入的服务地址与短期令牌，经本机连接器 HTTP 路由调用；输出与错误一律脱敏。 */
import { CONNECTOR_ENV_KEYS, CONNECTOR_PATHS } from '@workbench/protocol/connector'
import { runWaitCi, parseMaxWaitMinutes, CI_WAIT_DEFAULTS, type WaitCiArgs } from './ci-wait'
import { runDoMerge, type DoMergeArgs } from './do-merge'
import { runDeliver, type DeliverArgs } from './deliver'
import { redactingIo } from './redact'

export interface CliIo {
  env: NodeJS.ProcessEnv
  fetch?: typeof fetch
  stdout: (line: string) => void
  stderr: (line: string) => void
}

type Subcommand = 'submit' | 'ci-status' | 'merge-status' | 'merge'

const SUBCOMMANDS: readonly Subcommand[] = ['submit', 'ci-status', 'merge-status', 'merge']

/** 检查层子命令（等CI 脚本阶段专用）与基础操作子命令分派。 */
const WAIT_CI = 'wait-ci'
/** 执行层子命令（「合并」脚本阶段专用）：核对护栏后调平台合并，失败输出合并失败卡。 */
const DO_MERGE = 'do-merge'
/** 编排子命令（「合代码」单脚本阶段专用）：幂等对账推进提 PR、等 CI、确认与合并。 */
const DELIVER = 'deliver'

const HELP = [
  '用法：workbench-code-host <子命令> [参数]',
  '',
  '子命令：',
  '  submit --title <标题> [--body <正文>] [--target <目标分支>] [--head <源分支>]',
  '      推送当前分支并创建或复用 PR/MR（目标分支缺省取工作区主分支）',
  '  ci-status [--pr <编号>] [--head <源分支>] [--target <目标分支>]',
  '      查询 PR/MR 的 CI 状态（等待/通过/失败/超时，附 head 提交号与失败检查名称链接）',
  '  merge-status [--pr <编号>] [--head <源分支>] [--target <目标分支>]',
  '      查询 PR/MR 当前是否可合并及不可合并原因',
  '  merge [--pr <编号>] [--head <源分支>] [--target <目标分支>] [--head-sha <提交号>]',
  '      以平台默认 merge commit 合并并删除源分支（受保护分支不删；给 --head-sha 时由平台核对 head）',
  '  PR/MR 省略 --pr 时按源分支（缺省当前分支）与目标分支（缺省工作区主分支）定位',
  '',
  '检查层（「等CI」脚本阶段直接调用，不自己拼平台逻辑）：',
  `  deliver [--pr <编号>] [--head <源分支>] [--target <目标分支>] [--title <标题>] [--body <正文>] [--max-wait-minutes <分钟>] [--auto-merge]`,
  '      「合代码」单脚本阶段编排命令：未给 --pr 时先 submit 建单（--title 缺省取当前提交首行），再等 CI；',
  '      CI 通过默认经合并护栏发确认卡（确认选项原地重跑本阶段）或采纳已答确认卡合入；--auto-merge 时 CI 绿即合',
  `  wait-ci [--pr <编号>] [--head <源分支>] [--target <目标分支>] [--max-wait-minutes <分钟>]`,
  `      查询 CI 并按结果输出回执：等待输出 later（每 ${CI_WAIT_DEFAULTS.intervalMinutes} 分钟复查，首次无检查宽限 ${CI_WAIT_DEFAULTS.graceSeconds} 秒）；通过或无 CI 以成功摘要结束；`,
  `      失败/超时/确定性错误输出带选项去向的失败卡；总等待上限缺省 ${CI_WAIT_DEFAULTS.maxWaitMinutes} 分钟`,
  '  do-merge [--pr <编号>] [--head <源分支>] [--target <目标分支>]',
  '      核对确认卡、CI、head 与可合并性后调平台合并；成功输出摘要（走阶段 done 出口），',
  '      任一项不满足或平台报错输出带选项去向的合并失败卡（重试合并/退回写代码/原地等待）',
  '',
  '环境变量（由宿主注入，不要手写）：',
  `  ${CONNECTOR_ENV_KEYS.url}        连接器服务地址`,
  `  ${CONNECTOR_ENV_KEYS.tokenKey}    绑定当前任务/阶段/运行的短期令牌`,
  `  ${CONNECTOR_ENV_KEYS.cli}        本 CLI 产物绝对路径（供智能体指令调用）`,
].join('\n')

const SUBMIT_FLAGS = new Set(['--title', '--body', '--target', '--head'])
const SELECTOR_FLAGS = new Set(['--pr', '--head', '--target'])
const MERGE_FLAGS = new Set([...SELECTOR_FLAGS, '--head-sha'])
const WAIT_CI_FLAGS = new Set([...SELECTOR_FLAGS, '--max-wait-minutes'])
const DELIVER_VALUE_FLAGS = new Set([...SELECTOR_FLAGS, '--title', '--body', '--max-wait-minutes'])

type Parsed =
  { ok: true; command: Subcommand; payload: Record<string, unknown> } | { ok: false; error: string }

function parseFlags(argv: string[], allowed: ReadonlySet<string>): Record<string, string> | string {
  const values: Record<string, string> = {}
  for (let index = 0; index < argv.length; index += 1) {
    const flag = argv[index]
    if (!allowed.has(flag)) return `不认识的参数：${flag}`
    const value = argv[index + 1]
    if (value === undefined || value.startsWith('--')) {
      return `参数 ${flag} 缺少取值`
    }
    values[flag] = value
    index += 1
  }
  return values
}

/** 选择参数：--pr 映射为 number（正整数），其余原样透传；未给的不发。 */
function selectorPayload(values: Record<string, string>): Record<string, unknown> | string {
  const payload: Record<string, unknown> = {}
  if (values['--pr'] !== undefined) {
    if (!/^[1-9]\d*$/u.test(values['--pr'])) return '参数 --pr 必须是正整数（PR/MR 编号）'
    payload.number = Number(values['--pr'])
  }
  if (values['--head'] !== undefined) payload.head = values['--head']
  if (values['--target'] !== undefined) payload.target = values['--target']
  return payload
}

function parseSubmit(argv: string[]): Parsed {
  const values = parseFlags(argv, SUBMIT_FLAGS)
  if (typeof values === 'string') return { ok: false, error: values }
  const title = (values['--title'] ?? '').trim()
  if (title === '') return { ok: false, error: '缺少 --title（PR/MR 标题）' }
  return {
    ok: true,
    command: 'submit',
    payload: {
      title,
      body: values['--body'] ?? '',
      ...(values['--target'] === undefined ? {} : { target: values['--target'] }),
      ...(values['--head'] === undefined ? {} : { head: values['--head'] }),
    },
  }
}

function parseSelectorCommand(
  command: 'ci-status' | 'merge-status' | 'merge',
  argv: string[],
): Parsed {
  const values = parseFlags(argv, command === 'merge' ? MERGE_FLAGS : SELECTOR_FLAGS)
  if (typeof values === 'string') return { ok: false, error: values }
  const payload = selectorPayload(values)
  if (typeof payload === 'string') return { ok: false, error: payload }
  if (command === 'merge' && values['--head-sha'] !== undefined) {
    payload.headSha = values['--head-sha']
  }
  return { ok: true, command, payload }
}

function parseCommand(argv: string[]): Parsed {
  const [command, ...rest] = argv
  if (command === 'submit') return parseSubmit(rest)
  return parseSelectorCommand(command as 'ci-status' | 'merge-status' | 'merge', rest)
}

/** 解析 wait-ci 的检查层参数：PR 选择参数 + 可选的总等待上限覆盖。 */
function parseWaitCi(
  argv: string[],
): { ok: true; args: WaitCiArgs } | { ok: false; error: string } {
  const values = parseFlags(argv, WAIT_CI_FLAGS)
  if (typeof values === 'string') return { ok: false, error: values }
  const payload = selectorPayload(values)
  if (typeof payload === 'string') return { ok: false, error: payload }
  const rawMax = values['--max-wait-minutes']
  if (rawMax === undefined) {
    return {
      ok: true,
      args: { selector: payload, maxWaitMinutes: CI_WAIT_DEFAULTS.maxWaitMinutes },
    }
  }
  const maxWaitMinutes = parseMaxWaitMinutes(rawMax)
  if (typeof maxWaitMinutes === 'string') return { ok: false, error: maxWaitMinutes }
  return { ok: true, args: { selector: payload, maxWaitMinutes } }
}

/** 解析 do-merge 的执行层参数：只有 PR 选择参数（--pr / --head / --target）。 */
function parseDoMerge(
  argv: string[],
): { ok: true; args: DoMergeArgs } | { ok: false; error: string } {
  const values = parseFlags(argv, SELECTOR_FLAGS)
  if (typeof values === 'string') return { ok: false, error: values }
  const payload = selectorPayload(values)
  if (typeof payload === 'string') return { ok: false, error: payload }
  return { ok: true, args: { selector: payload } }
}

/** 解析 deliver 的编排参数：支持 --auto-merge 开关（无取值）与选择/标题/上限参数。 */
function parseDeliver(
  argv: string[],
): { ok: true; args: DeliverArgs } | { ok: false; error: string } {
  let autoMerge = false
  const values: Record<string, string> = {}
  for (let i = 0; i < argv.length; i += 1) {
    const token = argv[i]
    if (token === '--auto-merge') {
      autoMerge = true
      continue
    }
    if (!DELIVER_VALUE_FLAGS.has(token)) return { ok: false, error: `不认识的参数：${token}` }
    const value = argv[i + 1]
    if (value === undefined || value.startsWith('--')) {
      return { ok: false, error: `参数 ${token} 缺少取值` }
    }
    values[token] = value
    i += 1
  }
  const selector = selectorPayload(values)
  if (typeof selector === 'string') return { ok: false, error: selector }
  const rawMax = values['--max-wait-minutes']
  const maxWaitMinutes =
    rawMax === undefined ? CI_WAIT_DEFAULTS.maxWaitMinutes : parseMaxWaitMinutes(rawMax)
  if (typeof maxWaitMinutes === 'string') return { ok: false, error: maxWaitMinutes }
  const title = values['--title']
  if (title !== undefined && title.trim() === '') {
    return { ok: false, error: '参数 --title 不能为空' }
  }
  return {
    ok: true,
    args: {
      selector,
      ...(title === undefined ? {} : { title: title.trim() }),
      ...(values['--body'] === undefined ? {} : { body: values['--body'] }),
      autoMerge,
      maxWaitMinutes,
    },
  }
}

const PATH_OF: Record<Subcommand, string> = {
  submit: CONNECTOR_PATHS.submitChange,
  'ci-status': CONNECTOR_PATHS.ciStatus,
  'merge-status': CONNECTOR_PATHS.mergeStatus,
  merge: CONNECTOR_PATHS.merge,
}

export async function runCodeHostCli(argv: string[], io: CliIo): Promise<number> {
  const { stdout: writeOut, stderr: writeErr } = redactingIo(io.env, io)

  if (argv.length === 0 || argv[0] === '--help' || argv[0] === '-h') {
    writeOut(HELP)
    return 0
  }
  const command = argv[0]
  if (command === DO_MERGE) {
    const parsed = parseDoMerge(argv.slice(1))
    if (!parsed.ok) {
      writeErr(parsed.error)
      return 2
    }
    return runDoMerge(parsed.args, {
      env: io.env,
      ...(io.fetch ? { fetch: io.fetch } : {}),
      stdout: writeOut,
      stderr: writeErr,
    })
  }
  if (command === WAIT_CI) {
    const parsed = parseWaitCi(argv.slice(1))
    if (!parsed.ok) {
      writeErr(parsed.error)
      return 2
    }
    return runWaitCi(parsed.args, {
      env: io.env,
      ...(io.fetch ? { fetch: io.fetch } : {}),
      stdout: writeOut,
      stderr: writeErr,
    })
  }
  if (command === DELIVER) {
    const parsed = parseDeliver(argv.slice(1))
    if (!parsed.ok) {
      writeErr(parsed.error)
      return 2
    }
    return runDeliver(parsed.args, {
      env: io.env,
      ...(io.fetch ? { fetch: io.fetch } : {}),
      stdout: writeOut,
      stderr: writeErr,
    })
  }
  if (!(SUBCOMMANDS as readonly string[]).includes(command)) {
    writeErr(
      `不认识的子命令：${command}（可用：${[...SUBCOMMANDS, WAIT_CI, DO_MERGE, DELIVER].join(' / ')}）`,
    )
    return 2
  }
  const parsed = parseCommand(argv)
  if (!parsed.ok) {
    writeErr(parsed.error)
    return 2
  }

  const baseUrl = (io.env[CONNECTOR_ENV_KEYS.url] ?? '').trim().replace(/\/+$/u, '')
  const token = (io.env[CONNECTOR_ENV_KEYS.tokenKey] ?? '').trim()
  if (baseUrl === '' || token === '') {
    writeErr(
      `缺少连接器环境：需要宿主注入 ${CONNECTOR_ENV_KEYS.url} 与 ${CONNECTOR_ENV_KEYS.tokenKey}`,
    )
    return 2
  }

  const fetchImpl = io.fetch ?? globalThis.fetch
  let response: Response
  try {
    response = await fetchImpl(`${baseUrl}${PATH_OF[parsed.command]}`, {
      method: 'POST',
      headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
      body: JSON.stringify(parsed.payload),
    })
  } catch (error) {
    writeErr(`无法连接连接器服务：${error instanceof Error ? error.message : String(error)}`)
    return 1
  }
  const raw = await response.text()
  let envelope: { ok?: boolean; value?: unknown; error?: { code?: string; message?: string } }
  try {
    envelope = JSON.parse(raw) as typeof envelope
  } catch {
    writeErr(`连接器返回了非 JSON 响应（HTTP ${response.status}）`)
    return 1
  }
  if (response.ok && envelope.ok === true) {
    writeOut(JSON.stringify(envelope.value))
    return 0
  }
  const code = envelope.error?.code ?? `HTTP ${response.status}`
  const message = envelope.error?.message ?? raw
  writeErr(`连接器调用失败（${code}）：${message}`)
  return 1
}
