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
  '',
  '环境变量（由宿主注入，不要手写）：',
  `  ${CONNECTOR_ENV_KEYS.url}        连接器服务地址`,
  `  ${CONNECTOR_ENV_KEYS.tokenKey}    绑定当前任务/阶段/运行的短期令牌`,
].join('\n')

interface SubmitArgs {
  title: string
  body: string
  target?: string
  head?: string
}

const VALUE_FLAGS = new Set(['--title', '--body', '--target', '--head'])

function parseSubmit(argv: string[]): SubmitArgs | string {
  const values: Record<string, string> = {}
  for (let index = 0; index < argv.length; index += 1) {
    const flag = argv[index]
    if (!VALUE_FLAGS.has(flag)) return `不认识的参数：${flag}`
    const value = argv[index + 1]
    if (value === undefined || value.startsWith('--')) return `参数 ${flag} 缺少取值`
    values[flag] = value
    index += 1
  }
  const title = (values['--title'] ?? '').trim()
  if (title === '') return '缺少 --title（PR/MR 标题）'
  return {
    title,
    body: values['--body'] ?? '',
    ...(values['--target'] === undefined ? {} : { target: values['--target'] }),
    ...(values['--head'] === undefined ? {} : { head: values['--head'] }),
  }
}

/** 子进程输出里可能带令牌或平台凭据：全部替换成 *** 后再写 stdout/stderr。 */
function secretsOf(env: NodeJS.ProcessEnv): string[] {
  return [
    env[CONNECTOR_ENV_KEYS.tokenKey],
    env.GH_TOKEN,
    env.GITHUB_TOKEN,
    env.GITLAB_TOKEN,
  ].filter((value): value is string => typeof value === 'string' && value !== '')
}

export async function runCodeHostCli(argv: string[], io: CliIo): Promise<number> {
  const secrets = secretsOf(io.env)
  const writeOut = (text: string): void => io.stdout(redactSecrets(text, secrets))
  const writeErr = (text: string): void => io.stderr(redactSecrets(text, secrets))

  if (argv.length === 0 || argv[0] === '--help' || argv[0] === '-h' || argv[0] === 'help') {
    writeOut(HELP)
    return 0
  }
  const [command, ...rest] = argv
  if (command !== 'submit') {
    writeErr(`不认识的子命令：${command}（可用：submit）`)
    return 2
  }
  const parsed = parseSubmit(rest)
  if (typeof parsed === 'string') {
    writeErr(parsed)
    return 2
  }

  const baseUrl = (io.env[CONNECTOR_ENV_KEYS.url] ?? '').trim().replace(/\/+$/, '')
  const token = (io.env[CONNECTOR_ENV_KEYS.tokenKey] ?? '').trim()
  if (baseUrl === '') {
    writeErr(`缺少连接器服务地址：环境变量 ${CONNECTOR_ENV_KEYS.url} 未设置（只能由宿主注入）`)
    return 2
  }
  if (token === '') {
    writeErr(`缺少连接器令牌：环境变量 ${CONNECTOR_ENV_KEYS.tokenKey} 未设置（只能由宿主注入）`)
    return 2
  }

  const fetchImpl = io.fetch ?? fetch
  let response: Response
  try {
    response = await fetchImpl(`${baseUrl}${CONNECTOR_PATHS.submitChange}`, {
      method: 'POST',
      headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
      body: JSON.stringify({
        title: parsed.title,
        body: parsed.body,
        ...(parsed.target === undefined ? {} : { target: parsed.target }),
        ...(parsed.head === undefined ? {} : { head: parsed.head }),
      }),
    })
  } catch (error) {
    writeErr(`无法连接连接器服务：${error instanceof Error ? error.message : String(error)}`)
    return 1
  }
  const raw = await response.text()
  let payload: unknown
  try {
    payload = JSON.parse(raw)
  } catch {
    writeErr(`连接器返回了非 JSON 响应（HTTP ${response.status}）`)
    return 1
  }
  const envelope = payload as {
    ok?: boolean
    value?: unknown
    error?: { code?: string; message?: string }
  }
  if (response.ok && envelope.ok === true) {
    writeOut(JSON.stringify(envelope.value))
    return 0
  }
  writeErr(
    `连接器调用失败（${envelope.error?.code ?? `HTTP ${response.status}`}）：${envelope.error?.message ?? raw}`,
  )
  return 1
}
