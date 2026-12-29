// @vitest-environment node
import { existsSync, readdirSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { describe, expect, it, vi } from 'vitest'
import { CAPABILITIES, PLUGIN_CATEGORIES, PLUGIN_KINDS } from '@workbench/protocol/manifest'
import {
  CAPABILITIES as PLUGINS_CAPABILITIES,
  PLUGIN_CATEGORIES as PLUGINS_CATEGORIES,
  PLUGIN_KINDS as PLUGINS_KINDS,
} from '@workbench/plugins-registry/manifest'
import {
  channelById,
  channels,
  detectAll,
  detectAllWith,
  executorById,
  sourceById,
  sources,
  executors,
  withTimeout,
  type ExecutorRegistryEntry,
} from '@workbench/plugins-registry'
import { CLI_CANDIDATES } from '@workbench/plugins-kit/cli-catalog'
import type { PluginManifest } from '@workbench/protocol/manifest'
import type { DetectedRuntime } from '@workbench/protocol/entities'
import type { ExecutorPlugin, SdkHost } from '@workbench/capabilities/types'

/**
 * 执行器插件注册表契约（SPEC-plugins-模型与注册.md「Manifest」/ SPEC-plugins-内置与扩展.md「Plugins 测试」「内置插件清单」）。
 *
 * 新增协议 = `src/plugins/executors/<id>/` + registry 一行；本文件守住两件事：
 * ① 清单本身合法（id/kind/version/capabilities/run）；
 * ② 目录与清单双向一致——漏注册（目录在、清单没有）和幽灵注册（清单有、目录没了）都失败。
 */

const EXECUTORS_ROOT = resolve(import.meta.dirname, '../../packages/plugins')
const CHANNELS_ROOT = resolve(import.meta.dirname, '../../packages/plugins')

const KEBAB_CASE = /^[a-z0-9]+(-[a-z0-9]+)*$/

describe('执行器插件注册表', () => {
  it('注册表非空', () => {
    expect(executors.length).toBeGreaterThan(0)
  })

  it('plugins/manifest 只是协议层契约的再导出（同一份取值）', () => {
    expect(PLUGINS_CAPABILITIES).toBe(CAPABILITIES)
    expect(PLUGINS_KINDS).toBe(PLUGIN_KINDS)
    expect(PLUGINS_CATEGORIES).toBe(PLUGIN_CATEGORIES)
  })

  it('每条注册项的 key 唯一、等于 manifest.id 且为 kebab-case', () => {
    const keys = executors.map((entry) => entry.key)
    expect(new Set(keys).size).toBe(keys.length)
    for (const entry of executors) {
      expect(entry.key).toMatch(KEBAB_CASE)
      expect(entry.key).toBe(entry.manifest.id)
      expect(entry.manifest.kind).toBe('executor')
    }
  })

  it('manifest 必填字段齐全、capabilities 在枚举内且不重复', () => {
    for (const entry of executors) {
      const { key, label, manifest, plugin } = entry
      expect(label, `${key} 的展示名为空`).toBeTruthy()
      expect(manifest.name, `${key} 的 manifest.name 为空`).toBeTruthy()
      expect(manifest.version, `${key} 的 manifest.version 为空`).toBeTruthy()
      expect(Array.isArray(manifest.capabilities)).toBe(true)
      expect(new Set(manifest.capabilities).size).toBe(manifest.capabilities.length)
      for (const capability of manifest.capabilities) {
        expect(CAPABILITIES, `${key} 声明了枚举外的能力「${capability}」`).toContain(capability)
      }
      expect(plugin.run, `${key} 缺少 run`).toBeTypeOf('function')
      for (const optional of ['probe', 'models', 'detect'] as const) {
        if (plugin[optional] !== undefined) {
          expect(plugin[optional], `${key} 的 ${optional} 不是函数`).toBeTypeOf('function')
        }
      }
    }
  })

  it('command 执行器必须自带 probe：脚本阶段的连接只能靠它建出来', () => {
    // `runtime.create` 要求探测通过，而 command 没有 detect（不产出候选），
    expect(executorById('command').plugin.probe).toBeTypeOf('function')
  })

  it('executorById 命中同一条注册项，未知 key 抛可读错误', () => {
    for (const entry of executors) {
      expect(executorById(entry.key)).toBe(entry)
    }
    expect(() => executorById('nope')).toThrow(/执行器插件未注册: nope/)
    expect(() => executorById('')).toThrow(/执行器插件未注册/)
  })

  it('packages/plugins/executor-* 目录与注册表清单双向一致', () => {
    // 拆包后「目录 → 注册 id」的映射是包名去掉前缀（`executor-dsh` → `dsh`）
    const dirIds = readdirSync(EXECUTORS_ROOT, { withFileTypes: true })
      .filter((entry) => entry.isDirectory() && entry.name.startsWith('executor-'))
      .map((entry) => entry.name.slice('executor-'.length))
      .sort()
    const registeredIds = executors.map((entry) => entry.key).sort()

    expect(
      registeredIds,
      `执行器包与注册表不一致：多出/缺少注册项（包 [${dirIds.join(', ')}]，清单 [${registeredIds.join(', ')}]）`,
    ).toEqual(dirIds)

    for (const id of dirIds) {
      for (const file of ['src/manifest.ts', 'src/index.ts']) {
        expect(existsSync(join(EXECUTORS_ROOT, `executor-${id}`, file)), `${id} 缺少 ${file}`).toBe(
          true,
        )
      }
    }
  })
})

describe('内置插件分类与清单字段（设置分组契约）', () => {
  it('内置插件归类符合约定：通知、连接与 Harness', () => {
    const builtinEntries = [...executors, ...channels, ...sources]
    for (const entry of builtinEntries) {
      expect(PLUGIN_CATEGORIES, `${entry.key} 的 manifest.category 不在枚举内`).toContain(
        entry.manifest.category,
      )
    }
    expect(channels.map((entry) => [entry.key, entry.manifest.category])).toEqual([
      ['in-app', 'notifications'],
      ['desktop', 'notifications'],
      ['webhook-channel', 'connections'],
      ['feishu', 'connections'],
    ])
    expect(sources.map((entry) => [entry.key, entry.manifest.category])).toEqual([
      ['webhook', 'connections'],
    ])
    for (const entry of executors) {
      expect(entry.manifest.category, `${entry.key} 应归 Harness`).toBe('harness')
    }
  })

  it('执行器 manifest 不再声明权限模式、模型、推理强度字段', () => {
    const removed = ['permissionMode', 'model', 'reasoningEffort']
    for (const entry of executors) {
      const keys = (entry.manifest.config ?? []).map((field) => field.key)
      for (const key of removed) {
        expect(keys, `${entry.key} 仍声明 ${key}`).not.toContain(key)
      }
    }
  })
})

describe('通道插件注册表（M4）', () => {
  it('每条注册项的 key 唯一、等于 manifest.id、kebab-case 且 kind=channel', () => {
    const keys = channels.map((entry) => entry.key)
    expect(new Set(keys).size).toBe(keys.length)
    for (const entry of channels) {
      expect(entry.key).toMatch(KEBAB_CASE)
      expect(entry.key).toBe(entry.manifest.id)
      expect(entry.manifest.kind).toBe('channel')
      expect(entry.label, `${entry.key} 的展示名为空`).toBeTruthy()
      expect(entry.manifest.version, `${entry.key} 的 manifest.version 为空`).toBeTruthy()
      expect(new Set(entry.manifest.capabilities).size).toBe(entry.manifest.capabilities.length)
      for (const capability of entry.manifest.capabilities) {
        expect(CAPABILITIES, `${entry.key} 声明了枚举外的能力「${capability}」`).toContain(
          capability,
        )
      }
      expect(entry.plugin.start, `${entry.key} 缺少 start`).toBeTypeOf('function')
    }
  })

  it('channelById 命中同一条注册项，未知 key 抛可读错误', () => {
    for (const entry of channels) expect(channelById(entry.key)).toBe(entry)
    expect(() => channelById('nope')).toThrow(/通道插件未注册: nope/)
    expect(() => channelById('')).toThrow(/通道插件未注册/)
  })

  it('内置通道顺序固定：in-app → desktop → webhook-channel → feishu（数组顺序即投递顺序）', () => {
    expect(channels.map((entry) => entry.key)).toEqual([
      'in-app',
      'desktop',
      'webhook-channel',
      'feishu',
    ])
    // in-app 不需要副作用能力（投影即送达）；desktop 只声明 notify；webhook 通道声明 net；
    // 飞书通道经本机 lark-cli 收发，只需要 spawn（不出站 HTTP、不监听端口）
    expect(channelById('in-app').manifest.capabilities).toEqual([])
    expect(channelById('desktop').manifest.capabilities).toEqual(['notify'])
    expect(channelById('webhook-channel').manifest.capabilities).toEqual(['net'])
    expect(channelById('feishu').manifest.capabilities).toEqual(['spawn'])
  })

  it('packages/plugins/channel-* 目录与注册表清单双向一致', () => {
    // 包名与注册 key 有一处历史差异：包 `channel-webhook` 的 key 是 `webhook-channel`
    const dirIds = readdirSync(CHANNELS_ROOT, { withFileTypes: true })
      .filter((entry) => entry.isDirectory() && entry.name.startsWith('channel-'))
      .map((entry) => entry.name.slice('channel-'.length))
      .sort()
    const registeredIds = channels.map((entry) => entry.key).sort()
    const packageIds = dirIds.map((id) => (id === 'webhook' ? 'webhook-channel' : id)).sort()

    expect(
      registeredIds,
      `通道包与注册表不一致：多出/缺少注册项（包 [${packageIds.join(', ')}]，清单 [${registeredIds.join(', ')}]）`,
    ).toEqual(packageIds)

    for (const id of dirIds) {
      for (const file of ['src/manifest.ts', 'src/index.ts']) {
        expect(existsSync(join(CHANNELS_ROOT, `channel-${id}`, file)), `${id} 缺少 ${file}`).toBe(
          true,
        )
      }
    }
  })

  it('通道清单与执行器清单是两份独立注册表', () => {
    const executorKeys = new Set(executors.map((entry) => entry.key))
    for (const entry of channels) expect(executorKeys.has(entry.key)).toBe(false)
  })
})

/** detect 汇总的测试脚手架：假 manifest/插件/宿主能力面，不启动进程、不碰真实文件系统。 */
const fakeManifest = (id: string): PluginManifest => ({
  id,
  kind: 'executor',
  name: id,
  version: '1.0.0',
  capabilities: ['spawn'],
})

function fakeEntry(key: string, detect?: ExecutorPlugin['detect']): ExecutorRegistryEntry {
  const plugin: ExecutorPlugin = {
    run: async () => {
      throw new Error('detect 测试不执行 run')
    },
  }
  if (detect !== undefined) plugin.detect = detect
  return { key, label: key, manifest: fakeManifest(key), plugin }
}

interface FakeHostOptions {
  dirs?: string[]
  found?: Record<string, string>
  log?: (line: string) => void
}

function fakeSdkHost(options: FakeHostOptions = {}): SdkHost {
  return {
    log: options.log ?? (() => undefined),
    now: () => 0,
    paths: { sessionRoot: null },
    config: <T = Record<string, unknown>>() => ({}) as T,
    process: {
      spawn: () => {
        throw new Error('detect 不允许启动子进程')
      },
      resolve: (command) => ({ path: null, error: `detect 不解析命令：${command}` }),
      killTree: () => false,
      scanDirs: () => options.dirs ?? [],
      findInDirs: (command) => options.found?.[command] ?? null,
    },
  }
}

const rawHit = (command: string): DetectedRuntime => ({
  command,
  label: command,
  path: `/bin/${command}`,
  executorKey: '',
  supported: false,
})

describe('detect 汇总（D8）', () => {
  it('按注册表顺序串行汇总、回填 executorKey/supported，输出按候选清单排序', async () => {
    const entries = [
      fakeEntry('beta', () => [rawHit('codex')]),
      fakeEntry('alpha', () => [rawHit('dsh')]),
    ]
    const host = fakeSdkHost({ dirs: ['/bin'], found: { claude: '/bin/claude' } })

    const result = await detectAllWith(entries, host)

    // dsh（插件 alpha）→ claude（本机已装、无插件）→ codex（插件 beta）：按 cli-catalog 顺序
    expect(result.map((item) => [item.command, item.executorKey, item.supported])).toEqual([
      ['dsh', 'alpha', true],
      ['claude', '', false],
      ['codex', 'beta', true],
    ])
  })

  it('内置注册表的 detectAll：dsh / claude 插件各自认领，其余已装 CLI 保持 supported:false', async () => {
    const host = fakeSdkHost({ dirs: ['/bin'], found: { dsh: '/bin/dsh', claude: '/bin/claude' } })

    const result = await detectAll(host)

    expect(
      result.map((item) => [item.command, item.label, item.executorKey, item.supported]),
    ).toEqual([
      ['dsh', 'DeepSeek Harness', 'dsh', true],
      ['claude', 'Claude Code', 'claude', true],
    ])
    // 汇总是只读的：不 spawn、不写库、不发 changed
    expect(() => host.process.spawn('x', [], { env: {} })).toThrow(/不允许启动子进程/)
  })

  it('本机装了但没有插件认领的 CLI 以 supported:false 出现（executorKey 为空）', async () => {
    const host = fakeSdkHost({ dirs: ['/bin'], found: { codex: '/bin/codex' } })

    const result = await detectAll(host)

    expect(result.map((item) => [item.command, item.executorKey, item.supported])).toEqual([
      ['codex', '', false],
    ])
  })

  it('同一 command 被多个插件声明：按注册表顺序先到先得并记一条 warn', async () => {
    const log = vi.fn()
    const entries = [
      fakeEntry('first', () => [rawHit('dsh')]),
      fakeEntry('second', () => [rawHit('dsh')]),
    ]

    const result = await detectAllWith(entries, fakeSdkHost({ log }))

    expect(result.map((item) => [item.command, item.executorKey])).toEqual([['dsh', 'first']])
    expect(log).toHaveBeenCalledWith(expect.stringContaining('重复声明命令「dsh」'))
  })

  it('单个插件抛错只跳过该插件，不影响其它插件结果', async () => {
    const log = vi.fn()
    const entries = [
      fakeEntry('broken', () => {
        throw new Error('扫描炸了')
      }),
      fakeEntry('good', () => [rawHit('dsh')]),
    ]

    const result = await detectAllWith(entries, fakeSdkHost({ log }))

    expect(result.map((item) => item.command)).toEqual(['dsh'])
    expect(log).toHaveBeenCalledWith(expect.stringContaining('检测失败'))
    expect(log).toHaveBeenCalledWith(expect.stringContaining('扫描炸了'))
  })

  it('单个插件超时被跳过并记录日志', async () => {
    const log = vi.fn()
    const hanging = (): Promise<DetectedRuntime[]> => new Promise(() => undefined)
    const entries = [fakeEntry('slow', hanging), fakeEntry('good', () => [rawHit('dsh')])]

    const result = await detectAllWith(entries, fakeSdkHost({ log }), { timeoutMs: 10 })

    expect(result.map((item) => item.command)).toEqual(['dsh'])
    expect(log).toHaveBeenCalledWith(expect.stringContaining('检测失败'))
    expect(log).toHaveBeenCalledWith(expect.stringContaining('超时'))
  })

  it('空注册表返回空数组而不是抛错，也不扫描文件系统', async () => {
    const log = vi.fn()
    const findInDirs = vi.fn(() => '/bin/dsh')
    const host = fakeSdkHost({ log })
    host.process.findInDirs = findInDirs

    await expect(detectAllWith([], host)).resolves.toEqual([])
    expect(findInDirs).not.toHaveBeenCalled()
    expect(log).not.toHaveBeenCalled()
  })

  it('输出稳定：同一环境重复汇总结果逐项相同', async () => {
    const host = fakeSdkHost({ dirs: ['/bin'], found: { claude: '/bin/claude' } })
    const first = await detectAllWith([fakeEntry('dsh-like', () => [rawHit('dsh')])], host)
    const second = await detectAllWith([fakeEntry('dsh-like', () => [rawHit('dsh')])], host)
    expect(second).toEqual(first)
  })

  it('空命令被跳过、清单外命令排最后；非 Error 抛错同样按失败隔离', async () => {
    const log = vi.fn()
    const entries = [
      fakeEntry('mixed', () => [rawHit(''), rawHit('my-cli')]),
      fakeEntry('string-throw', () => {
        throw '扫描炸了'
      }),
    ]

    const result = await detectAllWith(
      entries,
      fakeSdkHost({ dirs: ['/bin'], found: { dsh: '/bin/dsh' }, log }),
    )

    // 空命令不进结果；my-cli 不在候选清单里，排在清单内命令之后
    expect(result.map((item) => [item.command, item.executorKey, item.supported])).toEqual([
      ['dsh', '', false],
      ['my-cli', 'mixed', true],
    ])
    expect(log).toHaveBeenCalledWith(expect.stringContaining('扫描炸了'))
  })

  it('清单外命令排在前面时同样稳定排序（比较器另一向的清单外兜底）', async () => {
    const entries = [
      fakeEntry('dsh-like', () => [rawHit('dsh')]),
      fakeEntry('extra', () => [rawHit('my-cli')]),
    ]

    const result = await detectAllWith(entries, fakeSdkHost({ dirs: ['/bin'] }))

    expect(result.map((item) => [item.command, item.executorKey, item.supported])).toEqual([
      ['dsh', 'dsh-like', true],
      ['my-cli', 'extra', true],
    ])
  })

  it('cli-catalog 顺序即汇总输出顺序（顺序表与常量保持唯一来源）', () => {
    expect(CLI_CANDIDATES.map((item) => item.command)).toEqual([
      'dsh',
      'claude',
      'hermes',
      'codex',
      'gemini',
      'opencode',
      'aider',
      'cursor-agent',
      'qwen',
      'goose',
      'crush',
    ])
  })
})

describe('withTimeout（detect 单插件超时）', () => {
  it('定时器句柄取不到时（timer 为 undefined）仍按原值兑现，且不调用 clearTimeout', async () => {
    // setTimeout 返回 undefined：模拟句柄缺失（正常运行时句柄必得，该分支不可达）
    const clearTimeoutSpy = vi.fn()
    vi.stubGlobal('setTimeout', () => undefined)
    vi.stubGlobal('clearTimeout', clearTimeoutSpy)
    try {
      await expect(withTimeout(Promise.resolve(1), 10)).resolves.toBe(1)
      // 守卫生效：句柄缺失时不拿 undefined 去清定时器
      expect(clearTimeoutSpy).not.toHaveBeenCalled()
    } finally {
      vi.unstubAllGlobals()
    }
  })

  it('正常路径：句柄存在时清理定时器，超时按可读错误拒绝', async () => {
    await expect(withTimeout(Promise.resolve(2), 10)).resolves.toBe(2)
    await expect(withTimeout(new Promise(() => undefined), 10)).rejects.toThrow(/检测超时（>10ms）/)
  })
})

describe('来源插件注册表（M7）', () => {
  const SOURCES_ROOT = resolve(import.meta.dirname, '../../packages/plugins')

  it('内置来源清单非空且 key 等于 manifest.id、kind 合法', () => {
    expect(sources.length).toBeGreaterThan(0)
    for (const entry of sources) {
      expect(entry.key).toBe(entry.manifest.id)
      expect(entry.manifest.kind).toBe('source')
      expect(
        entry.manifest.capabilities.every((capability) => CAPABILITIES.includes(capability)),
      ).toBe(true)
    }
  })

  it('webhook 来源声明 net 能力（监听 + 验签都经 sdk.net）', () => {
    const webhook = sourceById('webhook')
    expect(webhook.manifest.capabilities).toEqual(['net'])
    expect(webhook.plugin.start).toBeTypeOf('function')
  })

  it('未知来源 key 给可读错误（不猜、不降级）', () => {
    expect(() => sourceById('nope')).toThrow(/来源插件未注册: nope/)
    expect(() => sourceById('')).toThrow(/来源插件未注册/)
  })

  it('packages/plugins/source-* 目录与注册表清单双向一致', () => {
    const dirIds = readdirSync(SOURCES_ROOT, { withFileTypes: true })
      .filter((entry) => entry.isDirectory() && entry.name.startsWith('source-'))
      .map((entry) => entry.name.slice('source-'.length))
      .sort()
    const registryIds = sources.map((entry) => entry.key).sort()
    expect(registryIds).toEqual(dirIds)
  })
})
