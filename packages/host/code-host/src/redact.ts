import { CONNECTOR_ENV_KEYS } from '@workbench/protocol/connector'

/** 输出与错误信息脱敏：已知密文按长度降序替换成 ***，避免短密文先替换把长密文切碎。 */
export function redactSecrets(text: string, secrets: readonly string[]): string {
  const ordered = [...new Set(secrets.filter((secret) => secret !== ''))].sort(
    (left, right) => right.length - left.length,
  )
  let out = text
  for (const secret of ordered) out = out.split(secret).join('***')
  return out
}

/** 平台错误体只留短摘录并脱敏：响应里可能回显请求内容或 token。 */
export function excerpt(text: string, secret: string): string {
  return redactSecrets(text.slice(0, 300), [secret])
}

/** 子进程环境里可能出现的密文：连接器短期令牌与各平台凭据（空值不参与）。 */
export function secretsOf(env: NodeJS.ProcessEnv): string[] {
  const keys = [CONNECTOR_ENV_KEYS.tokenKey, 'GH_TOKEN', 'GITHUB_TOKEN', 'GITLAB_TOKEN']
  return keys.map((key) => (env[key] ?? '').trim()).filter((value) => value !== '')
}

export interface TextIo {
  stdout: (line: string) => void
  stderr: (line: string) => void
}

/** 按环境中的密文包装输出：stdout 与 stderr 一律脱敏后再写出。 */
export function redactingIo(env: NodeJS.ProcessEnv, io: TextIo): TextIo {
  const secrets = secretsOf(env)
  return {
    stdout: (line) => io.stdout(redactSecrets(line, secrets)),
    stderr: (line) => io.stderr(redactSecrets(line, secrets)),
  }
}
