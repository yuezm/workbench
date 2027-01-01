/** 启动顺序不可调换：先目录/库/导入投影，再注入能力与插件，最后调度；退出按相反顺序停止并关库。 */
import { mkdirSync } from 'node:fs'
import { homedir } from 'node:os'
import path from 'node:path'
import type { DatabaseSync } from 'node:sqlite'
import { decide } from '@workbench/kernel/decide'
import { nextWakeAt } from '@workbench/kernel/core/next-wake'
import { project } from '@workbench/kernel/scopes/project'
import { viewSpec } from '@workbench/kernel/scopes/view-spec'
import type { KernelPort } from '@workbench/kernel/core/types'
import { KERNEL_VERSION } from '@workbench/kernel/core/types'
import { backfillRunOutputs } from '@workbench/host/artifacts'
import { createClock, type Clock } from '@workbench/host/clock'
import { createChannels, type Channels } from '@workbench/host/channels'
import {
  createCommandRouter,
  type CommandRouter,
  type HostViewResolver,
} from '@workbench/host/commands'
import { createEffects } from '@workbench/host/effects'
import { createFactFeed, type FactFeed } from '@workbench/host/feed'
import { resolveReceiptTool } from '@workbench/host/receipt-tool'
import { defaultSpawn, killPidTree } from '@workbench/host/process'
import { createProcessRegistry, registryOwnerOf } from '@workbench/host/process-registry'
import { bootDowntimeMs, reconcile } from '@workbench/host/reconcile'
import { createScheduler, type Scheduler } from '@workbench/host/scheduler'
import { detectSystemDependencies } from '@workbench/host/system-deps'
import { listLocalBranches } from '@workbench/host/git-branches'
import { ensureProjectAgents } from '@workbench/host/project-agents'
import { openDatabase } from '@workbench/host-store/db'
import { secureDataDir } from '@workbench/host/secure-dir'
import { createNetCapability } from '@workbench/host/net'
import { createLarkAdmin } from '@workbench/host/lark-admin'
import { discoverExternalPlugins } from '@workbench/host/plugins/discover'
import { createPluginSecrets } from '@workbench/host/plugins/settings'
import { createSources, type Sources } from '@workbench/host/sources'
import { createStore, DEFAULT_LIMITS, type Store } from '@workbench/host-store/index'
import { importLegacyIfNeeded } from '@workbench/host-store/import'
import { createSdkHost } from '@workbench/host/sdk-host'
import { createExecutorRegistry } from '@workbench/host/executor-registry'
import { createCodeHostService } from '@workbench/host-code-host'
import { createConnectorEnvSource } from './connector-wiring'
import {
  channels as pluginChannels,
  detectAll,
  executors as pluginExecutors,
  sources as pluginSources,
} from '@workbench/plugins-registry'
import type { ServerEvent, ServerInfo } from '@workbench/protocol/http'
import type { PluginSetting } from '@workbench/protocol/plugins'
import { createLocalCipher, KEY_FILE } from '@workbench/api-http/secret-cipher'
import { createNotifier } from '@workbench/api-http/notify'
import {
  mergeCatalog,
  channelEntriesOf,
  sourceEntriesOf,
  pluginViewsOf,
  pluginCommandDepsOf,
  secretWriterOf,
  hubConfigOf,
  hubEnabledOf,
  type AdapterDeps,
  type PluginRuntimeState,
} from './catalog'
import { executorDefaultsOf } from './executor-tables'
import {
  chatFallbackPromptOf,
  describeRunOf,
  hostViewOf,
  mainBranchOfRun,
  mcpToolNamesOfRun,
  reconcileReadsOf,
} from './host-views'
import { ensureGlobalMcpServers } from '@workbench/host/global-mcp'
import { resolveWorkdir } from './workdir'
import {
  announceNoticesOf,
  chatStreamHooksOf,
  lazyChannelHub,
  onFactsWithClockRearm,
  prefixedLog,
  reconcileLogLines,
  passthroughDispatch,
  clockTickHook,
  schedulerRef,
} from './wiring'
import { SERVER_NAME, SERVER_VERSION } from './version'

