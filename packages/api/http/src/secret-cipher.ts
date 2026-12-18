/** 主密钥 32 字节随机、文件 0600；密文 v1.iv.tag.ciphertext 带版本，解密失败绝不带明文或密文；主密钥丢失只能重填 secret。 */
import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto'
import { chmodSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import type { SecretCipher } from '@workbench/host/plugins/settings'

export const KEY_BYTES = 32
export const KEY_FILE = 'secret.key'
export const CIPHER_VERSION = 'v1'
export const IV_BYTES = 12
export const TAG_BYTES = 16

const base64url = (buffer: Buffer): string => buffer.toString('base64url')
const fromBase64url = (text: string): Buffer => Buffer.from(text, 'base64url')

export function encryptWithKey(key: Buffer, plain: string): string {
  const iv = randomBytes(IV_BYTES)
  const cipher = createCipheriv('aes-256-gcm', key, iv)
  const ciphertext = Buffer.concat([cipher.update(plain, 'utf8'), cipher.final()])
  const tag = cipher.getAuthTag()
  return [CIPHER_VERSION, base64url(iv), base64url(tag), base64url(ciphertext)].join('.')
}

/** 格式、版本或 tag 不符即抛错，错误文案不含内容。 */
export function decryptWithKey(key: Buffer, payload: string): string {
  const parts = payload.split('.')
  if (parts.length !== 4 || parts[0] !== CIPHER_VERSION) {
    throw new Error('密文格式不受支持')
  }
  const iv = fromBase64url(parts[1] ?? '')
  const tag = fromBase64url(parts[2] ?? '')
  const ciphertext = fromBase64url(parts[3] ?? '')
  if (iv.length !== IV_BYTES || tag.length !== TAG_BYTES) throw new Error('密文格式不受支持')
  const decipher = createDecipheriv('aes-256-gcm', key, iv)
  decipher.setAuthTag(tag)
  return Buffer.concat([decipher.update(ciphertext), decipher.final()]).toString('utf8')
}

export interface KeyIO {
  exists?: (file: string) => boolean
  read?: (file: string) => Buffer
  write?: (file: string, data: Buffer) => void
  chmod?: (file: string, mode: number) => void
  mkdir?: (dir: string) => void
  random?: (size: number) => Buffer
}

/** 启动期独占写，直接以 0600 落盘不再 rename；崩在写入中留下短文件时下次发现长度不对就重建，不把空文件当密钥。 */
export function loadOrCreateKey(file: string, io: KeyIO = {}): Buffer {
  const exists = io.exists ?? existsSync
  const read = io.read ?? ((target: string) => readFileSync(target))
  const write =
    io.write ??
    ((target: string, data: Buffer) => {
      // 先写再 chmod：文件不存在时 chmod 会报 ENOENT。
      writeFileSync(target, data, { mode: 0o600 })
      try {
        chmodSync(target, 0o600)
      } catch {
        // 部分文件系统（FAT/容器卷）不支持改权限；写入已带 mode，尽力而为。
      }
    })
  const mkdir = io.mkdir ?? ((dir: string) => mkdirSync(dir, { recursive: true }))
  const random = io.random ?? ((size: number) => randomBytes(size))

  if (exists(file)) {
    const current = read(file)
    if (current.length === KEY_BYTES) return current
    // 空文件或被截断就重建密钥；旧密文解不开，可重填 secret。
  }
  mkdir(path.dirname(file))
  const key = random(KEY_BYTES)
  write(file, key)
  return key
}

export interface LocalCipherOptions {
  keyFile: string
  io?: KeyIO
  /** 密钥不可用只记一行日志，绝不含任何密钥内容。 */
  log?: (line: string) => void
}

export interface LocalCipher extends SecretCipher {
  readonly keyFile: string
}

/** 懒加载主密钥：数据目录暂时不可写不该阻断启动，只有真正写 secret 时才要求可读的失败。 */
export function createLocalCipher(options: LocalCipherOptions): LocalCipher {
  let key: Buffer | null = null
  let logged = false
  const log = options.log ?? ((): void => undefined)

  const ensure = (): Buffer => {
    if (key !== null) return key
    try {
      key = loadOrCreateKey(options.keyFile, options.io)
      return key
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error)
      // 同一原因只记一次，避免 available() 后紧跟 encrypt() 刷两条重复日志。
      if (!logged) {
        logged = true
        log(`插件密钥不可用（${options.keyFile}）：${message}`)
      }
      throw new Error(`插件密钥不可用：${message}`, { cause: error })
    }
  }

  return {
    keyFile: options.keyFile,
    available: () => {
      try {
        ensure()
        return true
      } catch {
        return false
      }
    },
    encrypt: (plain) => encryptWithKey(ensure(), plain),
    decrypt: (cipher) => decryptWithKey(ensure(), cipher),
  }
}
