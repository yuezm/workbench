/** 输出与错误信息脱敏：已知密文按长度降序替换成 ***，避免短密文先替换把长密文切碎。 */
export function redactSecrets(text: string, secrets: readonly string[]): string {
  const ordered = [...new Set(secrets.filter((secret) => secret !== ''))].sort(
    (left, right) => right.length - left.length,
  )
  let out = text
  for (const secret of ordered) out = out.split(secret).join('***')
  return out
}
