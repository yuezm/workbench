#!/usr/bin/env node
/** 独立 stdio MCP server，仅暴露 receipt 工具；调用转结构化回执，避免文本围栏歧义/截断；仅实现 initialize/tools/list/tools/call/ping。 */
'use strict'

const readline = require('node:readline')

/** 客户端给了版本就回显，缺省时才用这个版本。 */
const DEFAULT_PROTOCOL_VERSION = '2024-11-05'
const SERVER_INFO = { name: 'workbench-receipt', version: '1.0.0' }

/** 手写镜像，须与 protocol/receipt-keys.ts 的 RECEIPT_KEYS 一致（parity 测试断言）。 */
const RECEIPT_KEYS = [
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
]

/** 手写枚举镜像（与 protocol 同源，parity 测试断言）；独立子进程 import 不到 TS 模块，不能直接复用。 */
const VERDICTS = ['pass', 'fail']
const SEVERITIES = ['blocker', 'high', 'medium', 'low']
const DISPOSITIONS = ['fixed', 'rejected', 'deferred']
// 与 COMMAND_LIMITS.gateCmd / REVIEW_LIMITS.note 同口径（镜像常量由 parity 测试盯着）。
const GATE_CMD_LIMIT = 500
const REVIEW_NOTE_LIMIT = 500

const listOf = (item) => ({ type: 'array', items: item })
const obj = (properties, required) => ({ type: 'object', properties, required })

const SCHEMA_OF = {
  ask: listOf(
    obj(
      {
        title: { type: 'string' },
        text: { type: 'string' },
        options: listOf({ type: 'string' }),
        key: { type: 'string' },
      },
      ['title', 'options'],
    ),
  ),
  notices: listOf({ type: 'string' }),
  resolves: listOf({ type: 'string' }),
  later: { type: 'string' },
  events: listOf(
    obj(
      {
        source: { type: 'string' },
        type: { type: 'string' },
        subject: { type: 'string' },
        summary: { type: 'string' },
      },
      ['source', 'type', 'subject'],
    ),
  ),
  spawn: listOf(
    obj(
      {
        subject: { type: 'string' },
        summary: { type: 'string' },
        stageId: { type: 'string' },
        key: { type: 'string' },
      },
      ['subject'],
    ),
  ),
  notes: listOf({ type: 'string' }),
  verdict: { type: 'string', enum: VERDICTS },
  checks: listOf(
    obj(
      { cmd: { type: 'string' }, exitCode: { type: 'integer' }, acceptance: { type: 'integer' } },
      ['cmd', 'exitCode'],
    ),
  ),
  deliverables: {
    type: 'object',
    properties: {
      branch: { type: 'string' },
      base: { type: 'string' },
      commits: listOf({ type: 'string' }),
      files: listOf({ type: 'string' }),
      gates: listOf(
        obj({ cmd: { type: 'string' }, exitCode: { type: 'integer' } }, ['cmd', 'exitCode']),
      ),
    },
  },
  findings: listOf(
    obj(
      {
        key: { type: 'string', maxLength: 32 },
        severity: { type: 'string', enum: SEVERITIES },
        location: { type: 'string', maxLength: 300 },
        claim: { type: 'string', maxLength: 500 },
        evidence: { type: 'string', maxLength: 2000 },
        requiredAction: { type: 'string', maxLength: 500 },
      },
      ['key', 'severity', 'claim', 'requiredAction'],
    ),
  ),
  addresses: listOf(
    obj(
      {
        findingId: { type: 'string' },
        disposition: { type: 'string', enum: DISPOSITIONS },
        checkRef: { type: 'string' },
        note: { type: 'string' },
      },
      ['findingId', 'disposition'],
    ),
  ),
}

const TOOL = {
  name: 'receipt',
  description:
    '向工作台提交本轮回执：要人拍板、知会、闸门判定、评审清单。' +
    '与在回复末尾写 ```json 回执块等价，用哪个键写哪个。键：' +
    RECEIPT_KEYS.map((key) => `\`${key}\``).join(' / '),
  inputSchema: {
    type: 'object',
    additionalProperties: true,
    properties: Object.fromEntries(RECEIPT_KEYS.map((key) => [key, SCHEMA_OF[key]])),
  },
}

const isObject = (value) => typeof value === 'object' && value !== null && !Array.isArray(value)

