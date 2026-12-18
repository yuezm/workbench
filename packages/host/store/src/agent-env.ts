/** 脏 JSON 按无环境归一，避免一条手改或旧导入的脏行拖垮 agents.all 视图。 */
export function parseAgentEnv(text: string | null | undefined): Record<string, string> {
  if (text === null || text === undefined || text.trim() === '') return {}
  try {
    const parsed: unknown = JSON.parse(text)
    return typeof parsed === 'object' && parsed !== null && !Array.isArray(parsed)
      ? (parsed as Record<string, string>)
      : {}
  } catch {
    return {}
  }
}
