/** 宿主代管本机 CLI：调用剔除其它 agent 身份变量；app secret 只经 stdin，不落库、不进日志。 */
import type {
  LarkActionResult,
  LarkAdminAction,
  LarkAdminResults,
  LarkLoginStart,
  LarkProfileView,
  LarkStatusView,
} from '@workbench/protocol/ipc'
import type { SpawnFn, Spawned } from '@workbench/capabilities/types'
import { defaultSpawn } from './process'
import { resolveExecutable } from './executable'

/** 与通道插件同一口径，剔除其它 agent 的工作区变量。 */
export const LARK_ENV_UNSET = ['HERMES_HOME', 'OPENCLAW_HOME', 'LARK_CHANNEL'] as const

/** 单次 CLI 调用的超时（毫秒）：登录轮询会等用户在浏览器点授权，给足 60 s。 */
export const LARK_ADMIN_TIMEOUT_MS = 60_000

/** 输出上限（字节）：CLI 的 JSON 都很小，这个上限只防意外吐日志。 */
const OUTPUT_LIMIT = 262_144

const ERROR_TAIL = 400

export interface LarkAdminOptions {
  spawn?: SpawnFn
  env?: NodeJS.ProcessEnv
  /** 诊断日志不得记录 secret 或完整 CLI 输出。 */
  log?: (line: string) => void
  timeoutMs?: number
}

export interface LarkAdmin {
  status(): Promise<LarkStatusView>
  /** app secret 只经 stdin 交给 CLI，不落工作台存储。 */
  addProfile(input: {
    name: string
    appId: string
    secret: string
    brand?: string
  }): Promise<LarkActionResult>
  loginStart(input: { profile?: string; domain?: string }): Promise<LarkLoginStart>
  loginPoll(input: { profile?: string; deviceCode: string }): Promise<LarkActionResult>
  logout(input: { profile?: string }): Promise<LarkActionResult>
  /** 不可撤销：CLI 会连带删除该 profile 的 app secret 与 token。 */
  removeProfile(input: { name: string }): Promise<LarkActionResult>
}

const errMsg = (error: unknown): string => (error instanceof Error ? error.message : String(error))

const tail = (text: string, limit: number): string =>
  text.length > limit ? `…${text.slice(-limit)}` : text

const needsShell = (file: string): boolean => /\.(cmd|bat)$/i.test(file)

/** profile 名只允许安全字符且不能以 `-` 开头（它要进 argv，`--` 开头会被当成参数）。 */
export const LARK_PROFILE_PATTERN = /^[A-Za-z0-9_.][A-Za-z0-9_.-]{0,63}$/

export const LARK_APP_ID_PATTERN = /^[A-Za-z0-9_]{4,64}$/

interface RunResult {
  code: number | null
  stdout: string
  stderr: string
  error: string | null
}

function run(
  spawn: SpawnFn,
  env: NodeJS.ProcessEnv,
  program: string,
  args: string[],
  stdin: string | undefined,
  timeoutMs: number,
): Promise<RunResult> {
  const resolved = resolveExecutable(program)
  if (resolved.path === null) {
    return Promise.resolve({
      code: null,
      stdout: '',
      stderr: '',
      error: `找不到 ${program}：${resolved.error ?? '未在 PATH 中'}`,
    })
  }

  let child: Spawned
  try {
    child = spawn(resolved.path, args, {
      shell: needsShell(resolved.path),
      env,
    })
  } catch (error) {
    return Promise.resolve({ code: null, stdout: '', stderr: '', error: errMsg(error) })
  }

  const stdout: string[] = []
  const stderr: string[] = []
  let length = 0

  return new Promise<RunResult>((resolve) => {
    let settled = false
    const finish = (result: RunResult): void => {
      if (settled) return
      settled = true
      clearTimeout(timer)
      resolve(result)
    }
    const timer = setTimeout(() => {
      finish({
        code: null,
        stdout: stdout.join(''),
        stderr: stderr.join(''),
        error: `${program} 超时（>${timeoutMs}ms）`,
      })
      child.kill('SIGKILL')
    }, timeoutMs)

    child.stdout?.on('data', (chunk: unknown) => {
      if (length >= OUTPUT_LIMIT) return
      const text = String(chunk)
      length += text.length
      stdout.push(text)
    })
    child.stderr?.on('data', (chunk: unknown) => {
      stderr.push(String(chunk))
    })
    child.onClose((code) => {
      finish({ code, stdout: stdout.join(''), stderr: stderr.join(''), error: null })
    })
    child.onError((error) => {
      finish({ code: null, stdout: stdout.join(''), stderr: stderr.join(''), error: errMsg(error) })
    })
    // 无论有没有 stdin 正文都关掉它：CLI 以 stdin 关闭作为「输入结束」的信号
    if (child.stdin !== null && stdin !== undefined && stdin !== '') child.stdin.write(stdin)
    child.stdin?.end()
  })
}

