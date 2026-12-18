export function tail(text: string, limit: number): string {
  return text.length > limit ? '…' + text.slice(-limit) : text
}

export function withStderr(message: string, stderr: string, tag = 'dsh stderr'): string {
  const tailText = stderr.trim()
  return tailText ? `${message}\n[${tag}]\n${tailText}` : message
}

export function extractSemver(text: string): string | null {
  const match = /(\d+\.\d+\.\d+(?:[-+][0-9A-Za-z.-]+)?)/.exec(text)
  return match?.[1] ?? null
}
