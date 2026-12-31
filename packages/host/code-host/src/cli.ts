/** 连接器命令行客户端：只认宿主注入的服务地址与短期令牌，经本机连接器 HTTP 路由调用；输出与错误一律脱敏。 */
import { CONNECTOR_ENV_KEYS, CONNECTOR_PATHS } from '@workbench/protocol/connector'
import { redactSecrets } from './redact'

export interface CliIo {
  env: NodeJS.ProcessEnv
  fetch?: typeof fetch
  stdout: (line: string) => void
  stderr: (line: string) => void
}

type Subcommand = 'submit' | 'ci-status' | 'merge-status' | 'merge'

const SUBCOMMANDS: readonly Subcommand[] = ['submit', 'ci-status', 'merge-status', 'merge']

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
  '环境变量（由宿主注入，不要手写）：',
  `  ${CONNECTOR_ENV_KEYS.url}        连接器服务地址`,
  `  ${CONNECTOR_ENV_KEYS.tokenKey}    绑定当前任务/阶段/运行的短期令牌`,
].join('\n')

const SUBMIT_FLAGS = new Set(['--title', '--body', '--target', '--head'])
const SELECTOR_FLAGS = new Set(['--pr', '--head', '--target'])
const MERGE_FLAGS = new Set([...SELECTOR_FLAGS, '--head-sha'])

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

const PATH_OF: Record<Subcommand, string> = {
  submit: CONNECTOR_PATHS.submitChange,
  'ci-status': CONNECTOR_PATHS.ciStatus,
  'merge-status': CONNECTOR_PATHS.mergeStatus,
  merge: CONNECTOR_PATHS.merge,
}

/** 子进程输出里可能带令牌或平台凭据：全部替换成 *** 后再写 stdout/stderr。 */
function secretsOf(env: NodeJS.ProcessEnv): string[] {
  const keys = [CONNECTOR_ENV_KEYS.tokenKey, 'GH_TOKEN', 'GITHUB_TOKEN', 'GITLAB_TOKEN']
  return keys.map((key) => (env[key] ?? '').trim()).filter((value) => value !== '')
}

export async function runCodeHostCli(argv: string[], io: CliIo): Promise<number> {
  const secrets = secretsOf(io.env)
  const writeOut = (text: string): void => io.stdout(redactSecrets(text, secrets))
  const writeErr = (text: string): void => io.stderr(redactSecrets(text, secrets))

  if (argv.length === 0 || argv[0] === '--help' || argv[0] === '-h') {
    writeOut(HELP)
    return 0
  }
  const command = argv[0]
  if (!(SUBCOMMANDS as readonly string[]).includes(command)) {
    writeErr(`不认识的子命令：${command}（可用：${SUBCOMMANDS.join(' / ')}）`)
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