function parseJson(text: string): unknown {
  try {
    return JSON.parse(text)
  } catch {
    return null
  }
}

export function failureOf(text: string): string | null {
  const parsed = parseJson(text)
  if (parsed === null || typeof parsed !== 'object' || Array.isArray(parsed)) return null
  const record = parsed as Record<string, unknown>
  if (record['ok'] !== false && record['error'] === undefined) return null
  const error = record['error']
  if (error !== null && typeof error === 'object') {
    const message = (error as Record<string, unknown>)['message']
    if (typeof message === 'string' && message.trim() !== '') return message.trim()
  }
  return tail(JSON.stringify(error ?? record), ERROR_TAIL)
}

/** CLI 的进度日志行（`[lark-cli] …`）不是错误：错误文本里先把它们剔掉，只留真正的原因行。 */
export function reasonLines(text: string): string[] {
  return text
    .split(/\r?\n/u)
    .map((line) => line.trim())
    .filter((line) => line !== '' && !line.startsWith('[lark-cli]'))
}

function errorFrameOf(text: string): string | null {
  const whole = failureOf(text)
  if (whole !== null) return whole
  for (const line of text.split(/\r?\n/u)) {
    const trimmed = line.trim()
    if (!trimmed.startsWith('{')) continue
    const found = failureOf(trimmed)
    if (found !== null) return found
  }
  return null
}

/** 不能直接贴 stderr：CLI 进度日志会被误报成失败；按错误信封、过滤后原因、退出码兜底取。 */
export function exitReason(code: number | null, stdout: string, stderr: string): string {
  const frame = errorFrameOf(stdout) ?? errorFrameOf(stderr)
  if (frame !== null) return frame
  const lines = [...reasonLines(stderr), ...reasonLines(stdout)]
  if (lines.length === 0) {
    return `lark-cli 退出码 ${code ?? '未知'}，没有给出原因：稍后再试一次；反复失败就重新发起登录`
  }
  return tail(lines.join('\n'), ERROR_TAIL)
}

export function parseConfigShow(text: string): {
  workspace: string | null
  appId: string | null
  configPath: string | null
} {
  const start = text.indexOf('{')
  const end = text.lastIndexOf('}')
  const body = start >= 0 && end > start ? parseJson(text.slice(start, end + 1)) : null
  const record =
    body !== null && typeof body === 'object' && !Array.isArray(body)
      ? (body as Record<string, unknown>)
      : {}
  const pick = (key: string): string | null => {
    const value = record[key]
    return typeof value === 'string' && value !== '' ? value : null
  }
  const pathMatch = /Config file path:\s*(.+)$/mu.exec(text)
  return {
    workspace: pick('workspace'),
    appId: pick('appId'),
    configPath: pathMatch?.[1]?.trim() ?? null,
  }
}

export function parseWhoami(text: string): {
  appId: string | null
  identity: string | null
  available: boolean
  tokenStatus: string | null
  profile: string | null
} {
  const parsed = parseJson(text)
  const record =
    parsed !== null && typeof parsed === 'object' && !Array.isArray(parsed)
      ? (parsed as Record<string, unknown>)
      : {}
  const pick = (key: string): string | null => {
    const value = record[key]
    return typeof value === 'string' && value !== '' ? value : null
  }
  return {
    appId: pick('appId'),
    identity: pick('identity'),
    available: record['available'] === true,
    tokenStatus: pick('tokenStatus'),
    profile: pick('profile'),
  }
}

export function parseProfiles(text: string): LarkProfileView[] {
  const parsed = parseJson(text)
  if (!Array.isArray(parsed)) return []
  const rows: LarkProfileView[] = []
  for (const item of parsed) {
    if (item === null || typeof item !== 'object' || Array.isArray(item)) continue
    const record = item as Record<string, unknown>
    const name = typeof record['name'] === 'string' ? record['name'] : ''
    if (name === '') continue
    rows.push({
      name,
      appId: typeof record['appId'] === 'string' ? record['appId'] : name,
      brand: typeof record['brand'] === 'string' ? record['brand'] : 'feishu',
      active: record['active'] === true,
      user: typeof record['user'] === 'string' && record['user'] !== '' ? record['user'] : null,
      tokenStatus:
        typeof record['tokenStatus'] === 'string' && record['tokenStatus'] !== ''
          ? record['tokenStatus']
          : null,
    })
  }
  return rows
}

