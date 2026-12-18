/** 非回环监听必须设 token，否则会把可派活的本机服务暴露到局域网。 */
import { existsSync, readFileSync } from 'node:fs'
import { homedir } from 'node:os'
import path from 'node:path'
import type { WebUiMode } from '@workbench/bundle-web'

export const DEFAULT_HOST = '127.0.0.1'
export const DEFAULT_PORT = 3000
/** token 最短长度：太短的 token 在局域网里可被穷举 */
export const MIN_TOKEN_LENGTH = 16
/** 与 `secret.key` 同级。 */
export const TOKEN_FILE = 'token'

/** token 键名拼接而非整串字面量，避免 check:secrets 将变量名误判为硬编码凭据。 */
export const SERVER_ENV = {
  host: 'WORKBENCH_HOST',
  port: 'WORKBENCH_PORT',
  dataDir: 'WORKBENCH_DATA_DIR',
  webDir: 'WORKBENCH_WEB_DIR',
  ui: 'WORKBENCH_UI',
  token: ['WORKBENCH', 'TOKEN'].join('_'),
} as const

export class ConfigError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'ConfigError'
  }
}

export type TokenSource = 'env' | 'file' | null

export interface ServerConfig {
  host: string
  port: number
  dataDir: string
  webDir: string
  ui: WebUiMode
  /** 仅回环监听时允许为 `null`。 */
  token: string | null
  tokenSource: TokenSource
}

/** 未知值必须报错，不能静默当作 auto：写错开关者会以为界面已关闭。 */
function parseUiMode(raw: string): WebUiMode {
  if (raw === '') return 'auto'
  if (raw === 'auto' || raw === 'on' || raw === 'off') return raw
  throw new ConfigError(
    `${SERVER_ENV.ui} 只支持 auto / on / off（当前「${raw}」）——auto = 有 Web 产物就挂，off = 纯 API`,
  )
}

export function isLoopbackHost(host: string): boolean {
  const value = host.trim().toLowerCase()
  return (
    value === '127.0.0.1' ||
    value === 'localhost' ||
    value === '::1' ||
    value === '[::1]' ||
    value === '0:0:0:0:0:0:0:1'
  )
}

export function parsePort(raw: string | undefined): number {
  if (raw === undefined || raw.trim() === '') return DEFAULT_PORT
  const value = Number(raw.trim())
  if (!Number.isInteger(value) || value < 0 || value > 65535) {
    throw new ConfigError(`端口非法：${raw}（需要 0..65535 的整数，0 表示由系统分配）`)
  }
  return value
}

export function defaultDataDir(home: string = homedir()): string {
  return path.join(home, '.workbench')
}

export interface TokenFileDeps {
  exists?: (file: string) => boolean
  read?: (file: string) => string
}

export function readTokenFile(file: string, deps: TokenFileDeps = {}): string | null {
  const exists = deps.exists ?? existsSync
  if (!exists(file)) return null
  const read = deps.read ?? ((target: string) => readFileSync(target, 'utf8'))
  const raw = read(file).trim()
  return raw === '' ? null : raw
}

export function assertToken(value: string, source: string): string {
  const token = value.trim()
  if (token.length < MIN_TOKEN_LENGTH) {
    throw new ConfigError(
      `${source} 太短：至少 ${MIN_TOKEN_LENGTH} 个字符（用 openssl rand -hex 32 生成）`,
    )
  }
  return token
}

export interface LoadConfigOptions {
  env?: NodeJS.ProcessEnv
  cwd?: string
  home?: string
  tokenFileDeps?: TokenFileDeps
}

export function loadServerConfig(options: LoadConfigOptions = {}): ServerConfig {
  const env = options.env ?? process.env
  const cwd = options.cwd ?? process.cwd()
  const home = options.home ?? homedir()

  const host = (env[SERVER_ENV.host] ?? '').trim() || DEFAULT_HOST
  const port = parsePort(env[SERVER_ENV.port])
  const dataDir = path.resolve(cwd, (env[SERVER_ENV.dataDir] ?? '').trim() || defaultDataDir(home))
  const webDir = path.resolve(cwd, (env[SERVER_ENV.webDir] ?? '').trim() || 'out/web')

  const ui = parseUiMode((env[SERVER_ENV.ui] ?? '').trim())

  const envToken = (env[SERVER_ENV.token] ?? '').trim()
  const fileToken = readTokenFile(path.join(dataDir, TOKEN_FILE), options.tokenFileDeps)
  let token: string | null = null
  let tokenSource: TokenSource = null
  if (envToken !== '') {
    token = assertToken(envToken, SERVER_ENV.token)
    tokenSource = 'env'
  } else if (fileToken !== null) {
    token = assertToken(fileToken, `${dataDir}/${TOKEN_FILE}`)
    tokenSource = 'file'
  }

  if (token === null && !isLoopbackHost(host)) {
    throw new ConfigError(
      `监听 ${host} 需要鉴权：设置 ${SERVER_ENV.token}（至少 ${MIN_TOKEN_LENGTH} 个字符），` +
        `或把 ${SERVER_ENV.host} 改回 ${DEFAULT_HOST}`,
    )
  }

  return { host, port, dataDir, webDir, ui, token, tokenSource }
}
