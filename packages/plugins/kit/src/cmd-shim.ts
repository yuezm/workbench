/**
 * Windows `.cmd` / `.bat` 垫片解析（纯函数，零 IO）：
 * - 支持三类常见垫片：`node + 脚本`、纯 `.exe`、带固定前缀参数的 `.exe`（如 hermes.cmd 的 `python.exe -I -c "..." %*`）；
 * - 解析成功即可绕开 cmd.exe 直接 spawn，避免吞双引号、展开 `%VAR%` 或把 `&` 解释成新命令。
 */

export interface ResolvedShimTarget {
  command: string
  /** 垫片内置的固定参数（排在调用方 args 之前）。 */
  args: string[]
}

const SHIM_SCRIPT_PATTERN = /"([^"\r\n]+\.(?:cjs|mjs|js))"/gu
const CMD_META_RE = /["&|%^<>\r\n]/u

/** cmd.exe 二次解释参数时会引发破坏或拼接执行的字符（双引号、管道符、% 变量展开等）。 */
export function hasCmdMetaChars(arg: string): boolean {
  return CMD_META_RE.test(arg)
}

function expandShimPath(raw: string, shimDir: string): string {
  // 三种写法统一替换为带尾斜杠的目录，再合并连续斜杠并归一为反斜杠
  const base = shimDir.replace(/[\\/]+$/u, '')
  return raw
    .replace(/%~dp0%?|%dp0%/giu, () => `${base}/`)
    .replace(/\\/g, '/')
    .replace(/\/{2,}/g, '/')
    .replace(/\//g, '\\')
}

/** 按双引号切分一行命令为 token；引号未闭合返回 null。 */
function tokenizeQuotedLine(line: string): string[] | null {
  const tokens: string[] = []
  let i = 0
  const len = line.length
  while (i < len) {
    while (i < len && /\s/u.test(line[i])) i += 1
    if (i >= len) break
    let token = ''
    while (i < len && !/\s/u.test(line[i])) {
      const ch = line[i]
      if (ch === '"') {
        i += 1
        const close = line.indexOf('"', i)
        if (close < 0) return null
        token += line.slice(i, close)
        i = close + 1
      } else {
        // 引号外的连接符/管道符表示拼接了第二条命令，不能折叠成单进程
        if (ch === '&' || ch === '|' || ch === '<' || ch === '>') return null
        token += ch
        i += 1
      }
    }
    tokens.push(token)
  }
  return tokens
}

/**
 * 从 `.cmd`/`.bat` 文本解析垫片目标；hasLocalNode 表示垫片同目录是否存在 node.exe。
 * 无法安全识别时返回 null，由调用方决定回退策略。
 */
export function resolveShimTargetText(
  shimPath: string,
  text: string,
  hasLocalNode: boolean,
): ResolvedShimTarget | null {
  if (!/\.(cmd|bat)$/iu.test(shimPath)) return null
  const shimDir = shimPath.replace(/[\\/][^\\/]*$/u, '')
  // 1) JS 脚本型垫片（`node.exe script.cjs` 或 npm `%_prog% "%dp0%\x.js"`）：优先折成 node + 脚本
  const script = [...text.matchAll(SHIM_SCRIPT_PATTERN)]
    .map(([, raw]) => expandShimPath(raw, shimDir))
    .at(-1)
  if (script !== undefined) {
    if (!/^[A-Za-z]:\\/u.test(script)) return null
    const localNode = `${shimDir}\\node.exe`
    const command = hasLocalNode ? localNode : 'node'
    return { command, args: [script] }
  }

  // 2) `.exe` 型垫片：找出含 `%*`（参数转发）且 exe 后只跟固定参数的命令行
  const lines = text.split(/\r?\n/u)
  for (const rawLine of lines) {
    const trimmed = rawLine.trim()
    if (trimmed.toLowerCase().startsWith('rem ') || trimmed.startsWith('@')) continue
    let line = trimmed
    if (line.includes('%*')) {
      const starIndex = line.lastIndexOf('%*')
      if (line.slice(starIndex + 2).trim() !== '') continue
      line = line.slice(0, starIndex)
    }
    const tokens = tokenizeQuotedLine(line)
    if (tokens === null || tokens.length === 0) continue
    const first = expandShimPath(tokens[0], shimDir)
    if (!/^[A-Za-z]:\\.+\.exe$/iu.test(first)) continue
    const fixedArgs: string[] = []
    let unsafe = false
    for (const token of tokens.slice(1)) {
      const expanded = expandShimPath(token, shimDir)
      // 除已展开的 %~dp0 / %dp0% 外，剩余的 % / !（变量展开）或 ^（转义）不能安全内联
      if (expanded.includes('%') || expanded.includes('!') || expanded.includes('^')) {
        unsafe = true
        break
      }
      fixedArgs.push(expanded)
    }
    if (unsafe) return null
    return { command: first, args: fixedArgs }
  }
  return null
}