export function parseLoginStart(text: string): LarkLoginStart {
  const failure = failureOf(text)
  if (failure !== null) return { ok: false, error: failure }
  const parsed = parseJson(text)
  const record =
    parsed !== null && typeof parsed === 'object' && !Array.isArray(parsed)
      ? (parsed as Record<string, unknown>)
      : {}
  const url = record['verification_url']
  const code = record['device_code']
  if (typeof url !== 'string' || url === '' || typeof code !== 'string' || code === '') {
    return { ok: false, error: '登录没有返回验证链接，稍后重试' }
  }
  const expires = record['expires_in']
  return {
    ok: true,
    verificationUrl: url,
    deviceCode: code,
    ...(typeof expires === 'number' ? { expiresIn: expires } : {}),
  }
}

export function profileArgs(profile: string | null): string[] {
  return profile === null ? [] : ['--profile', profile]
}

/** IPC 边界的动作白名单：renderer 的 action 是外部输入。 */
const ACTIONS = [
  'status',
  'add-profile',
  'login-start',
  'login-poll',
  'logout',
  'remove-profile',
] as const

/** 类型守卫收窄联合值，使下方 switch 可穷尽而不需要不可达的 default。 */
const isActionName = (value: string): value is LarkAdminAction['action'] =>
  (ACTIONS as readonly string[]).includes(value)

/** 非法输入返回 null 而不抛给 IPC，坏请求不应让窗口看到异常栈。 */
export function asLarkAction(value: unknown): LarkAdminAction | null {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) return null
  const record = value as Record<string, unknown>
  const action = record['action']
  if (typeof action !== 'string' || !isActionName(action)) return null
  const text = (key: string): string | null => {
    const raw = record[key]
    if (raw === undefined) return null
    return typeof raw === 'string' ? raw : null
  }
  const malformed = (key: string): boolean =>
    record[key] !== undefined && typeof record[key] !== 'string'
  switch (action) {
    case 'status':
      return { action: 'status' }
    case 'add-profile': {
      if (malformed('name') || malformed('appId') || malformed('secret') || malformed('brand')) {
        return null
      }
      const name = text('name')
      const appId = text('appId')
      const secret = text('secret')
      if (name === null || appId === null || secret === null) return null
      const brand = text('brand')
      return {
        action: 'add-profile',
        name,
        appId,
        secret,
        ...(brand === null ? {} : { brand }),
      }
    }
    case 'login-start': {
      if (malformed('profile') || malformed('domain')) return null
      const profile = text('profile')
      const domain = text('domain')
      return {
        action: 'login-start',
        ...(profile === null ? {} : { profile }),
        ...(domain === null ? {} : { domain }),
      }
    }
    case 'login-poll': {
      if (malformed('profile') || malformed('deviceCode')) return null
      const profile = text('profile')
      const deviceCode = text('deviceCode')
      if (deviceCode === null) return null
      return { action: 'login-poll', deviceCode, ...(profile === null ? {} : { profile }) }
    }
    case 'logout': {
      if (malformed('profile')) return null
      const profile = text('profile')
      return { action: 'logout', ...(profile === null ? {} : { profile }) }
    }
    case 'remove-profile': {
      const name = text('name')
      if (name === null || malformed('name')) return null
      return { action: 'remove-profile', name }
    }
  }
}

export async function runLarkAction<A extends LarkAdminAction>(
  admin: LarkAdmin,
  action: A,
): Promise<LarkAdminResults[A['action']]> {
  switch (action.action) {
    case 'status':
      return (await admin.status()) as LarkAdminResults[A['action']]
    case 'add-profile':
      return (await admin.addProfile({
        name: action.name,
        appId: action.appId,
        secret: action.secret,
        ...(action.brand === undefined ? {} : { brand: action.brand }),
      })) as LarkAdminResults[A['action']]
    case 'login-start':
      return (await admin.loginStart({
        ...(action.profile === undefined ? {} : { profile: action.profile }),
        ...(action.domain === undefined ? {} : { domain: action.domain }),
      })) as LarkAdminResults[A['action']]
    case 'login-poll':
      return (await admin.loginPoll({
        deviceCode: action.deviceCode,
        ...(action.profile === undefined ? {} : { profile: action.profile }),
      })) as LarkAdminResults[A['action']]
    case 'remove-profile':
      return (await admin.removeProfile({
        name: action.name,
      })) as LarkAdminResults[A['action']]
    default:
      return (await admin.logout({
        ...(action.profile === undefined ? {} : { profile: action.profile }),
      })) as LarkAdminResults[A['action']]
  }
}