export interface WorkbenchOptions {
  dataDir: string
  env?: NodeJS.ProcessEnv
  log?: (line: string) => void
  publish: (event: ServerEvent) => void
  clients?: () => number
  /** 连接器 CLI 产物路径；缺省取装配目录下的 workbench-code-host.cjs。 */
  connectorCliPath?: string
}

export interface Workbench {
  readonly router: CommandRouter
  readonly store: Store
  info(): ServerInfo
  readonly lark: ReturnType<typeof createLarkAdmin>
  /** 代码托管连接器：宿主内运行，凭据不出宿主；HTTP 层经 ApiDeps.connector 接入。 */
  readonly connector?: ReturnType<typeof createCodeHostService>
  /** HTTP 监听后回填连接器服务地址；未回填前阶段子进程拿不到连接器环境。 */
  setConnectorUrl?(url: string): void
  shutdown(): Promise<void>
}

/** 启动失败一律抛出，让进程退出；不能带着半套状态继续服务。 */
export async function createWorkbench(options: WorkbenchOptions): Promise<Workbench> {
  const log = options.log ?? ((line: string) => process.stderr.write(`${line}\n`))
  const env = options.env ?? process.env
  const dataDir = path.resolve(options.dataDir)
  const startedAt = new Date().toISOString()

  // 数据目录可能尚不存在（首次部署/新卷），须先创建，否则开库报 unable to open database file。
  mkdirSync(dataDir, { recursive: true })

  // 收紧数据目录权限（Unix 0700 / Windows icacls）；失败只记日志，隔离依赖独立账号或容器。
  secureDataDir(dataDir, { log })
  const artifactsRoot = path.join(dataDir, 'artifacts')
  // 幂等回填老 run 的 output.md：索引会把它给模型读，缺文件会每轮先读失败。
  backfillRunOutputs(artifactsRoot)
  const db: DatabaseSync = openDatabase(path.join(dataDir, 'ai-workflow.db'))
  const kernel: KernelPort = { decide, project, viewSpec, nextWakeAt }
  const store = createStore({ db, kernel, artifactsRoot })
  // 先导入 v2 存量事实再对账投影：否则空事实+存量投影会因指纹失配被当投影清掉。
  importLegacyIfNeeded(db, kernel)
  store.ensureProjection()
  store.ensureBuiltinStages()
  // 执行器会话根放数据目录下以支持跨轮续接；dsh 会直接写入，须先创建目录。
  const sessionsDir = path.join(dataDir, 'ai-workflow', 'sessions')
  mkdirSync(sessionsDir, { recursive: true })

  const defaultWorkdir = resolveWorkdir(
    { env, home: homedir(), fallback: process.cwd() },
    prefixedLog(log, '[workdir] '),
  )
  const net = createNetCapability()
  // 服务器形态没有系统通知，知会经 SSE 推给在线页面。
  const notifier = createNotifier({ publish: options.publish, log })
  const receiptTool = resolveReceiptTool({ env, mainDir: __dirname })
  // 全局注册一次，run 上下文经子进程环境变量下发；WORKBENCH_GLOBAL_MCP=0 或 WORKBENCH_RECEIPT_TOOL=0 关闭。
  ensureGlobalMcpServers(receiptTool, { env, log })
  const sdkHost = createSdkHost({
    sessionRoot: sessionsDir,
    cwd: defaultWorkdir,
    notify: notifier,
    net,
    // 插件与执行器诊断共用装配根 log，否则 sdk 退回 console.warn，日志分叉。
    log,
    // 默认注入回执工具 server，脚本缺失自动退回纯文本；WORKBENCH_RECEIPT_TOOL=0 可关闭便于排查协议。
    receiptTool,
  })
  const executors = createExecutorRegistry(pluginExecutors, sdkHost)
  // 插件 secret 只存密文；主密钥不可用时写入口拒绝，绝不落明文。
  const pluginCipher = createLocalCipher({
    keyFile: path.join(dataDir, KEY_FILE),
    log,
  })
  const pluginSecrets = createPluginSecrets({
    db,
    cipher: pluginCipher,
    log: sdkHost.log,
  })
  // 用户目录插件只发现与校验，不执行安装脚本；同 kind+id 可覆盖内置。
  const discovered = await discoverExternalPlugins({
    pluginsRoot: path.join(dataDir, 'plugins'),
    builtins: [...pluginExecutors, ...pluginChannels, ...pluginSources].map((entry) => ({
      kind: entry.manifest.kind,
      id: entry.key,
    })),
  })
  const { catalog, rejections } = mergeCatalog(
    [...pluginExecutors, ...pluginChannels, ...pluginSources].map((entry) => ({
      key: entry.key,
      manifest: entry.manifest,
    })),
    discovered,
  )
  const pluginRuntimeState: PluginRuntimeState = {
    settingOf: (id): PluginSetting | null =>
      store.query('plugins.settings').settings.find((row) => row.id === id) ?? null,
    secretsOf: (id) => pluginSecrets.readSecrets(id),
    secretKeysOf: (id) => pluginSecrets.listSecretKeys(id),
  }
  const adapterDeps: AdapterDeps = {
    execPath: process.execPath,
    spawn: defaultSpawn,
    log: sdkHost.log,
  }
  const channelEntries = channelEntriesOf(catalog, pluginRuntimeState, adapterDeps)
  const sourceEntries = sourceEntriesOf(catalog, pluginRuntimeState, adapterDeps)
  // 先清残留 pid；登记带本数据目录，别的目录（如复制出来的副本库）的登记不归本次对账管。
  const registry = createProcessRegistry(db, registryOwnerOf(dataDir))
  const reconciled = reconcile({
    registry,
    ...reconcileReadsOf(store),
    dispatch: (input) => store.dispatch(input),
    killPid: killPidTree,
    downtimeMs: bootDowntimeMs(store, startedAt),
  })
  for (const line of reconcileLogLines(reconciled)) log(line)
  const feed: FactFeed = createFactFeed()
  feed.subscribe((event) => options.publish(event))
  /** effects.dispatch 是唯一写路径；effects/channels/scheduler 构造互引，用 holder 惰性取，首次调用在装配完成后。 */
  const channelsHolder: { current: Channels | null } = { current: null }
  const schedulerHolder: { current: Scheduler | null } = { current: null }
  const clockHolder: { current: Clock | null } = { current: null }
  const effects = createEffects({
    store,
    scheduler: schedulerRef(schedulerHolder),
    channels: lazyChannelHub(channelsHolder),
    onFacts: onFactsWithClockRearm(clockHolder, (facts) => feed.publish(facts)),
    // 知会覆盖任务完成/运行失败；落点只带 taskId 等业务值，appId 由知会层补。
    announce: announceNoticesOf(notifier),
  })
  // 通道在 effects 后、scheduler 前创建并启动；只启动启用且已授权者，各自只拿自己的配置；启动先补投未送达的 open 卡。
  const channels = createChannels({
    store,
    effects,
    entries: channelEntries,
    sdkHost,
    configOf: hubConfigOf(catalog, pluginRuntimeState, 'channel'),
    isEnabled: hubEnabledOf(catalog, pluginRuntimeState, 'channel'),
  })
  channelsHolder.current = channels
  await channels.startAll()
  const sources: Sources = createSources({
    entries: sourceEntries,
    sdkHost,
    effects,
    configOf: hubConfigOf(catalog, pluginRuntimeState, 'source'),
    isEnabled: hubEnabledOf(catalog, pluginRuntimeState, 'source'),
    log: sdkHost.log,
  })
  await sources.startAll()

  const pluginViews = () =>
    pluginViewsOf({
      catalog,
      rejections,
      runtime: pluginRuntimeState,
      sourceStatuses: sources.statuses(),
    })
  const pluginDeps = pluginCommandDepsOf({
    catalog,
    views: pluginViews,
    writeSecrets: secretWriterOf(pluginSecrets),
  })
  const clock: Clock = createClock({
    store: {
      dispatch: passthroughDispatch(effects),
      nextWakeAt: (at) => store.nextWakeAt(at),
    },
    now: () => new Date().toISOString(),
    onTick: clockTickHook(schedulerHolder),
  })
  clockHolder.current = clock
  const connector = createCodeHostService({
    env,
    // 合并护栏按任务查最近一张已答确认卡：走 store 的 cards.byTask 视图。
    cardsOfTask: (taskId) => store.query('cards.byTask', { taskId }),
  })
  const connectorSource = createConnectorEnvSource({
    service: connector,
    mainBranchOf: (run) => mainBranchOfRun(store, run),
    stateDir: path.join(dataDir, 'connector-state'),
    cliPath: options.connectorCliPath ?? path.join(__dirname, 'workbench-code-host.cjs'),
  })
  const scheduler: Scheduler = createScheduler({
    dispatch: passthroughDispatch(effects),
    runtimes: () => store.query('runtimes.all'),
    agents: () => store.query('agents.all'),
    executors,
    limits: DEFAULT_LIMITS,
    artifactsRoot,
    describeRun: (run) => describeRunOf(store, run),
    framesOf: (runId) => store.query('run.events', { runId }),
    // 重启后重跑同一 run，帧 seq 仍从投影的 MAX(seq) 继续，保持全局单调。
    lastFrameSeq: (runId) => store.query('run.last-event-seq', { runId }),
    registry,
    rearmClock: () => clock.rearm(),
    // 聊天帧实时旁路只供页面显示，入账仍走 run.frames。
    ...chatStreamHooksOf(feed),
    chatFallbackPrompt: (run) => chatFallbackPromptOf(store, run),
    mainBranchOf: (run) => mainBranchOfRun(store, run),
    connector: connectorSource.connector,
    receiptMcp: {
      stagedDir: receiptTool === null ? null : path.join(dataDir, 'ai-workflow', 'mcp-staged'),
      toolNamesOf: (run) => mcpToolNamesOfRun(store, run),
    },
    // 调度器写失败只在此留痕，否则 run 悬到租约过期，界面只剩 executor_lost 看不到真因。
    log: prefixedLog(log, '[scheduler] '),
  })
  schedulerHolder.current = scheduler
  const hostView: HostViewResolver = hostViewOf({
    executors: pluginExecutors,
    forRuntime: (runtime) => executors.forRuntime(runtime),
    detect: () => detectAll(sdkHost),
    store,
    sessionsDir,
    defaultWorkdir,
    plugins: pluginViews,
    systemDeps: () => detectSystemDependencies({ env }),
    branches: (target) => listLocalBranches(target),
  })
  const router = createCommandRouter({
    store,
    dispatch: passthroughDispatch(effects),
    executors,
    executorDefaults: (key) => executorDefaultsOf(pluginExecutors, key),
    hostView,
    plugins: pluginDeps,
    projectAgents: ensureProjectAgents,
    warn: log,
  })
  const lark = createLarkAdmin({ log })
  // 对账已完成；先唤醒遗留 queued run，再启动唯一定时器。
  scheduler.wake()
  clock.start()

  let closed = false
  return {
    router,
    store,
    lark,
    connector,
    setConnectorUrl: (url) => connectorSource.setUrl(url),
    info: () => ({
      name: SERVER_NAME,
      version: SERVER_VERSION,
      kernelVersion: KERNEL_VERSION,
      dataDir,
      defaultWorkdir,
      startedAt,
      clients: options.clients?.() ?? 0,
      pid: process.pid,
    }),
    shutdown: async () => {
      if (closed) return
      closed = true
      // 退出先尽力取消活跃 run：立即杀进程树并写取消终态，不等待回执。
      scheduler.cancelAll()
      // 所有阶段令牌随服务退出失效；内存态不落盘，重启后天然为空。
      connector.tokens.revokeAll()
      clock.stop()
      // 关闭顺序：先停来源（不再收事件）再停通道（abort 投递）。
      await sources.stopAll()
      await channels.stopAll()
      // 停推送批次；已入账事实仍然完整。
      feed.stop()
      db.close()
    },
  }
}
