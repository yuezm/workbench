/** 工作区主分支（git 分支名）：形状校验与宿主环境键，协议/内核/界面共用同一口径（不做仓库 IO）。 */
export const MAIN_BRANCH_LIMITS = { maxChars: 200 } as const

/** 宿主把当前工作区主分支注入执行器子进程的环境变量键。 */
export const MAIN_BRANCH_ENV_KEY = 'WORKBENCH_MAIN_BRANCH'

/** 空白与 git 分支名禁用字符（`~ ^ : ? * [ \\`）。 */
const FORBIDDEN_CHARS = /[\s~^:?*[\\]/

const isControlChar = (ch: string): boolean => {
  const code = ch.charCodeAt(0)
  return code < 0x20 || code === 0x7f
}

/**
 * 合法 git 分支名形状：非空、≤200 字符；不得含空白/控制字符/`~ ^ : ? * [ \\`、`..`、`@{`、`//`；
 * 不得为 `@`、不得以 `-` 开头、不得以 `/` 或 `.` 开头/结尾、不得以 `.lock` 结尾、任一路径段不得以 `.` 开头。
 * 只校形状，不检查仓库/远端是否存在该分支。
 */
export function isValidBranchName(value: string): boolean {
  if (value.length === 0 || value.length > MAIN_BRANCH_LIMITS.maxChars) return false
  if (FORBIDDEN_CHARS.test(value)) return false
  for (const ch of value) if (isControlChar(ch)) return false
  if (value === '@') return false
  if (value.startsWith('-') || value.startsWith('.') || value.startsWith('/')) return false
  if (value.endsWith('.') || value.endsWith('/') || value.endsWith('.lock')) return false
  if (value.includes('..') || value.includes('@{') || value.includes('//')) return false
  return value.split('/').every((segment) => segment !== '' && !segment.startsWith('.'))
}