/** 这里只查枚举与必需形状；若照旧回“已收到”，模型会误以为已交回执，实际内核并未收到。 */
const problemsOf = (args) => {
  const problems = []
  const checkList = (key, value, each) => {
    if (value === undefined || value === null) return
    if (!Array.isArray(value)) {
      problems.push(`${key} 必须是数组`)
      return
    }
    value.forEach((entry, index) => each(entry, `${key}[${index}]`))
  }

  if (args.verdict !== undefined && args.verdict !== null && !VERDICTS.includes(args.verdict)) {
    problems.push(`verdict 只能是 ${VERDICTS.join(' / ')}（收到 ${JSON.stringify(args.verdict)}）`)
  }
  checkList('findings', args.findings, (entry, at) => {
    if (!isObject(entry)) return problems.push(`${at} 必须是对象`)
    if (!SEVERITIES.includes(entry.severity)) {
      problems.push(
        `${at}.severity 只能是 ${SEVERITIES.join(' / ')}（收到 ${JSON.stringify(entry.severity)}）`,
      )
    }
    for (const field of ['key', 'claim', 'requiredAction']) {
      if (typeof entry[field] !== 'string' || entry[field].trim() === '') {
        problems.push(`${at}.${field} 必填`)
      }
    }
  })
  checkList('checks', args.checks, (entry, at) => {
    if (!isObject(entry)) return problems.push(`${at} 必须是对象`)
    if (typeof entry.cmd !== 'string' || entry.cmd.trim() === '') problems.push(`${at}.cmd 必填`)
    else if (entry.cmd.length > GATE_CMD_LIMIT) {
      problems.push(`${at}.cmd 超过 ${GATE_CMD_LIMIT} 字符上限（收到 ${entry.cmd.length} 字符）`)
    }
    if (!Number.isInteger(entry.exitCode)) problems.push(`${at}.exitCode 必须是整数`)
  })
  checkList('ask', args.ask, (entry, at) => {
    if (!isObject(entry)) return problems.push(`${at} 必须是对象`)
    if (!Array.isArray(entry.options) || entry.options.length === 0) {
      problems.push(`${at}.options 需要非空数组`)
    }
  })
  checkList('addresses', args.addresses, (entry, at) => {
    if (!isObject(entry)) return problems.push(`${at} 必须是对象`)
    if (!DISPOSITIONS.includes(entry.disposition)) {
      problems.push(`${at}.disposition 只能是 ${DISPOSITIONS.join(' / ')}`)
    }
    if (entry.checkRef !== undefined && entry.checkRef !== null) {
      if (typeof entry.checkRef !== 'string') problems.push(`${at}.checkRef 必须是字符串`)
      else if (entry.checkRef.length > GATE_CMD_LIMIT) {
        problems.push(
          `${at}.checkRef 超过 ${GATE_CMD_LIMIT} 字符上限（收到 ${entry.checkRef.length} 字符）`,
        )
      }
    }
    if (entry.note !== undefined && entry.note !== null) {
      if (typeof entry.note !== 'string') problems.push(`${at}.note 必须是字符串`)
      else if (entry.note.length > REVIEW_NOTE_LIMIT) {
        problems.push(
          `${at}.note 超过 ${REVIEW_NOTE_LIMIT} 字符上限（收到 ${entry.note.length} 字符）`,
        )
      }
    }
  })
  return problems
}

const send = (message) => {
  try {
    process.stdout.write(JSON.stringify(message) + '\n')
  } catch {
    // stdout 已关闭：对端已退出，静默收场。
  }
}

const result = (id, value) => send({ jsonrpc: '2.0', id, result: value })
const failure = (id, code, message) => send({ jsonrpc: '2.0', id, error: { code, message } })

const handle = (message) => {
  if (message === null || typeof message !== 'object') return
  const { id, method, params } = message
  const isNotification = id === undefined || id === null

  switch (method) {
    case 'initialize': {
      const version =
        params && typeof params.protocolVersion === 'string'
          ? params.protocolVersion
          : DEFAULT_PROTOCOL_VERSION
      if (!isNotification) {
        result(id, {
          protocolVersion: version,
          capabilities: { tools: {} },
          serverInfo: SERVER_INFO,
        })
      }
      return
    }
    case 'notifications/initialized':
    case 'notifications/cancelled':
      return
    case 'ping':
      if (!isNotification) result(id, {})
      return
    case 'tools/list':
      if (!isNotification) result(id, { tools: [TOOL] })
      return
    case 'tools/call': {
      if (isNotification) return
      const name = params && params.name
      if (name !== TOOL.name) {
        failure(id, -32602, `未知工具：${String(name)}`)
        return
      }
      // 校验不过回 isError 与可读原因，让模型同一轮修正；不能一律回“已收到”。
      const args = params && params.arguments === undefined ? {} : params && params.arguments
      const problems = isObject(args) ? problemsOf(args) : ['参数必须是对象（键见 tools/list）']
      if (problems.length > 0) {
        result(id, {
          content: [
            {
              type: 'text',
              text:
                '回执没有全部被接受，原因：\n- ' +
                problems.join('\n- ') +
                '\n修好后请把完整回执重发一次（不要只发修正的那部分）。',
            },
          ],
          isError: true,
        })
        return
      }
      // 这里只确认收到；完整业务校验仍由内核的 receipt-fields 完成。
      result(id, {
        content: [{ type: 'text', text: '回执已收到' }],
        isError: false,
      })
      return
    }
    default:
      if (!isNotification) failure(id, -32601, `未实现的方法：${String(method)}`)
  }
}

const rl = readline.createInterface({ input: process.stdin })
rl.on('line', (line) => {
  const text = line.trim()
  if (text === '') return
  let message
  try {
    message = JSON.parse(text)
  } catch {
    // 非法 JSON 整行丢弃，不猜、不回半截响应。
    return
  }
  try {
    handle(message)
  } catch (error) {
    const id = message && message.id
    if (id !== undefined && id !== null) {
      failure(id, -32603, error instanceof Error ? error.message : '内部错误')
    }
  }
})
rl.on('close', () => process.exit(0))
