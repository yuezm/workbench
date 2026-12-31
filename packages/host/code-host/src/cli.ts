/** 连接器命令行客户端：只认宿主注入的服务地址与短期令牌，经本机连接器 HTTP 路由调用；输出与错误一律脱敏。 */
import { CONNECTOR_ENV_KEYS, CONNECTOR_PATHS } from '@workbench/protocol/connector'
import { redactSecrets } from './redact'

export interface CliIo {
  env: NodeJS.ProcessEnv
  fetch?: typeof fetch
  stdout: (line: string) => void
  stderr: (line: string) => void
}

const HELP = [
  '用法：workbench-code-host <子命令> [参数]',
  '',
  '子命令：',
  '  submit --title <标题> [--body <正文>] [--target <目标分支>] [--head <源分支>]',
  '      推送当前分支并创建或复用 PR/MR（目标分支缺省取工作区主分支）',
  '  ci-status    查询当前分支 MR/PR 的 CI 状态（等待 / 通过 / 失败 / 无 CI）',
  '  merge-status 查询当前分支 MR/PR 是否可合并及原因',
  '  merge        合并当前分支 MR/PR（平台默认 merge commit，合并后删源分支）',
  '',
  '环境变量（由宿主注入，不要手写）：',
  `  ${CONNECTOR_ENV_KEYS.url}        连接器服务地址`,
  `  ${CONNECTOR_ENV_KEYS.tokenKey}    绑定当前任务/阶段/运行的短期令牌`,
].join('\n')

const VALUE_FLAGS = new Set(['--title', '--body', '--target', '--head'])

type Parsed =
  | { ok: true; title: string; body: string; target?: string; head?: string }
  | { ok: false; error: string }

function parseSubmit(argv: string[]): Parsed {
  const values: Record<string, string> = {}
  for (let index = 0; index < argv.length; index += 1) {
    const flag = argv[index]
    if (!VALUE_FLAGS.has(flag)) return { ok: false, error: `不认识的参数：${flag}` }
    const value = argv[index + 1]
    if (value === undefined || value.startsWith('--')) {
      return { ok: false, error: `参数 ${flag} 缺少取值` }
    }
    values[flag] = value
    index += 1
  }
  const title = (values['--title'] ?? '').trim()
  if (title === '') return { ok: false, error: '缺少 --title（PR/MR 标题）' }
  return {
    ok: true,
    title,
    body: values['--body'] ?? '',
    ...(values['--target'] === undefined ? {} : { target: values['--target'] }),
    ...(values['--head'] === undefined ? {} : { head: values['--head'] }),
  }
}

/** 无参数子命令：只查/合并当前分支对应的 MR/PR，多给参数直接拒绝。 */
const SIMPLE_COMMANDS: Record<string, { path: string; label: string }> = {
  'ci-status': { path: CONNECTOR_PATHS.ciStatus, label: '查询 CI 状态' },
  'merge-status': { path: CONNECTOR_PATHS.mergeStatus, label: '查询合并状态' },
  merge: { path: CONNECTOR_PATHS.merge, label: '合并' },
}

const SUBCOMMANDS = ['submit', ...Object.keys(SIMPLE_COMMANDS)]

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
  if (!SUBCOMMANDS.includes(command)) {
    writeErr(`不认识的子命令：${command}（可用：${SUBCOMMANDS.join('、')}）`)
    return 2
  }

  let path: string
  let payload: unknown
  if (command === 'submit') {
    const parsed = parseSubmit(argv.slice(1))
    if (!parsed.ok) {
      writeErr(parsed.error)
      return 2
    }
    path = CONNECTOR_PATHS.submitChange
    payload = {
      title: parsed.title,
      body: parsed.body,
      ...(parsed.target === undefined ? {} : { target: parsed.target }),
      ...(parsed.head === undefined ? {} : { head: parsed.head }),
    }
  } else {
    const simple = SIMPLE_COMMANDS[command]
    if (argv.length > 1) {
      writeErr(`子命令 ${command}（${simple.label}）不接受参数：${argv.slice(1).join(' ')}`)
      return 2
    }
    path = simple.path
    payload = {}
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
    response = await fetchImpl(`${baseUrl}${path}`, {
      method: 'POST',
      headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
      body: JSON.stringify(payload),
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
