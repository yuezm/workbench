/** 回执键全集：command 脚本围栏解析与回执字段过滤共用，避免漂移。 */

export const RECEIPT_KEYS = [
  'ask',
  'notices',
  'resolves',
  'later',
  'events',
  'spawn',
  'notes',
  'verdict',
  'checks',
  'deliverables',
  'findings',
  'addresses',
] as const

export type ReceiptKey = (typeof RECEIPT_KEYS)[number]
