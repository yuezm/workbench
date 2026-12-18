/** 验收用假执行器，故意放在 tests：新增协议只拼插件和注册表一行，不应进内置注册表。 */
import type { PluginManifest } from '@workbench/protocol/manifest'
import type {
  DetectedRuntime,
  RuntimeModelOption,
  RuntimeProbe,
} from '@workbench/protocol/entities'
import type { ExecutorIO, Receipt, Turn } from '@workbench/protocol/executor'
import type { ExecutorContext, ExecutorPlugin } from '@workbench/capabilities/types'

/** 假协议 manifest：id 即运行时配置里的 `executorKey`。 */
export const fakeManifest: PluginManifest = {
  id: 'fake',
  kind: 'executor',
  name: 'Fake 协议',
  version: '1.0.0',
  description: '测试用假协议：两帧文本 + 成功回执，不启动任何进程',
  capabilities: ['spawn'],
}

/** 两帧的文本内容（用例按它断言帧顺序）。 */
export const FAKE_FRAME_TEXTS = ['第一帧', '第二帧'] as const

export const fakePlugin: ExecutorPlugin = {
  async probe(): Promise<RuntimeProbe> {
    return {
      state: 'ready',
      path: '/fake/fake-cli',
      cliVersion: '1.0.0',
      protocolVersion: 2,
      pluginVersion: '1.0.0',
      error: null,
      output: '',
      elapsedMs: 0,
      checkedAt: '2026-01-01T00:00:00.000Z',
    }
  },

  async models(): Promise<RuntimeModelOption[]> {
    return []
  },

  detect(): DetectedRuntime[] {
    // `executorKey` / `supported` 由注册表汇总时填，插件只报本机命令
    return [
      {
        command: 'fake-cli',
        label: 'Fake 协议',
        path: '/fake/fake-cli',
        executorKey: '',
        supported: false,
      },
    ]
  },

  async run(_ctx: ExecutorContext, turn: Turn, io: ExecutorIO): Promise<Receipt> {
    // 本地 seq 故意从 7 起：宿主会丢弃执行器本地 seq，按 run 重新分配全局单调 seq（D6/D7）
    io.emit({ seq: 7, type: 'text', text: FAKE_FRAME_TEXTS[0] })
    io.emit({ seq: 8, type: 'text', text: FAKE_FRAME_TEXTS[1] })
    return {
      status: 'succeeded',
      leaseId: turn.leaseId,
      turn: turn.turn,
      output: FAKE_FRAME_TEXTS.join(''),
      exitCode: 0,
      durationMs: 1,
      sessionId: 'fake-session-1',
    }
  },
}

export const fakePluginEntry = {
  key: fakeManifest.id,
  label: fakeManifest.name,
  manifest: fakeManifest,
  plugin: fakePlugin,
} satisfies {
  key: string
  label: string
  manifest: PluginManifest
  plugin: ExecutorPlugin
}
