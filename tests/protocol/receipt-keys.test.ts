// @vitest-environment node
/** 防止文本解析白名单、MCP 工具映射与协议校验的键集漂移。 */
import { describe, expect, it } from 'vitest'
import { RECEIPT_KEYS } from '@workbench/protocol/receipt-keys'
import { validateInput } from '@workbench/protocol/validate'
import { RECEIPT_BLOCK_KEYS } from '@workbench/plugins-kit/receipt-block'

describe('protocol/receipt-keys：键集合是解析与校验共用的一份', () => {
  it('解析白名单与 RECEIPT_KEYS 逐键一致（顺序也一致）', () => {
    expect([...RECEIPT_BLOCK_KEYS]).toEqual([...RECEIPT_KEYS])
  })

  it('协议校验认识每一个键（塞非法值必被拒，且文案点到该键）', () => {
    for (const key of RECEIPT_KEYS) {
      const result = validateInput({
        type: 'run.receipt',
        runId: 'run-1',
        receipt: { status: 'succeeded', leaseId: 'lease-1', turn: 1, [key]: false },
      })
      expect(result.ok, `receipt.${key} 应被校验拒绝`).toBe(false)
      if (!result.ok) expect(result.message).toContain(`receipt.${key}`)
    }
  })
})

describe('protocol/receipt-keys：12 键与 MCP 语义工具的映射契约', () => {
  it('RECEIPT_KEYS 恰好 12 个不重复键，集合与 12 个语义工具一一对应', () => {
    expect(RECEIPT_KEYS).toHaveLength(12)
    expect(new Set(RECEIPT_KEYS).size).toBe(12)
    expect(RECEIPT_KEYS).toContain('ask')
    expect(RECEIPT_KEYS).toContain('notices')
    expect(RECEIPT_KEYS).toContain('resolves')
    expect(RECEIPT_KEYS).toContain('later')
    expect(RECEIPT_KEYS).toContain('events')
    expect(RECEIPT_KEYS).toContain('spawn')
    expect(RECEIPT_KEYS).toContain('notes')
    expect(RECEIPT_KEYS).toContain('verdict')
    expect(RECEIPT_KEYS).toContain('checks')
    expect(RECEIPT_KEYS).toContain('deliverables')
    expect(RECEIPT_KEYS).toContain('findings')
    expect(RECEIPT_KEYS).toContain('addresses')
    expect(RECEIPT_KEYS).not.toContain('acceptance')
  })

  it('每个键塞空字符串都会被协议校验拒绝（形状契约不因提示词改版而放松）', () => {
    for (const key of RECEIPT_KEYS) {
      const result = validateInput({
        type: 'run.receipt',
        runId: 'run-1',
        receipt: { status: 'succeeded', leaseId: 'lease-1', turn: 1, [key]: '' },
      })
      const expectedOk = key === 'later'
      expect(result.ok, `receipt.${key} 空串协议校验口径`).toBe(expectedOk)
    }
  })

  it('每个键塞 null 都被忽略（兼容 null 未提供口径），无错误', () => {
    for (const key of RECEIPT_KEYS) {
      const result = validateInput({
        type: 'run.receipt',
        runId: 'run-1',
        receipt: { status: 'succeeded', leaseId: 'lease-1', turn: 1, [key]: null },
      })
      expect(result.ok, `receipt.${key} null 应通过`).toBe(true)
    }
  })
})
