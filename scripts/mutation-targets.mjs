/** 清单只在这里维护，避免 Stryker 配置漂移收窄范围；只变异纯逻辑，排除无分支代码与 IO 边界。 */

export const SCAN_ROOTS = ['packages/core/kernel/src', 'packages/core/protocol/src']

export const SCAN_EXCLUDE = [
  'packages/core/kernel/src/core/types.ts', // 类型定义
  'packages/core/kernel/src/decide.ts', // 纯命令路由（规则都在 commands/*）
  'packages/core/kernel/src/scopes/view-spec.ts', // 纯查表
  'packages/core/protocol/src/entities.ts', // 类型定义
  'packages/core/protocol/src/facts.ts', // 类型 + 常量
  'packages/core/protocol/src/commands.ts', // 命令契约
  'packages/core/protocol/src/inputs.ts',
  'packages/core/protocol/src/ipc.d.ts', // 声明文件（IPC 类型，无运行时）
  'packages/core/protocol/src/views.ts',
  'packages/core/protocol/src/plugins.ts',
  'packages/core/protocol/src/rules.ts',
  'packages/core/protocol/src/review.ts',
  'packages/core/protocol/src/thread.ts',
  'packages/core/protocol/src/task-comment.ts',
  'packages/core/protocol/src/receipt-keys.ts',
  'packages/core/protocol/src/channels.ts',
  'packages/core/protocol/src/manifest.ts',
  'packages/core/protocol/src/executor.ts',
  'packages/core/protocol/src/worker.ts',
  'packages/core/protocol/src/model-id.ts',
  'packages/core/protocol/src/plugin-host.ts', // 插件宿主契约校验（IO 边界，mock 会吸收变异）
]

/** Stryker 不支持排除清单，故展开为包含加否定 glob，且否定必须排在包含之后。 */
export function mutateGlobs() {
  return [...SCAN_ROOTS.map((root) => `${root}/**/*.ts`), ...SCAN_EXCLUDE.map((file) => `!${file}`)]
}

export function isMutable(relativePath) {
  const file = relativePath.replace(/\\/g, '/')
  if (!file.endsWith('.ts')) return false
  if (/\.(test|spec)\.ts$/.test(file)) return false
  if (!SCAN_ROOTS.some((root) => file.startsWith(`${root}/`))) return false
  return !SCAN_EXCLUDE.includes(file)
}
