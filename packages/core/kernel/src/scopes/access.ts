/** 权限取更窄值；独立无依赖模块，避免 mandate 与 task-effects 互相 import 成环。 */
import type { Access } from '@workbench/protocol/entities'

const ACCESS_RANK: Record<Access, number> = { read: 1, edit: 2, full: 3 }

/** 取更窄的权限：授权只会收紧，不会放宽。 */
export function narrowAccess(intended: Access, cap: Access): Access {
  return ACCESS_RANK[intended] <= ACCESS_RANK[cap] ? intended : cap
}
