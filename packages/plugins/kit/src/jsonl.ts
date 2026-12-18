/** 只接受 JSON 对象；非对象、数组、标量或非法 JSON 一律返回 null。 */
export function parseFrame<T extends object = Record<string, unknown>>(line: string): T | null {
  try {
    const value: unknown = JSON.parse(line)
    if (!value || typeof value !== 'object' || Array.isArray(value)) return null
    return value as T
  } catch {
    return null
  }
}

/** 流式 chunk 切成行，跳过空行并容忍 CRLF；与 host/process 实现等价，因插件不能 import host 而独立。 */
export function createLineReader(onLine: (line: string) => void): {
  push(chunk: string): void
  flush(): void
} {
  let buffer = ''
  const drain = (): void => {
    let index = buffer.indexOf('\n')
    while (index >= 0) {
      const line = buffer.slice(0, index).replace(/\r$/, '')
      buffer = buffer.slice(index + 1)
      if (line.trim().length > 0) onLine(line)
      index = buffer.indexOf('\n')
    }
  }
  return {
    push(chunk: string): void {
      buffer += chunk
      drain()
    },
    flush(): void {
      const rest = buffer.replace(/\r$/, '').trim()
      buffer = ''
      if (rest.length > 0) onLine(rest)
    },
  }
}

export function frameErrorText(frame: {
  error?: { code?: string; message?: string } | null
}): string {
  const code = frame.error?.code?.trim() ?? ''
  const message = frame.error?.message?.trim() ?? ''
  if (code && message) return `${code}: ${message}`
  return code || message
}
