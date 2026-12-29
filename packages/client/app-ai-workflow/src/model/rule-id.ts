/** 规则 id 由 renderer 生成（内核只校验唯一）；无 WebCrypto 时退化为时间戳 + 计数。 */
let fallbackRuleId = 0
export function newRuleId(): string {
  const cryptoApi = (globalThis as { crypto?: { randomUUID?: () => string } }).crypto
  if (typeof cryptoApi?.randomUUID === 'function') return cryptoApi.randomUUID()
  fallbackRuleId += 1
  return `rule-${Date.now()}-${fallbackRuleId}`
}
