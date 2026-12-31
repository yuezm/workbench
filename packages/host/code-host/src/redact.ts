/** 输出与错误信息脱敏：任何已知密文（平台凭据、连接器令牌）一律替换成 ***。 */
export function redactSecrets(
  text: string,
  secrets: readonly (string | null | undefined)[],
): string {
  let out = text
  for (const secret of secrets) {
    if (typeof secret !== 'string' || secret === '') continue
    out = out.split(secret).join('***')
  }
  return out
}