export function createLarkAdmin(options: LarkAdminOptions = {}): LarkAdmin {
  const spawn = options.spawn ?? defaultSpawn
  const hostEnv = options.env ?? process.env
  const timeoutMs = options.timeoutMs ?? LARK_ADMIN_TIMEOUT_MS
  const log = options.log ?? ((line: string): void => console.warn(line))
  const program = 'lark-cli'

  const ownEnv: NodeJS.ProcessEnv = { ...hostEnv }
  for (const key of LARK_ENV_UNSET) delete ownEnv[key]

  const call = async (args: string[], stdin?: string): Promise<RunResult> =>
    run(spawn, ownEnv, program, args, stdin, timeoutMs)

  /** 带其它 agent 身份变量的宿主环境也探一次，仅用于对比。 */
  const foreignOf = async (): Promise<{
    workspace: string | null
    appId: string | null
  } | null> => {
    const hasForeign = LARK_ENV_UNSET.some((key) => {
      const value = hostEnv[key]
      return typeof value === 'string' && value !== ''
    })
    if (!hasForeign) return null
    const result = await run(spawn, hostEnv, program, ['config', 'show'], undefined, timeoutMs)
    if (result.error !== null) return null
    const parsed = parseConfigShow(result.stdout)
    if (parsed.workspace === null && parsed.appId === null) return null
    return { workspace: parsed.workspace, appId: parsed.appId }
  }

  /** 登录后复查：设备码轮询可能「一 token 到手就写存储失败 / 抢锁超时」而非零退出 */
  const tokenReadyOf = async (profile: string | null): Promise<boolean> => {
    const probe = await call([...profileArgs(profile), 'whoami'])
    if (probe.error !== null || probe.code !== 0) return false
    const parsed = parseWhoami(probe.stdout)
    return parsed.available && parsed.tokenStatus !== null
  }

  return {
    async status() {
      const empty: LarkStatusView = {
        ok: false,
        program: null,
        error: null,
        workspace: null,
        appId: null,
        identity: null,
        available: false,
        tokenStatus: null,
        profiles: [],
        foreign: null,
        conflict: false,
        hint: null,
      }
      const resolved = resolveExecutable(program)
      if (resolved.path === null) {
        return {
          ...empty,
          error: `找不到 lark-cli：${resolved.error ?? '未在 PATH 中'}`,
          hint: '先安装 lark-cli 并执行一次登录（npm i -g @larksuite/cli && lark-cli auth login）',
        }
      }

      const [show, who, list] = await Promise.all([
        call(['config', 'show']),
        call(['whoami']),
        call(['profile', 'list']),
      ])
      const showParsed = show.error === null ? parseConfigShow(show.stdout) : null
      const whoParsed = who.error === null ? parseWhoami(who.stdout) : null
      const foreign = await foreignOf()
      const appId = whoParsed?.appId ?? showParsed?.appId ?? null
      const conflict = foreign !== null && appId !== null && foreign.appId === appId
      const profiles = list.error === null ? parseProfiles(list.stdout) : []
      const failure = show.error ?? who.error ?? list.error

      return {
        ok: failure === null,
        program: resolved.path,
        error: failure,
        workspace: showParsed?.workspace ?? null,
        appId,
        identity: whoParsed?.identity ?? null,
        available: whoParsed?.available === true,
        tokenStatus: whoParsed?.tokenStatus ?? null,
        profiles,
        foreign,
        conflict,
        hint:
          failure !== null
            ? '先执行一次 `lark-cli auth login`（或下面的登录按钮），再回来看状态'
            : conflict
              ? '工作台与别的 agent 用的是同一个飞书应用：两边会抢同一条事件长连接。给工作台换一个应用（新建连接）'
              : profiles.length === 0
                ? '本机还没有飞书 profile：先在飞书开放平台建一个自建应用，再在这里新建连接'
                : null,
      }
    },

    async addProfile(input) {
      const name = input.name.trim()
      const appId = input.appId.trim()
      if (!LARK_PROFILE_PATTERN.test(name)) {
        return { ok: false, error: '连接标识只能用字母、数字、下划线、连字符与点（≤64 字）' }
      }
      if (!LARK_APP_ID_PATTERN.test(appId)) {
        return { ok: false, error: 'App ID 形状不对（应形如 cli_xxxxxxxx）' }
      }
      if (input.secret.trim() === '') return { ok: false, error: 'App Secret 不能为空' }

      const result = await call(
        [
          'profile',
          'add',
          '--name',
          name,
          '--app-id',
          appId,
          '--brand',
          input.brand === 'lark' ? 'lark' : 'feishu',
          '--app-secret-stdin',
        ],
        input.secret.trim(),
      )
      if (result.error !== null) return { ok: false, error: result.error }
      const failure = failureOf(result.stdout) ?? failureOf(result.stderr)
      if (failure !== null) return { ok: false, error: failure }
      if (result.code !== 0) {
        return { ok: false, error: exitReason(result.code, result.stdout, result.stderr) }
      }
      log(`[lark-admin] 已新建 profile ${name}（app ${appId}）`)
      return { ok: true }
    },

    async loginStart(input) {
      const profile = input.profile?.trim() ?? ''
      if (profile !== '' && !LARK_PROFILE_PATTERN.test(profile)) {
        return { ok: false, error: 'profile 名非法' }
      }
      const domain = input.domain?.trim() ?? ''
      const args = [
        ...profileArgs(profile === '' ? null : profile),
        'auth',
        'login',
        '--no-wait',
        '--json',
        '--domain',
        domain === '' ? 'im' : domain,
      ]
      const result = await call(args, '')
      if (result.error !== null) return { ok: false, error: result.error }
      if (result.code !== 0) {
        // stdout 里可能已经带着链接（CLI 先打印再非零退出）：能解析就照样算给出链接
        const parsed = parseLoginStart(result.stdout)
        if (parsed.ok) return parsed
        return { ok: false, error: exitReason(result.code, result.stdout, result.stderr) }
      }
      return parseLoginStart(result.stdout)
    },

    async loginPoll(input) {
      const profile = input.profile?.trim() ?? ''
      if (profile !== '' && !LARK_PROFILE_PATTERN.test(profile)) {
        return { ok: false, error: 'profile 名非法' }
      }
      if (input.deviceCode.trim() === '') return { ok: false, error: '缺少 device code' }
      const result = await call(
        [
          ...profileArgs(profile === '' ? null : profile),
          'auth',
          'login',
          '--device-code',
          input.deviceCode.trim(),
          '--json',
        ],
        '',
      )
      if (result.error !== null) return { ok: false, error: result.error }
      const failure = failureOf(result.stdout) ?? failureOf(result.stderr)
      if (failure !== null) return { ok: false, error: failure }
      if (result.code !== 0) {
        // 非零退出不等于登录未成功：CLI 可能在拿到 token 后写存储失败；复查 token 再定。
        if (await tokenReadyOf(profile === '' ? null : profile)) return { ok: true }
        return { ok: false, error: exitReason(result.code, result.stdout, result.stderr) }
      }
      return { ok: true }
    },

    async logout(input) {
      const profile = input.profile?.trim() ?? ''
      if (profile !== '' && !LARK_PROFILE_PATTERN.test(profile)) {
        return { ok: false, error: 'profile 名非法' }
      }
      const result = await call(
        [...profileArgs(profile === '' ? null : profile), 'auth', 'logout'],
        '',
      )
      if (result.error !== null) return { ok: false, error: result.error }
      const failure = failureOf(result.stdout) ?? failureOf(result.stderr)
      if (failure !== null) return { ok: false, error: failure }
      if (result.code !== 0) {
        return { ok: false, error: exitReason(result.code, result.stdout, result.stderr) }
      }
      return { ok: true }
    },

    async removeProfile(input) {
      const name = input.name.trim()
      if (!LARK_PROFILE_PATTERN.test(name)) {
        return { ok: false, error: 'profile 名非法' }
      }
      // 位置参数：`lark-cli profile remove <name>`，不带 `--profile`（那是指「用哪个 profile 跑」）
      const result = await call(['profile', 'remove', name], '')
      if (result.error !== null) return { ok: false, error: result.error }
      const failure = failureOf(result.stdout) ?? failureOf(result.stderr)
      if (failure !== null) return { ok: false, error: failure }
      if (result.code !== 0) {
        return { ok: false, error: exitReason(result.code, result.stdout, result.stderr) }
      }
      log(`[lark-admin] 已删除 profile ${name}`)
      return { ok: true }
    },
  }
}
