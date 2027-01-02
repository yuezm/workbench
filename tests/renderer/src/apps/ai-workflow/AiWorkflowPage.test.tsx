import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { Command } from '@workbench/protocol/commands'
import type {
  Agent,
  Card,
  Project,
  Run,
  Runtime,
  Task,
  WorkflowStage,
  WorkflowWithStages,
} from '@workbench/protocol/entities'
import type { CommandDispatchResult, LarkStatusView } from '@workbench/protocol/ipc'
import type { PluginView } from '@workbench/protocol/plugins'
import type { ThreadRow } from '@workbench/protocol/thread'
import {
  AiWorkflowPage,
  cardLanding,
  trailForCard,
} from '@workbench/client-app-ai-workflow/AiWorkflowPage'
import { resetEntityOrderForTest } from '@workbench/client-app-ai-workflow/model/entity-order'
import { SIDEBAR_COLLAPSED_KEY } from '@workbench/client-app-ai-workflow/model/sidebar'
import { resetThemeForTest, THEME_STORAGE_KEY } from '@workbench/client-ui-kit/theme'
import { pushOpenTarget, resetOpenTargetForTest } from '@workbench/client-shell/openTarget'
import { installFakeKernel, type FakeKernel } from '../../../shell/fake-kernel'

const runtime: Runtime = {
  id: 'r1',
  name: 'ds',
  executorKey: 'dsh',
  command: 'dsh',
  profile: 'multica',
  argsTemplate: '',
  enabled: true,
  createdAt: 't',
  lastProbe: null,
}

function harnessPlugin(over: Partial<PluginView> = {}): PluginView {
  return {
    id: 'dsh',
    kind: 'executor',
    category: 'harness',
    name: 'DeepSeek Harness',
    version: '1.0.0',
    description: '用 DeepSeek Harness CLI 执行任务',
    builtin: true,
    enabled: true,
    declared: ['spawn'],
    granted: ['spawn'],
    configFields: [
      { key: 'command', label: '命令', type: 'text', required: true, default: 'dsh' },
      { key: 'profile', label: 'Profile', type: 'text', default: 'multica' },
    ],
    config: {},
    secretKeys: [],
    status: 'ready',
    error: null,
    ...over,
  }
}

const agent: Agent = {
  id: 'a1',
  name: 'coder',
  description: '',
  runtimeId: 'r1',
  systemPrompt: '',
  model: null,
  reasoningEffort: null,
  maxConcurrent: 1,
  permissionMode: 'workspace-write',
  env: {},
  createdAt: 't',
}

function stage(
  id: string,
  name: string,
  position: number,
  entryMode: WorkflowStage['entryMode'],
): WorkflowStage {
  return {
    id,
    workflowId: 'w1',
    name,
    position,
    entryMode,
    agentId: null,
    exits: {},
    judge: null,
    handoffs: [],
  }
}

const wf: WorkflowWithStages = {
  id: 'w1',
  name: '研发',
  description: '',
  createdAt: 't',
  stages: [stage('s0', '待办', 0, 'none'), stage('s1', '审核', 1, 'user')],
}

const secondWorkflow: WorkflowWithStages = {
  ...wf,
  id: 'w2',
  name: '缺陷流程',
  stages: [
    { ...stage('o0', '报告', 0, 'none'), workflowId: 'w2' },
    { ...stage('o1', '修复', 1, 'none'), workflowId: 'w2' },
  ],
}

const project: Project = {
  id: 'p1',
  name: '工作台',
  path: 'D:\\Codes\\workbench',
  description: '',
  mainBranch: '',
  createdAt: 't',
  updatedAt: 't',
}

/** 另一个工作区：系统通知的落点可能来自别的项目，左侧项目要跟着任务走 */
const otherProject: Project = {
  id: 'p2',
  name: '另一个项目',
  path: 'D:\\Codes\\other',
  description: '',
  mainBranch: '',
  createdAt: 't',
  updatedAt: 't',
}

const DEFAULT_PATH = 'C:\\Users\\me\\.workbench'

const task: Task = {
  id: 't1',
  title: '任务A',
  description: '',
  workflowId: 'w1',
  projectId: 'p1',
  currentStageId: 's0',
  archivedAt: null,
  origin: 'manual',
  ruleId: null,
  externalRef: null,
  labels: [],
  threadId: null,
  parentTaskId: null,
  handoffFromTaskId: null,
  handoffFromStageId: null,
  handoffFromRunId: null,
  createdAt: 't',
  updatedAt: 't',
}

const run: Run = {
  id: 'run1',
  taskId: 't1',
  stageId: 's0',
  agentId: 'a1',
  runtimeId: 'r1',
  status: 'succeeded',
  prompt: 'p',
  output: 'hello',
  error: null,
  errorCode: null,
  exitCode: 0,
  sessionId: null,
  usage: null,
  durationMs: null,
  access: 'edit',
  startedAt: 't',
  endedAt: 't',
  createdAt: 't',
  cwd: 'D:/work/app',
  deliverables: null,
}

const card: Card = {
  id: 'card-1',
  runId: 'run-1',
  taskId: 't-1',
  conversationId: null,
  title: '继续吗',
  text: '选一个',
  kind: 'ask',
  options: ['继续', '停止'],
  key: 'k',
  version: 1,
  status: 'open',
  delivery: 'pending',
  deliveryRef: null,
  deliveryAttempts: 0,
  nextDeliveryAt: null,
  deliveryGivenUp: false,
  optionIndex: null,
  answeredBy: null,
  answeredAt: null,
  createdAt: 't',
  updatedAt: 't',
}

const thread: ThreadRow = {
  id: 'th1',
  source: 'manual',
  externalRef: null,
  title: '任务A 的线程',
  status: 'open',
  taskIds: ['t1'],
  rootTaskIds: ['t1'],
  concurrency: 1,
  notesVersion: 0,
  notes: [],
  events: [],
  lastActivityAt: 't',
  createdAt: 't',
}

let kernel: FakeKernel

beforeEach(() => {
  kernel = installFakeKernel()
  window.history.replaceState(null, '', '/')
  // 落点是 shell 的模块级 store：每个用例从「没有落点」开始，避免上一个用例的点击串场
  resetOpenTargetForTest()
  // 智能体 / 工作流顺序是渲染层偏好（localStorage）：每个用例从「没调过顺序」开始
  resetEntityOrderForTest()
  // 侧栏折叠同为渲染层偏好：每个用例从展开开始
  window.localStorage.removeItem(SIDEBAR_COLLAPSED_KEY)
  resetThemeForTest()
})

/** 工作台基础数据：项目 / 工作流 / 智能体 / 任务 / 运行记录 / 设置区清单 */
function seedBase(): void {
  kernel.setView('projects.all', undefined, [project])
  kernel.setView('workflows.all', undefined, [wf])
  kernel.setView('agents.all', undefined, [agent])
  kernel.setView('tasks.byProject', { projectId: 'p1' }, [task])
  kernel.setView('task.byId', { taskId: 't1' }, task)
  kernel.setView('runs.byTask', { taskId: 't1' }, [run])
  kernel.setView('runtimes.all', undefined, [runtime])
  kernel.setView('runtimes.statuses', undefined, [])
  kernel.setView('runtimes.executors', undefined, [
    { key: 'dsh', label: 'DeepSeek Harness', command: 'dsh', profile: 'multica' },
  ])
  kernel.setView('runtimes.detected', undefined, [])
  kernel.setView('rules.all', undefined, { version: 0, rules: [] })
  kernel.setView('plugins.all', undefined, [])
  kernel.setView('system.dependencies', undefined, [])
  kernel.setViewAnyParams('usage.daily', [])
  kernel.setViewAnyParams('usage.byAgent', [])
}

/** 设置页插件夹具：默认 webhook 连接，按需覆盖分类/字段 */
function pluginView(overrides: Partial<PluginView> = {}): PluginView {
  return {
    id: 'webhook',
    kind: 'source',
    category: 'connections',
    name: 'Webhook 来源',
    version: '1.0.0',
    description: '接收外部系统推来的事件',
    builtin: true,
    enabled: true,
    declared: ['net'],
    granted: [],
    configFields: [
      { key: 'port', label: '监听端口', type: 'number', default: 47615 },
      { key: 'path', label: '请求路径', type: 'text', default: '/webhook' },
    ],
    config: { port: 47615, path: '/webhook' },
    secretKeys: [],
    status: 'unauthorized',
    error: null,
    ...overrides,
  }
}

const larkStatus: LarkStatusView = {
  ok: true,
  program: '/usr/local/bin/lark-cli',
  error: null,
  workspace: 'local',
  appId: 'cli_workbench',
  identity: 'bot',
  available: true,
  tokenStatus: 'ready',
  profiles: [],
  foreign: null,
  conflict: false,
  hint: null,
}

/** dispatch 注入：默认零事实成功；覆盖时按命令返回实体/更新视图 */
function dispatchWith(
  handler: <C extends Command>(
    command: C,
  ) => CommandDispatchResult<C> | Promise<CommandDispatchResult<C>>,
): void {
  kernel.onDispatch(handler)
}

/** 切到视图：进设置点侧栏底部的「设置」，回工作台点设置侧栏顶部的「返回工作台」 */
async function openView(
  user: ReturnType<typeof userEvent.setup>,
  name: '设置' | '工作台',
): Promise<void> {
  if (name === '设置') {
    // 已经在设置视图（侧栏显示「返回工作台」）就不用再点「设置」
    if (screen.queryByRole('button', { name: '返回工作台' }) === null) {
      await user.click(screen.getByRole('button', { name: '设置' }))
    }
    return
  }
  await user.click(screen.getByRole('button', { name: '返回工作台' }))
}

/** 打开设置并切到左侧二级栏目 */
async function openSection(
  user: ReturnType<typeof userEvent.setup>,
  section: string,
): Promise<void> {
  await openView(user, '设置')
  await user.click(screen.getByRole('button', { name: section }))
}

/** 把任务卡拖到落点：cardLabel 为卡片 aria-label，targetLabel 为阶段列 / 归档区 aria-label */
function dragTo(cardLabel: string, targetLabel: string): void {
  fireEvent.dragStart(screen.getByLabelText(cardLabel))
  fireEvent.drop(screen.getByRole('group', { name: targetLabel }))
}

function expectDispatched(match: Record<string, unknown>): void {
  expect(kernel.dispatched).toContainEqual(expect.objectContaining(match))
}

describe('AiWorkflowPage', () => {
  it('点开任务详情：地址切到 /tasks/:id，按地址重新挂载仍停在任务详情', async () => {
    seedBase()
    const user = userEvent.setup()
    const first = render(<AiWorkflowPage />)
    await user.click(await screen.findByLabelText('任务：任务A'))
    expect(await screen.findByRole('region', { name: '任务详情' })).toBeInTheDocument()
    expect(window.location.pathname).toBe('/tasks/t1')

    first.unmount()
    render(<AiWorkflowPage />)
    expect(await screen.findByRole('region', { name: '任务详情' })).toBeInTheDocument()
    expect(window.location.pathname).toBe('/tasks/t1')
    expect(await screen.findByText('hello')).toBeInTheDocument()
  })

  it('切换工作区与工作流：地址带上下文，刷新后选中项不丢', async () => {
    seedBase()
    kernel.setView('projects.all', undefined, [project, otherProject])
    kernel.setView('workflows.all', undefined, [wf, secondWorkflow])
    kernel.setView('tasks.byProject', { projectId: 'p2' }, [])
    const user = userEvent.setup()
    const first = render(<AiWorkflowPage />)
    expect(await screen.findByRole('heading', { name: '研发' })).toBeInTheDocument()

    await user.click(screen.getByRole('button', { name: '工作区：另一个项目' }))
    expect(window.location.pathname).toBe('/')
    expect(window.location.search).toBe('?project=p2')
    expect(screen.getByRole('button', { name: '工作区：另一个项目' })).toHaveAttribute(
      'aria-current',
      'page',
    )

    await user.click(screen.getByRole('combobox', { name: '选择工作流' }))
    await user.click(await screen.findByRole('option', { name: '缺陷流程' }))
    expect(await screen.findByRole('heading', { name: '缺陷流程' })).toBeInTheDocument()
    expect(window.location.search).toBe('?project=p2&workflow=w2')

    first.unmount()
    render(<AiWorkflowPage />)
    expect(await screen.findByRole('heading', { name: '缺陷流程' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: '工作区：另一个项目' })).toHaveAttribute(
      'aria-current',
      'page',
    )
    expect(screen.getByRole('combobox', { name: '选择工作流' })).toHaveTextContent('缺陷流程')
  })

  it('设置栏目同步到 /settings/<栏目>，刷新后恢复栏目', async () => {
    seedBase()
    const user = userEvent.setup()
    const first = render(<AiWorkflowPage />)
    await screen.findByRole('heading', { name: '研发' })

    await openSection(user, '定时任务')
    expect(await screen.findByRole('heading', { name: '定时任务' })).toBeInTheDocument()
    expect(window.location.pathname).toBe('/settings/schedules')

    first.unmount()
    render(<AiWorkflowPage />)
    expect(await screen.findByRole('heading', { name: '定时任务' })).toBeInTheDocument()
    const nav = screen.getByRole('navigation', { name: '设置栏目' })
    expect(within(nav).getByRole('button', { name: '定时任务' })).toHaveAttribute(
      'aria-current',
      'page',
    )
    expect(within(nav).queryByRole('button', { name: '规则' })).not.toBeInTheDocument()

    await user.click(screen.getByRole('button', { name: '返回工作台' }))
    expect(await screen.findByRole('heading', { name: '研发' })).toBeInTheDocument()
    expect(window.location.pathname).toBe('/')
  })

  it('设置 · 依赖：只展示 Node.js 与 Git 体检结果，地址同步到 /settings/dependencies', async () => {
    seedBase()
    kernel.setView('system.dependencies', undefined, [
      {
        id: 'node',
        label: 'Node.js',
        purpose: '运行工作台服务与脚本',
        status: 'ok',
        version: '22.13.0',
        path: 'C:/Program Files/nodejs/node.exe',
        authSource: null,
        hint: null,
      },
      {
        id: 'git',
        label: 'Git',
        purpose: '推送分支、创建任务工作树',
        status: 'ok',
        version: '2.51.0',
        path: 'C:/Program Files/Git/cmd/git.exe',
        authSource: null,
        hint: null,
      },
      {
        id: 'gh',
        label: 'GitHub CLI',
        purpose: '为代码托管连接器调用 GitHub API 提供凭据',
        status: 'ok',
        version: '2.108.0',
        path: 'C:/Program Files/GitHub CLI/gh.exe',
        authSource: 'gh',
        hint: null,
      },
    ])
    const user = userEvent.setup()
    render(<AiWorkflowPage />)
    await screen.findByRole('heading', { name: '研发' })

    await openSection(user, '依赖')

    expect(await screen.findByRole('heading', { name: '依赖' })).toBeInTheDocument()
    expect(await screen.findByText('Git')).toBeInTheDocument()
    expect(screen.getByText('Node.js')).toBeInTheDocument()
    expect(screen.queryByText('GitHub CLI')).not.toBeInTheDocument()
    expect(window.location.pathname).toBe('/settings/dependencies')
  })

  it('设置 · 通用：展示空态说明且无禁用开关，路由 /settings/general', async () => {
    seedBase()
    const user = userEvent.setup()
    render(<AiWorkflowPage />)
    await screen.findByRole('heading', { name: '研发' })

    await openSection(user, '通用')
    expect(await screen.findByRole('heading', { name: '通用' })).toBeInTheDocument()
    expect(window.location.pathname).toBe('/settings/general')
    expect(screen.getByText('语言、开机启动等通用设置将在后续提供')).toBeInTheDocument()
    expect(screen.queryByRole('switch')).not.toBeInTheDocument()
    expect(screen.queryByRole('checkbox')).not.toBeInTheDocument()
    expect(screen.queryByRole('textbox')).not.toBeInTheDocument()
    expect(screen.queryByRole('combobox')).not.toBeInTheDocument()
  })

  it('设置 · 外观：切换主题立即生效并持久化', async () => {
    seedBase()
    const user = userEvent.setup()
    render(<AiWorkflowPage />)
    await screen.findByRole('heading', { name: '研发' })

    await openSection(user, '外观')
    expect(await screen.findByRole('heading', { name: '外观' })).toBeInTheDocument()
    expect(window.location.pathname).toBe('/settings/appearance')
    expect(screen.getByRole('group', { name: '主题' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: '跟随系统' })).toHaveAttribute('aria-pressed', 'true')
    expect(screen.queryByRole('button', { name: /主题：/ })).not.toBeInTheDocument()

    await user.click(screen.getByRole('button', { name: '暗色' }))
    expect(document.documentElement.classList.contains('dark')).toBe(true)
    expect(window.localStorage.getItem(THEME_STORAGE_KEY)).toBe('dark')
    expect(screen.getByRole('button', { name: '暗色' })).toHaveAttribute('aria-pressed', 'true')

    await user.click(screen.getByRole('button', { name: '亮色' }))
    expect(document.documentElement.classList.contains('light')).toBe(true)
    expect(window.localStorage.getItem(THEME_STORAGE_KEY)).toBe('light')
    expect(screen.getByRole('button', { name: '亮色' })).toHaveAttribute('aria-pressed', 'true')
  })

  it('设置 · 通知：命令面板可进入，只列通知通道卡片并支持启停与配置授权，深链刷新保持', async () => {
    seedBase()
    kernel.setView('plugins.all', undefined, [
      {
        id: 'desktop',
        kind: 'channel',
        category: 'notifications',
        name: '桌面通知',
        version: '1.0.0',
        description: '用系统通知提醒需要你拍板的卡片',
        builtin: true,
        enabled: true,
        declared: ['notify'],
        granted: ['notify'],
        configFields: [],
        config: {},
        secretKeys: [],
        status: 'ready',
        error: null,
      },
      {
        id: 'in-app',
        kind: 'channel',
        category: 'notifications',
        name: '应用内',
        version: '1.0.0',
        description: '在应用内接收需要你拍板的卡片',
        builtin: true,
        enabled: false,
        declared: [],
        granted: [],
        configFields: [],
        config: {},
        secretKeys: [],
        status: 'disabled',
        error: null,
      },
      {
        id: 'feishu',
        kind: 'channel',
        category: 'connections',
        name: '飞书',
        version: '1.0.0',
        description: '外部连接',
        builtin: true,
        enabled: true,
        declared: ['spawn'],
        granted: ['spawn'],
        configFields: [],
        config: {},
        secretKeys: [],
        status: 'ready',
        error: null,
      },
    ])
    const user = userEvent.setup()
    const first = render(<AiWorkflowPage />)
    await screen.findByRole('heading', { name: '研发' })

    await user.click(screen.getByRole('button', { name: '搜索命令' }))
    const dialog = await screen.findByRole('dialog', { name: '命令面板' })
    await user.click(within(dialog).getByRole('option', { name: /^设置：通知/ }))
    expect(await screen.findByRole('heading', { name: '通知' })).toBeInTheDocument()
    expect(window.location.pathname).toBe('/settings/notifications')

    const nav = screen.getByRole('navigation', { name: '设置栏目' })
    expect(within(nav).getByRole('button', { name: '通知' })).toHaveAttribute(
      'aria-current',
      'page',
    )
    expect(screen.getByText('桌面通知')).toBeInTheDocument()
    expect(screen.getByText('应用内')).toBeInTheDocument()
    expect(screen.queryByText('外部连接')).not.toBeInTheDocument()
    expect(screen.getAllByRole('switch')).toHaveLength(2)
    expect(screen.queryByText(/软件更新/)).not.toBeInTheDocument()

    await user.click(screen.getByRole('switch', { name: '启用插件 桌面通知' }))
    await waitFor(() => expect(kernel.dispatched).toHaveLength(1))
    expect(kernel.dispatched[0]).toMatchObject({
      type: 'plugin.set',
      pluginId: 'desktop',
      enabled: false,
    })

    await user.click(screen.getByRole('button', { name: '配置与授权：桌面通知' }))
    expect(await screen.findByRole('dialog', { name: '编辑插件' })).toBeInTheDocument()
    expect(screen.getByRole('checkbox', { name: '桌面通知 授权 notify' })).toBeChecked()
    await user.click(screen.getByRole('button', { name: '取消' }))
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())

    // 深链刷新保持通知页与当前栏目标记
    first.unmount()
    window.history.replaceState(null, '', '/settings/notifications')
    render(<AiWorkflowPage />)
    expect(await screen.findByRole('heading', { name: '通知' })).toBeInTheDocument()
    expect(window.location.pathname).toBe('/settings/notifications')
    expect(
      within(screen.getByRole('navigation', { name: '设置栏目' })).getByRole('button', {
        name: '通知',
      }),
    ).toHaveAttribute('aria-current', 'page')
  })

  it('设置侧栏按约定顺序列出 11 个一级栏目：连接、Harness 在用量之后，旧插件/运行时栏目消失', async () => {
    seedBase()
    const user = userEvent.setup()
    render(<AiWorkflowPage />)
    await screen.findByRole('heading', { name: '研发' })

    await openView(user, '设置')
    const nav = screen.getByRole('navigation', { name: '设置栏目' })
    expect(
      within(nav)
        .getAllByRole('button')
        .map((button) => button.textContent),
    ).toEqual([
      '通用',
      '外观',
      '通知',
      '智能体',
      '工作流',
      '定时任务',
      '用量',
      '连接',
      'Harness',
      '依赖',
      '服务',
    ])
    expect(within(nav).queryByRole('button', { name: '插件' })).not.toBeInTheDocument()
    expect(within(nav).queryByRole('button', { name: '运行时' })).not.toBeInTheDocument()
  })

  it('侧栏只列通用插件子项，连接插件不进出侧栏；连接子页从总览卡片进入并可返回总览', async () => {
    seedBase()
    kernel.setView('plugins.all', undefined, [
      pluginView({
        id: 'feishu',
        kind: 'channel',
        name: '飞书',
        description: '只把需要人拍板的事推到飞书',
        declared: ['spawn'],
        granted: ['spawn'],
        configFields: [],
        config: {},
        status: 'ready',
      }),
      pluginView(),
      pluginView({
        id: 'desktop',
        kind: 'channel',
        category: 'notifications',
        name: '桌面通知',
        status: 'ready',
      }),
      pluginView({
        id: 'ai-workflow',
        kind: 'app',
        category: 'general',
        name: 'AI 工作流',
        status: 'ready',
      }),
      pluginView({
        id: 'misc',
        kind: 'source',
        category: 'general',
        name: '杂项插件',
        status: 'ready',
      }),
    ])
    const user = userEvent.setup()
    render(<AiWorkflowPage />)
    await screen.findByRole('heading', { name: '研发' })

    await openView(user, '设置')
    const nav = screen.getByRole('navigation', { name: '设置栏目' })
    expect(within(nav).queryByRole('group', { name: '连接' })).not.toBeInTheDocument()
    expect(within(nav).queryByRole('button', { name: 'GitHub' })).not.toBeInTheDocument()
    expect(within(nav).queryByRole('button', { name: '飞书' })).not.toBeInTheDocument()
    expect(within(nav).queryByRole('button', { name: 'Webhook 来源' })).not.toBeInTheDocument()
    const generalGroup = within(nav).getByRole('group', { name: '通用' })
    expect(within(generalGroup).getByRole('button', { name: '插件' })).toBeInTheDocument()
    expect(within(nav).queryByRole('button', { name: 'AI 工作流' })).not.toBeInTheDocument()
    expect(within(nav).queryByRole('button', { name: '桌面通知' })).not.toBeInTheDocument()

    // 通用 → 插件子页只列通用非 app 插件
    await user.click(within(generalGroup).getByRole('button', { name: '插件' }))
    expect(await screen.findByRole('heading', { name: '插件' })).toBeInTheDocument()
    expect(window.location.pathname).toBe('/settings/general/plugins')
    expect(await screen.findByText('杂项插件')).toBeInTheDocument()
    expect(screen.queryByText('AI 工作流')).not.toBeInTheDocument()

    // 连接总览卡片 → Webhook 子页通用表单；侧栏父项标记当前页，子页可返回总览
    await user.click(within(nav).getByRole('button', { name: '连接' }))
    expect(await screen.findByRole('heading', { name: '连接' })).toBeInTheDocument()
    expect(window.location.pathname).toBe('/settings/connections')
    const webhookCard = await screen.findByRole('button', { name: '打开连接 Webhook 来源' })
    await user.click(webhookCard)
    expect(await screen.findByRole('heading', { name: 'Webhook 来源' })).toBeInTheDocument()
    expect(window.location.pathname).toBe('/settings/connections/webhook')
    expect(screen.getByLabelText('Webhook 来源 监听端口')).toHaveValue('47615')
    expect(within(nav).getByRole('button', { name: '连接' })).toHaveAttribute(
      'aria-current',
      'page',
    )
    await user.click(screen.getByRole('button', { name: '返回连接' }))
    expect(await screen.findByRole('heading', { name: '连接' })).toBeInTheDocument()
    expect(window.location.pathname).toBe('/settings/connections')
    expect(screen.queryByRole('button', { name: '返回连接' })).not.toBeInTheDocument()
  })

  it('只有 app 插件时通用不显示插件子项，直接访问 /settings/general/plugins 也不列 app', async () => {
    seedBase()
    kernel.setView('plugins.all', undefined, [
      pluginView({
        id: 'ai-workflow',
        kind: 'app',
        category: 'general',
        name: 'AI 工作流',
        status: 'ready',
        description: '',
      }),
    ])
    const user = userEvent.setup()
    render(<AiWorkflowPage />)
    await screen.findByRole('heading', { name: '研发' })

    await openView(user, '设置')
    const nav = screen.getByRole('navigation', { name: '设置栏目' })
    expect(within(nav).queryByRole('button', { name: '插件' })).not.toBeInTheDocument()

    act(() => {
      window.history.replaceState(null, '', '/settings/general/plugins')
      window.dispatchEvent(new PopStateEvent('popstate'))
    })
    expect(await screen.findByRole('heading', { name: '插件' })).toBeInTheDocument()
    expect(await screen.findByText('未发现插件')).toBeInTheDocument()
    expect(screen.queryByText('AI 工作流')).not.toBeInTheDocument()
  })

  it('未知或非连接插件子项回到看板并归一地址；内置 GitHub 与动态连接子项仍可访问', async () => {
    seedBase()
    kernel.setView('plugins.all', undefined, [
      pluginView({ id: 'feishu', name: '飞书', kind: 'channel', status: 'ready' }),
      pluginView({
        id: 'notify',
        category: 'notifications',
        name: '桌面通知',
        kind: 'channel',
        status: 'ready',
      }),
      pluginView({
        id: 'cross-exec',
        category: 'connections',
        name: '连接执行器',
        kind: 'executor',
        status: 'ready',
      }),
    ])
    window.history.replaceState(null, '', '/settings/connections/ghost')
    const first = render(<AiWorkflowPage />)

    expect(await screen.findByRole('heading', { name: '研发' })).toBeInTheDocument()
    await waitFor(() => expect(window.location.pathname).toBe('/'))
    expect(screen.queryByRole('heading', { name: '连接' })).not.toBeInTheDocument()
    expect(screen.queryByText('未找到连接插件')).not.toBeInTheDocument()
    first.unmount()

    for (const invalid of ['notify', 'cross-exec']) {
      window.history.replaceState(null, '', `/settings/connections/${invalid}`)
      const view = render(<AiWorkflowPage />)
      expect(await screen.findByRole('heading', { name: '研发' })).toBeInTheDocument()
      await waitFor(() => expect(window.location.pathname).toBe('/'))
      expect(screen.queryByText('未找到连接插件')).not.toBeInTheDocument()
      view.unmount()
    }

    window.history.replaceState(null, '', '/settings/connections/feishu')
    render(<AiWorkflowPage />)
    expect(await screen.findByRole('heading', { name: '飞书' })).toBeInTheDocument()
    expect(window.location.pathname).toBe('/settings/connections/feishu')

    act(() => {
      window.history.replaceState(null, '', '/settings/connections/github')
      window.dispatchEvent(new PopStateEvent('popstate'))
    })
    expect(await screen.findByRole('heading', { name: 'GitHub' })).toBeInTheDocument()
    expect(window.location.pathname).toBe('/settings/connections/github')
  })

  it('连接 → 飞书子页含插件启停/授权与原飞书连接面板', async () => {
    seedBase()
    window.workbench = {
      ...window.workbench,
      lark: (() => Promise.resolve(larkStatus)) as unknown as typeof window.workbench.lark,
    }
    kernel.setView('plugins.all', undefined, [
      pluginView({
        id: 'feishu',
        kind: 'channel',
        name: '飞书',
        description: '只把需要人拍板的事推到飞书',
        declared: ['spawn'],
        granted: ['spawn'],
        configFields: [],
        config: {},
        status: 'ready',
      }),
    ])
    window.history.replaceState(null, '', '/settings/connections/feishu')
    render(<AiWorkflowPage />)

    expect(await screen.findByRole('heading', { name: '飞书' })).toBeInTheDocument()
    expect(screen.getByRole('switch', { name: '启用插件 飞书' })).toBeInTheDocument()
    expect(screen.getByRole('checkbox', { name: '飞书 授权 spawn' })).toBeChecked()
    expect(screen.getByRole('heading', { name: '飞书连接' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: '添加连接' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: '管理本机应用' })).toBeInTheDocument()
    const nav = screen.getByRole('navigation', { name: '设置栏目' })
    expect(within(nav).getByRole('button', { name: '连接' })).toHaveAttribute(
      'aria-current',
      'page',
    )
    expect(within(nav).queryByRole('button', { name: '飞书' })).not.toBeInTheDocument()
    expect(screen.getByRole('button', { name: '返回连接' })).toBeInTheDocument()
  })

  it('旧 /settings/plugins 客户端重定向到 /settings/connections 并保留 project / workflow', async () => {
    seedBase()
    kernel.setView('projects.all', undefined, [project, otherProject])
    kernel.setView('workflows.all', undefined, [wf, secondWorkflow])
    kernel.setView('tasks.byProject', { projectId: 'p2' }, [])
    window.history.replaceState(null, '', '/settings/plugins?project=p2&workflow=w2')
    render(<AiWorkflowPage />)

    expect(await screen.findByRole('heading', { name: '连接' })).toBeInTheDocument()
    await waitFor(() => expect(window.location.pathname).toBe('/settings/connections'))
    expect(window.location.search).toBe('?project=p2&workflow=w2')
    expect(await screen.findByText('未发现其他连接插件')).toBeInTheDocument()

    act(() => {
      window.history.replaceState(null, '', '/settings/plugins?project=p2&workflow=w2')
      window.dispatchEvent(new PopStateEvent('popstate'))
    })
    expect(await screen.findByRole('heading', { name: '连接' })).toBeInTheDocument()
    await waitFor(() => expect(window.location.pathname).toBe('/settings/connections'))
    expect(window.location.search).toBe('?project=p2&workflow=w2')
  })

  it('连接 → GitHub 内置条目：总览状态摘要，点击进 /settings/connections/github，只读展示 gh 检测', async () => {
    seedBase()
    kernel.setView('plugins.all', undefined, [])
    kernel.setView('system.dependencies', undefined, [
      {
        id: 'node',
        label: 'Node.js',
        purpose: '运行工作台服务与脚本',
        status: 'ok',
        version: '22.13.0',
        path: 'C:/Program Files/nodejs/node.exe',
        authSource: null,
        hint: null,
      },
      {
        id: 'gh',
        label: 'GitHub CLI',
        purpose: '为代码托管连接器调用 GitHub API 提供凭据',
        status: 'ok',
        version: '2.108.0',
        path: 'C:/Program Files/GitHub CLI/gh.exe',
        authSource: 'gh',
        hint: null,
      },
    ])
    const user = userEvent.setup()
    render(<AiWorkflowPage />)
    await screen.findByRole('heading', { name: '研发' })

    await openSection(user, '连接')
    expect(await screen.findByRole('heading', { name: '连接' })).toBeInTheDocument()
    expect(window.location.pathname).toBe('/settings/connections')
    const card = await screen.findByRole('button', { name: '打开连接 GitHub' })
    expect(within(card).getByText('可用')).toBeInTheDocument()

    await user.click(card)
    expect(await screen.findByRole('heading', { name: 'GitHub' })).toBeInTheDocument()
    expect(window.location.pathname).toBe('/settings/connections/github')
    expect(await screen.findByText('GitHub CLI')).toBeInTheDocument()
    expect(screen.getByText('v2.108.0')).toBeInTheDocument()
    expect(screen.getByText('C:/Program Files/GitHub CLI/gh.exe')).toBeInTheDocument()
    expect(screen.getByText('凭据来源：gh 登录')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: '重新检查 GitHub 连接' })).toBeEnabled()
    expect(screen.queryByRole('switch')).not.toBeInTheDocument()
    expect(screen.queryByRole('checkbox')).not.toBeInTheDocument()
    const nav = screen.getByRole('navigation', { name: '设置栏目' })
    expect(within(nav).getByRole('button', { name: '连接' })).toHaveAttribute(
      'aria-current',
      'page',
    )
    expect(within(nav).queryByRole('button', { name: 'GitHub' })).not.toBeInTheDocument()
    expect(screen.getByRole('button', { name: '返回连接' })).toBeInTheDocument()
  })

  it('Harness：总览列卡片/告警/无插件 CLI，侧栏只列分组标题，子页按执行器展示并可返回总览', async () => {
    seedBase()
    kernel.setView('plugins.all', undefined, [
      harnessPlugin(),
      harnessPlugin({
        id: 'claude',
        name: 'Claude Code',
        description: '用 Claude Code CLI 执行任务',
        configFields: [
          { key: 'command', label: '命令', type: 'text', required: true, default: 'claude' },
          { key: 'profile', label: 'Profile', type: 'text', default: '' },
        ],
      }),
    ])
    kernel.setView('runtimes.all', undefined, [
      runtime,
      {
        ...runtime,
        id: 'r2',
        name: 'claude',
        executorKey: 'claude',
        command: 'claude',
        profile: '',
      },
      { ...runtime, id: 'r3', name: '旧连接', executorKey: 'ghost' },
    ])
    kernel.setView('runtimes.detected', undefined, [
      {
        command: 'codex',
        label: 'Codex CLI',
        path: 'C:/tools/codex.exe',
        executorKey: '',
        supported: false,
      },
    ])
    const user = userEvent.setup()
    render(<AiWorkflowPage />)
    await screen.findByRole('heading', { name: '研发' })

    await openView(user, '设置')
    const nav = screen.getByRole('navigation', { name: '设置栏目' })
    expect(within(nav).queryByRole('group', { name: 'Harness' })).not.toBeInTheDocument()
    expect(within(nav).queryByRole('button', { name: 'DeepSeek Harness' })).not.toBeInTheDocument()
    expect(within(nav).queryByRole('button', { name: 'Claude Code' })).not.toBeInTheDocument()

    await user.click(within(nav).getByRole('button', { name: 'Harness' }))
    expect(await screen.findByRole('heading', { name: 'Harness' })).toBeInTheDocument()
    expect(window.location.pathname).toBe('/settings/harness')
    expect(await screen.findByText('本机已安装但无对应执行器插件的 CLI')).toBeInTheDocument()
    expect(screen.getByText('Codex CLI')).toBeInTheDocument()
    expect(await screen.findByText('未注册执行器的运行时')).toBeInTheDocument()
    expect(screen.getByText('旧连接')).toBeInTheDocument()
    expect(screen.getByText('ghost')).toBeInTheDocument()

    const cards = screen.getByRole('region', { name: '执行器插件' })
    expect(within(cards).getByText('DeepSeek Harness')).toBeInTheDocument()
    expect(within(cards).getByText('Claude Code')).toBeInTheDocument()
    await user.click(within(cards).getByRole('button', { name: /Claude Code/ }))
    expect(await screen.findByRole('heading', { name: 'Harness' })).toBeInTheDocument()
    expect(window.location.pathname).toBe('/settings/harness/claude')
    expect(await screen.findByLabelText('Claude Code 命令')).toHaveValue('claude')
    expect(within(nav).getByRole('button', { name: 'Harness' })).toHaveAttribute(
      'aria-current',
      'page',
    )
    expect(screen.getByRole('button', { name: '编辑运行时 claude' })).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: '编辑运行时 ds' })).not.toBeInTheDocument()

    await user.click(screen.getByRole('button', { name: '返回 Harness' }))
    expect(await screen.findByText('未注册执行器的运行时')).toBeInTheDocument()
    expect(window.location.pathname).toBe('/settings/harness')
    expect(screen.queryByRole('button', { name: '返回 Harness' })).not.toBeInTheDocument()
    const overviewCards = screen.getByRole('region', { name: '执行器插件' })
    await user.click(within(overviewCards).getByRole('button', { name: /DeepSeek Harness/ }))
    expect(window.location.pathname).toBe('/settings/harness/dsh')
    expect(await screen.findByLabelText('DeepSeek Harness 命令')).toHaveValue('dsh')
  })

  it('旧 /settings/runtimes 自动重定向到 Harness 并保留 project/workflow 参数', async () => {
    seedBase()
    kernel.setView('plugins.all', undefined, [harnessPlugin()])
    window.history.replaceState(null, '', '/settings/runtimes?project=p1&workflow=w1')
    render(<AiWorkflowPage />)

    expect(await screen.findByRole('heading', { name: 'Harness' })).toBeInTheDocument()
    await waitFor(() => expect(window.location.pathname).toBe('/settings/harness'))
    expect(window.location.search).toBe('?project=p1&workflow=w1')
    const nav = screen.getByRole('navigation', { name: '设置栏目' })
    expect(within(nav).getByRole('button', { name: 'Harness' })).toHaveAttribute(
      'aria-current',
      'page',
    )
    expect(within(nav).queryByRole('button', { name: '运行时' })).not.toBeInTheDocument()
  })

  it('未知 Harness 子项回到看板并归一地址，app 插件不充作执行器', async () => {
    seedBase()
    kernel.setView('plugins.all', undefined, [
      harnessPlugin(),
      harnessPlugin({ id: 'ghost', kind: 'app', name: '应用外壳' }),
    ])
    window.history.replaceState(null, '', '/settings/harness/ghost')
    render(<AiWorkflowPage />)

    expect(await screen.findByRole('heading', { name: '研发' })).toBeInTheDocument()
    await waitFor(() => expect(window.location.pathname).toBe('/'))
    expect(screen.queryByRole('heading', { name: 'Harness' })).not.toBeInTheDocument()
  })

  it('线程详情深链刷新恢复线程页，返回回看板', async () => {
    seedBase()
    const threadedTask: Task = { ...task, threadId: 'th1' }
    kernel.setView('tasks.byProject', { projectId: 'p1' }, [threadedTask])
    kernel.setView('task.byId', { taskId: 't1' }, threadedTask)
    kernel.setView(
      'thread.byId',
      { threadId: 'th1' },
      { thread, tasks: [threadedTask], sessions: {} },
    )
    window.history.replaceState(null, '', '/threads/th1')
    const user = userEvent.setup()
    render(<AiWorkflowPage />)
    expect(await screen.findByRole('region', { name: '线程详情' })).toBeInTheDocument()
    expect(window.location.pathname).toBe('/threads/th1')

    await user.click(screen.getByRole('button', { name: '返回' }))
    expect(await screen.findByRole('heading', { name: '研发' })).toBeInTheDocument()
    expect(window.location.pathname).toBe('/')
  })

  it('popstate 按地址恢复任务、设置与看板', async () => {
    seedBase()
    render(<AiWorkflowPage />)
    expect(await screen.findByRole('heading', { name: '研发' })).toBeInTheDocument()
    const travel = (url: string): void => {
      act(() => {
        window.history.replaceState(null, '', url)
        window.dispatchEvent(new PopStateEvent('popstate'))
      })
    }

    travel('/tasks/t1')
    expect(await screen.findByRole('region', { name: '任务详情' })).toBeInTheDocument()
    expect(window.location.pathname).toBe('/tasks/t1')

    travel('/settings/agents')
    expect(await screen.findByRole('heading', { name: '智能体' })).toBeInTheDocument()
    expect(screen.queryByRole('region', { name: '任务详情' })).not.toBeInTheDocument()
    expect(window.location.pathname).toBe('/settings/agents')

    travel('/')
    expect(await screen.findByRole('heading', { name: '研发' })).toBeInTheDocument()
    expect(window.location.pathname).toBe('/')
  })

  it('未知地址与 /settings 根地址在挂载时归一化', async () => {
    seedBase()
    window.history.replaceState(null, '', '/unknown')
    const first = render(<AiWorkflowPage />)
    expect(await screen.findByRole('heading', { name: '研发' })).toBeInTheDocument()
    await waitFor(() => expect(window.location.pathname).toBe('/'))

    first.unmount()
    window.history.replaceState(null, '', '/settings')
    render(<AiWorkflowPage />)
    expect(await screen.findByRole('heading', { name: '智能体' })).toBeInTheDocument()
    await waitFor(() => expect(window.location.pathname).toBe('/settings/agents'))
  })

  it('设置根与末尾斜杠都归一到 /settings/agents，刷新与前进后退保持', async () => {
    seedBase()
    window.history.replaceState(null, '', '/settings/')
    const first = render(<AiWorkflowPage />)
    expect(await screen.findByRole('heading', { name: '智能体' })).toBeInTheDocument()
    await waitFor(() => expect(window.location.pathname).toBe('/settings/agents'))

    const travel = (url: string): void => {
      act(() => {
        window.history.replaceState(null, '', url)
        window.dispatchEvent(new PopStateEvent('popstate'))
      })
    }
    travel('/settings/general')
    expect(await screen.findByRole('heading', { name: '通用' })).toBeInTheDocument()
    expect(window.location.pathname).toBe('/settings/general')
    travel('/settings/appearance')
    expect(await screen.findByRole('heading', { name: '外观' })).toBeInTheDocument()

    first.unmount()
    window.history.replaceState(null, '', '/settings/appearance')
    render(<AiWorkflowPage />)
    expect(await screen.findByRole('heading', { name: '外观' })).toBeInTheDocument()
    const nav = screen.getByRole('navigation', { name: '设置栏目' })
    expect(within(nav).getByRole('button', { name: '外观' })).toHaveAttribute(
      'aria-current',
      'page',
    )
  })

  it('设置切换栏目保留工作区与工作流上下文，/settings/rules 仍回看板', async () => {
    seedBase()
    kernel.setView('projects.all', undefined, [project, otherProject])
    kernel.setView('workflows.all', undefined, [wf, secondWorkflow])
    kernel.setView('tasks.byProject', { projectId: 'p2' }, [])
    const user = userEvent.setup()
    render(<AiWorkflowPage />)
    expect(await screen.findByRole('heading', { name: '研发' })).toBeInTheDocument()

    await user.click(screen.getByRole('button', { name: '工作区：另一个项目' }))
    await user.click(screen.getByRole('combobox', { name: '选择工作流' }))
    await user.click(await screen.findByRole('option', { name: '缺陷流程' }))
    expect(window.location.search).toBe('?project=p2&workflow=w2')

    await user.click(screen.getByRole('button', { name: '设置' }))
    expect(await screen.findByRole('heading', { name: '智能体' })).toBeInTheDocument()
    expect(window.location.pathname).toBe('/settings/agents')
    expect(window.location.search).toBe('?project=p2&workflow=w2')

    await user.click(screen.getByRole('button', { name: '外观' }))
    expect(await screen.findByRole('heading', { name: '外观' })).toBeInTheDocument()
    expect(window.location.pathname).toBe('/settings/appearance')
    expect(window.location.search).toBe('?project=p2&workflow=w2')

    act(() => {
      window.history.replaceState(null, '', '/settings/rules?project=p2&workflow=w2')
      window.dispatchEvent(new PopStateEvent('popstate'))
    })
    expect(await screen.findByRole('heading', { name: '缺陷流程' })).toBeInTheDocument()
    await waitFor(() => expect(window.location.pathname).toBe('/'))
    expect(window.location.search).toBe('?project=p2&workflow=w2')
  })

  it('未知的 project/workflow 参数在数据就绪后被归一化，界面保持默认项', async () => {
    seedBase()
    window.history.replaceState(null, '', '/?project=__missing__&workflow=__missing__')
    render(<AiWorkflowPage />)

    expect(await screen.findByRole('heading', { name: '研发' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: '工作区：工作台' })).toHaveAttribute(
      'aria-current',
      'page',
    )
    await waitFor(() => {
      expect(window.location.pathname).toBe('/')
      expect(window.location.search).toBe('')
    })
  })

  it('删除当前工作区后，地址去掉失效的 project 参数并回落到剩余首个工作区', async () => {
    seedBase()
    kernel.setView('projects.all', undefined, [project, otherProject])
    kernel.setView('tasks.byProject', { projectId: 'p2' }, [])
    window.history.replaceState(null, '', '/?project=p2')
    dispatchWith(<C extends Command>(command: C): CommandDispatchResult<C> => {
      if (command.type === 'project.remove' && command.id === 'p2') {
        kernel.setView('projects.all', undefined, [project])
      }
      return { facts: [], value: null } as CommandDispatchResult<C>
    })
    const user = userEvent.setup()
    render(<AiWorkflowPage />)

    expect(await screen.findByRole('heading', { name: '研发' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: '工作区：另一个项目' })).toHaveAttribute(
      'aria-current',
      'page',
    )
    await user.click(screen.getByRole('button', { name: '删除工作区 另一个项目' }))
    const confirm = screen.getByRole('dialog', { name: '删除工作区' })
    await user.click(within(confirm).getByRole('button', { name: '删除' }))

    await waitFor(() => {
      expect(window.location.pathname).toBe('/')
      expect(window.location.search).toBe('')
    })
    expect(await screen.findByRole('button', { name: '工作区：工作台' })).toHaveAttribute(
      'aria-current',
      'page',
    )
  })

  it('删除当前工作流后，地址去掉失效的 workflow 参数并保留有效工作区', async () => {
    seedBase()
    kernel.setView('workflows.all', undefined, [wf, secondWorkflow])
    window.history.replaceState(null, '', '/?project=p1&workflow=w2')
    dispatchWith(<C extends Command>(command: C): CommandDispatchResult<C> => {
      if (command.type === 'workflow.remove' && command.id === 'w2') {
        kernel.setView('workflows.all', undefined, [wf])
      }
      return { facts: [], value: null } as CommandDispatchResult<C>
    })
    const user = userEvent.setup()
    render(<AiWorkflowPage />)

    expect(await screen.findByRole('heading', { name: '缺陷流程' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: '工作区：工作台' })).toHaveAttribute(
      'aria-current',
      'page',
    )
    await openSection(user, '工作流')
    expect(await screen.findByRole('heading', { name: '工作流' })).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: '删除工作流 缺陷流程' }))
    const confirm = screen.getByRole('dialog', { name: '删除工作流' })
    await user.click(within(confirm).getByRole('button', { name: '删除' }))

    await waitFor(() => {
      expect(window.location.pathname).toBe('/settings/workflows')
      expect(window.location.search).toBe('?project=p1')
    })
    await user.click(screen.getByRole('button', { name: '返回工作台' }))
    expect(await screen.findByRole('heading', { name: '研发' })).toBeInTheDocument()
    expect(window.location.pathname).toBe('/')
    expect(window.location.search).toBe('?project=p1')
  })

  it('看板/任务详情页/拖拽/新建任务/拖到归档全流程', async () => {
    seedBase()
    dispatchWith(<C extends Command>(command: C): CommandDispatchResult<C> => {
      if (command.type === 'task.create') {
        const created: Task = { ...task, id: 't2', title: command.input.title }
        kernel.setView('tasks.byProject', { projectId: 'p1' }, [task, created])
        return { facts: [], value: created } as unknown as CommandDispatchResult<C>
      }
      return { facts: [], value: null } as CommandDispatchResult<C>
    })
    const user = userEvent.setup()
    render(<AiWorkflowPage />)

    expect(await screen.findByRole('heading', { name: '研发' })).toBeInTheDocument()

    // 单击任务卡进入任务详情页（页面，不是弹窗）：运行记录来自 runs.byTask 视图；
    // 事件视图未就绪时回落 output
    await user.click(screen.getByLabelText('任务：任务A'))
    expect(await screen.findByRole('region', { name: '任务详情' })).toBeInTheDocument()
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
    expect(await screen.findByText('hello')).toBeInTheDocument()

    // 返回回到看板
    await user.click(screen.getByRole('button', { name: '返回' }))
    expect(screen.queryByRole('region', { name: '任务详情' })).not.toBeInTheDocument()
    expect(screen.getByRole('heading', { name: '研发' })).toBeInTheDocument()

    // 拖到另一阶段：发 task.move 命令
    dragTo('任务：任务A', '阶段：审核')
    await waitFor(() => expectDispatched({ type: 'task.move', id: 't1', stageId: 's1' }))

    // 新建任务：默认从首阶段开始，创建后由视图刷新出现新卡片
    await user.click(screen.getByRole('button', { name: '新建任务' }))
    expect(screen.getByRole('combobox', { name: '起始阶段' })).toHaveTextContent('待办')
    await user.type(screen.getByLabelText('任务标题'), '新任务')
    await user.click(screen.getByRole('button', { name: '新建' }))
    await waitFor(() =>
      expectDispatched({
        type: 'task.create',
        input: expect.objectContaining({
          workflowId: 'w1',
          stageId: 's0',
          title: '新任务',
          projectId: 'p1',
        }),
      }),
    )

    // 拖到「归档」区：发 task.complete 命令
    expect(await screen.findByText('新任务')).toBeInTheDocument()
    dragTo('任务：新任务', '归档区')
    await waitFor(() => expectDispatched({ type: 'task.archive', id: 't2' }))
  })

  it('配置项都收在设置里，左侧二级栏目切换，互不混排', async () => {
    seedBase()
    const user = userEvent.setup()
    render(<AiWorkflowPage />)

    expect(await screen.findByRole('heading', { name: '研发' })).toBeInTheDocument()
    expect(screen.queryByText('运行时')).not.toBeInTheDocument()
    // 工作台里没有设置栏目
    expect(screen.queryByRole('navigation', { name: '设置栏目' })).not.toBeInTheDocument()

    await openSection(user, 'Harness')
    expect(await screen.findByRole('heading', { name: 'Harness' })).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: '新建运行时' })).not.toBeInTheDocument()
    expect(screen.queryByRole('heading', { name: '智能体' })).not.toBeInTheDocument()
    expect(screen.queryByRole('heading', { name: '工作流' })).not.toBeInTheDocument()

    await openSection(user, '智能体')
    expect(await screen.findByRole('heading', { name: '智能体' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: '新建智能体' })).toBeInTheDocument()
    expect(screen.queryByRole('heading', { name: 'Harness' })).not.toBeInTheDocument()

    await openSection(user, '工作流')
    expect(await screen.findByRole('heading', { name: '工作流' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: '新建工作流' })).toBeInTheDocument()
    expect(screen.queryByRole('heading', { name: '智能体' })).not.toBeInTheDocument()

    await openSection(user, '定时任务')
    expect(await screen.findByRole('heading', { name: '定时任务' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: '新建定时任务' })).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: '新建规则' })).not.toBeInTheDocument()
    expect(screen.queryByRole('heading', { name: '工作流' })).not.toBeInTheDocument()

    await openSection(user, '用量')
    expect(await screen.findByRole('heading', { name: '用量' })).toBeInTheDocument()
    expect(await screen.findByText('还没有已结束的轮次。')).toBeInTheDocument()
    expect(screen.queryByRole('heading', { name: '定时任务' })).not.toBeInTheDocument()

    await openSection(user, '连接')
    expect(await screen.findByRole('heading', { name: '连接' })).toBeInTheDocument()
    expect(await screen.findByText('未发现其他连接插件')).toBeInTheDocument()
    expect(screen.queryByRole('heading', { name: '定时任务' })).not.toBeInTheDocument()
  })

  it('配置页默认不显示新增表单，点击新建才弹出', async () => {
    seedBase()
    kernel.setView('plugins.all', undefined, [harnessPlugin()])
    const user = userEvent.setup()
    render(<AiWorkflowPage />)

    await openSection(user, 'Harness')
    const cards = await screen.findByRole('region', { name: '执行器插件' })
    await user.click(within(cards).getByRole('button', { name: /DeepSeek Harness/ }))
    expect(await screen.findByRole('button', { name: '新建运行时' })).toBeInTheDocument()
    expect(screen.queryByLabelText('运行时名称')).not.toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: '新建运行时' }))
    expect(await screen.findByLabelText('运行时名称')).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: '取消' }))
    expect(screen.queryByLabelText('运行时名称')).not.toBeInTheDocument()

    await openSection(user, '智能体')
    await user.click(await screen.findByRole('button', { name: '新建智能体' }))
    expect(await screen.findByLabelText('智能体名称')).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: '取消' }))
    expect(screen.queryByLabelText('智能体名称')).not.toBeInTheDocument()

    await openSection(user, '工作流')
    await user.click(await screen.findByRole('button', { name: '新建工作流' }))
    await user.click(screen.getByRole('menuitem', { name: '从空白新建工作流' }))
    expect(await screen.findByRole('heading', { name: '未命名工作流' })).toBeInTheDocument()
    expect(window.location.pathname).toBe('/settings/workflows/new')
    // 默认选中内置待办：点画布空白取消选中后右侧才显示工作流设置
    expect(screen.queryByLabelText('工作流名称')).not.toBeInTheDocument()
    fireEvent.click(screen.getByRole('region', { name: '阶段画布' }))
    expect(screen.getByLabelText('工作流名称')).toBeInTheDocument()
    // 新建草稿在画布页：取消丢弃草稿回清单，再切下一个栏目
    await user.click(screen.getByRole('button', { name: '取消' }))
    expect(await screen.findByRole('heading', { name: '工作流' })).toBeInTheDocument()
    expect(screen.queryByLabelText('工作流名称')).not.toBeInTheDocument()

    await openSection(user, '定时任务')
    await user.click(await screen.findByRole('button', { name: '新建定时任务' }))
    expect(await screen.findByLabelText('定时任务名称')).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: '取消' }))
    expect(screen.queryByLabelText('定时任务名称')).not.toBeInTheDocument()
  })

  it('工作流视图加载失败展示错误', async () => {
    kernel.failView('workflows.all', undefined, 'boom')
    render(<AiWorkflowPage />)
    expect(await screen.findByText('boom')).toBeInTheDocument()
  })

  it('任务列表加载失败展示错误', async () => {
    kernel.setView('projects.all', undefined, [project])
    kernel.setView('workflows.all', undefined, [wf])
    kernel.setView('agents.all', undefined, [agent])
    kernel.failView('tasks.byProject', { projectId: 'p1' }, 'tboom')
    render(<AiWorkflowPage />)
    expect(await screen.findByText('tboom')).toBeInTheDocument()
  })

  it('运行记录加载失败在任务详情页展示错误', async () => {
    seedBase()
    kernel.failView('runs.byTask', { taskId: 't1' }, 'rboom')
    const user = userEvent.setup()
    render(<AiWorkflowPage />)
    await user.click(await screen.findByLabelText('任务：任务A'))
    expect(await screen.findByText('rboom')).toBeInTheDocument()
  })

  it('拖拽失败展示错误', async () => {
    seedBase()
    dispatchWith(() => Promise.reject(new Error('mboom')))
    render(<AiWorkflowPage />)
    await screen.findByRole('heading', { name: '研发' })
    dragTo('任务：任务A', '阶段：审核')
    expect(await screen.findByText('mboom')).toBeInTheDocument()
  })

  it('写命令失败为非 Error 时按字符串展示', async () => {
    seedBase()
    dispatchWith(() => Promise.reject('纯文本失败'))
    render(<AiWorkflowPage />)
    await screen.findByRole('heading', { name: '研发' })
    dragTo('任务：任务A', '阶段：审核')
    expect(await screen.findByText('纯文本失败')).toBeInTheDocument()
  })

  it('拖到归档失败展示错误', async () => {
    seedBase()
    dispatchWith(() => Promise.reject(new Error('dboom')))
    render(<AiWorkflowPage />)
    await screen.findByRole('heading', { name: '研发' })
    dragTo('任务：任务A', '归档区')
    expect(await screen.findByText('dboom')).toBeInTheDocument()
  })

  it('创建任务失败：弹窗就地提示 + 页面顶部错误条各一份，弹窗不关', async () => {
    seedBase()
    dispatchWith(() => Promise.reject(new Error('cboom')))
    const user = userEvent.setup()
    render(<AiWorkflowPage />)
    await screen.findByRole('heading', { name: '研发' })
    await user.click(screen.getByRole('button', { name: '新建任务' }))
    await user.type(screen.getByLabelText('任务标题'), 'x')
    await user.click(screen.getByRole('button', { name: '新建' }))

    await waitFor(async () => expect((await screen.findAllByText('cboom')).length).toBe(2))
    expect(screen.getByRole('dialog')).toBeInTheDocument()
    expect(screen.getByLabelText('任务标题')).toHaveValue('x')
  })

  it('创建任务失败为非 Error 时按字符串展示', async () => {
    seedBase()
    dispatchWith(() => Promise.reject('纯文本创建失败'))
    const user = userEvent.setup()
    render(<AiWorkflowPage />)
    await screen.findByRole('heading', { name: '研发' })
    await user.click(screen.getByRole('button', { name: '新建任务' }))
    await user.type(screen.getByLabelText('任务标题'), 'x')
    await user.click(screen.getByRole('button', { name: '新建' }))

    await waitFor(async () => expect((await screen.findAllByText('纯文本创建失败')).length).toBe(2))
  })

  it('标题为空时不发命令，弹窗里给出必填错误', async () => {
    seedBase()
    const user = userEvent.setup()
    render(<AiWorkflowPage />)
    await user.click(await screen.findByRole('button', { name: '新建任务' }))
    await user.click(screen.getByRole('button', { name: '新建' }))

    const alert = await screen.findByRole('alert')
    expect(alert).toHaveTextContent('任务标题必填')
    expect(kernel.dispatched.filter((command) => command.type === 'task.create')).toHaveLength(0)
    expect(screen.getByRole('dialog')).toBeInTheDocument()
  })

  it('页面级错误条可关闭：顶部条关掉后只剩弹窗内的就地提示', async () => {
    seedBase()
    dispatchWith(() => Promise.reject(new Error('可关闭的错误')))
    const user = userEvent.setup()
    render(<AiWorkflowPage />)
    await user.click(await screen.findByRole('button', { name: '新建任务' }))
    await user.type(screen.getByLabelText('任务标题'), 'x')
    await user.click(screen.getByRole('button', { name: '新建' }))
    await waitFor(() => expect(screen.getAllByText('可关闭的错误')).toHaveLength(2))

    // 模态弹窗开着时 Radix 把背景标成 aria-hidden：关闭按钮要带 hidden 才取得到，
    // 再按容器区分——页面级错误条在弹窗外，弹窗内的 FormError 没有关闭入口
    const pageLevelDismiss = screen
      .getAllByRole('button', { name: '关闭错误提示', hidden: true })
      .find((el) => !el.closest('[role="dialog"]'))
    expect(pageLevelDismiss).toBeDefined()
    // 背景此刻不可交互（模态语义）：按钮落在 aria-hidden 的背景里
    expect(pageLevelDismiss?.closest('[aria-hidden="true"]')).not.toBeNull()

    // 关掉页面级错误条：只剩弹窗内那份就地提示
    // 背景按钮不可点（模态把背景的 pointer-events 也关掉了），这里程序化触发它的 onDismiss
    fireEvent.click(pageLevelDismiss as HTMLElement)
    const remaining = screen.getAllByText('可关闭的错误')
    expect(remaining).toHaveLength(1)
    expect(remaining[0].closest('[role="dialog"]')).not.toBeNull()

    // 弹窗关掉后错误不再残留
    await user.click(screen.getByRole('button', { name: '取消' }))
    expect(screen.queryByText('可关闭的错误')).not.toBeInTheDocument()
  })

  it('通知条的卡片视图读失败也在页面级错误条里暴露', async () => {
    seedBase()
    kernel.failView('cards.open', undefined, 'cards-boom')
    render(<AiWorkflowPage />)
    expect(await screen.findByText('cards-boom')).toBeInTheDocument()
  })

  it('项目视图读失败：页面级错误条播报，不静默退化成空态', async () => {
    seedBase()
    kernel.failView('projects.all', undefined, 'projects-boom')
    render(<AiWorkflowPage />)
    expect(await screen.findByText('projects-boom')).toBeInTheDocument()
  })

  it('工作流视图失效后看板跟随刷新', async () => {
    seedBase()
    render(<AiWorkflowPage />)
    expect(await screen.findByRole('heading', { name: '研发' })).toBeInTheDocument()

    kernel.setView('workflows.all', undefined, [{ ...wf, name: '研发v2' }])
    kernel.pushFacts(['workflow.updated'])
    expect(await screen.findByRole('heading', { name: '研发v2' })).toBeInTheDocument()
  })

  it('拖拽仍发命令；任务详情页可返回；取消新建弹窗', async () => {
    seedBase()
    const user = userEvent.setup()
    render(<AiWorkflowPage />)
    await screen.findByRole('heading', { name: '研发' })

    dragTo('任务：任务A', '阶段：审核')
    await waitFor(() => expectDispatched({ type: 'task.move', id: 't1', stageId: 's1' }))

    await user.click(screen.getByLabelText('任务：任务A'))
    expect(await screen.findByRole('region', { name: '任务详情' })).toBeInTheDocument()
    // 其它按键不影响详情路由
    await user.keyboard('a')
    expect(screen.getByRole('region', { name: '任务详情' })).toBeInTheDocument()
    await user.keyboard('{Escape}')
    await waitFor(() =>
      expect(screen.queryByRole('region', { name: '任务详情' })).not.toBeInTheDocument(),
    )

    await user.click(screen.getByRole('button', { name: '新建任务' }))
    await user.click(screen.getByRole('button', { name: '取消' }))
    expect(screen.queryByLabelText('任务标题')).not.toBeInTheDocument()
  })

  it('事实批次让任务视图重取；工作流清空后看板回到空态', async () => {
    seedBase()
    render(<AiWorkflowPage />)
    await screen.findByRole('heading', { name: '研发' })

    const second: Task = { ...task, id: 't2', title: '任务B' }
    kernel.setView('tasks.byProject', { projectId: 'p1' }, [task, second])
    kernel.pushFacts(['task.created'])
    expect(await screen.findByText('任务B')).toBeInTheDocument()

    kernel.setView('workflows.all', undefined, [])
    kernel.pushFacts(['workflow.removed'])
    expect(await screen.findByText(/还没有工作流/)).toBeInTheDocument()
  })

  it('任务视图失效后查询失败展示错误', async () => {
    seedBase()
    render(<AiWorkflowPage />)
    await screen.findByText('任务A')

    kernel.failView('tasks.byProject', { projectId: 'p1' }, 'tb')
    expect(await screen.findByText('tb')).toBeInTheDocument()
  })

  it('项目列表的「执行中」转圈来自 projects.executing：项目行与默认目录行都显示', async () => {
    seedBase()
    kernel.setView('projects.executing', undefined, { projectIds: ['p1'], unassigned: true })
    render(<AiWorkflowPage />)

    const busy = await screen.findByRole('button', { name: '工作区：工作台，执行中' })
    expect(busy.querySelector('[data-slot="executing-indicator"]')).not.toBeNull()
    const fallback = screen.getByRole('button', { name: '默认目录，执行中' })
    expect(fallback.querySelector('[data-slot="executing-indicator"]')).not.toBeNull()
  })

  it('projects.executing 视图失效后查询失败展示错误', async () => {
    seedBase()
    render(<AiWorkflowPage />)
    await screen.findByRole('button', { name: '工作区：工作台' })

    kernel.failView('projects.executing', undefined, 'executing-projects-boom')
    expect(await screen.findByText('executing-projects-boom')).toBeInTheDocument()
  })

  it('工作流视图失效后查询失败展示错误', async () => {
    seedBase()
    render(<AiWorkflowPage />)
    await screen.findByRole('heading', { name: '研发' })

    kernel.failView('workflows.all', undefined, 'reload-boom')
    expect(await screen.findByText('reload-boom')).toBeInTheDocument()
  })

  it('没有工作流时可到设置里新建（dispatch workflow.create）', async () => {
    kernel.setView('projects.all', undefined, [project])
    kernel.setView('workflows.all', undefined, [])
    kernel.setView('agents.all', undefined, [agent])
    const user = userEvent.setup()
    render(<AiWorkflowPage />)

    // 没有当前工作流时不订阅任务视图：不出现「必填」类参数错误
    expect(await screen.findByText(/还没有工作流/)).toBeInTheDocument()
    expect(screen.queryByText(/必填/)).toBeNull()

    await user.click(screen.getByRole('button', { name: '去新建工作流' }))
    await user.click(screen.getByRole('button', { name: '新建工作流' }))
    await user.click(screen.getByRole('menuitem', { name: '从空白新建工作流' }))
    expect(await screen.findByRole('toolbar', { name: '画布工具条' })).toBeInTheDocument()
    fireEvent.click(screen.getByRole('region', { name: '阶段画布' }))
    await user.type(screen.getByLabelText('工作流名称'), '第一条')
    await user.click(screen.getByRole('button', { name: '保存' }))
    await waitFor(() =>
      expectDispatched({
        type: 'workflow.create',
        input: expect.objectContaining({ name: '第一条' }),
      }),
    )
  })

  it('工作区空看板提示默认目录还有同流程未归档任务，可一键切过去', async () => {
    seedBase()
    kernel.setView('tasks.byProject', { projectId: 'p1' }, [])
    kernel.setView('tasks.unassigned', undefined, [
      { ...task, id: 'u1', title: '默认目录的活', projectId: null, threadId: null },
      {
        ...task,
        id: 'u2',
        title: '已归档的活',
        projectId: null,
        threadId: null,
        archivedAt: 'archived-at',
      },
      {
        ...task,
        id: 'u3',
        title: '别的流程',
        projectId: null,
        threadId: null,
        workflowId: 'w2',
      },
    ])
    const user = userEvent.setup()
    render(<AiWorkflowPage />)

    expect(await screen.findByText('默认目录还有 1 个未归档任务。')).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: '查看默认目录' }))
    expect(await screen.findByText('默认目录的活')).toBeInTheDocument()
    expect(screen.queryByText('已归档的活')).toBeNull()
    expect(screen.getByRole('button', { name: '默认目录' })).toHaveAttribute('aria-current', 'page')
  })

  it('视图失败后卸载不再更新状态', async () => {
    seedBase()
    kernel.failView('tasks.byProject', { projectId: 'p1' }, 'late')
    const { container, unmount } = render(<AiWorkflowPage />)
    await act(async () => {
      await Promise.resolve()
    })
    unmount()
    kernel.pushFacts(['task.created'])
    expect(container).toBeEmptyDOMElement()
  })

  it('异步未完成即卸载不报错', async () => {
    seedBase()
    const { container, unmount } = render(<AiWorkflowPage />)
    unmount()
    await act(async () => {
      await Promise.resolve()
    })
    expect(container).toBeEmptyDOMElement()
  })

  it('任务视图未就绪时看板为空，挂载/卸载不报错', async () => {
    kernel.setView('projects.all', undefined, [project])
    kernel.setView('workflows.all', undefined, [wf])
    kernel.setView('agents.all', undefined, [agent])
    const { unmount } = render(<AiWorkflowPage />)
    expect(await screen.findByRole('heading', { name: '研发' })).toBeInTheDocument()
    expect(screen.queryByText('任务A')).not.toBeInTheDocument()
    expect(kernel.store.peek('tasks.byProject', { projectId: 'p1' })).toBeUndefined()
    unmount()
  })

  it('工作台只有任务一栏：侧栏是项目 + 工作流，内容区是看板，没有聊天入口', async () => {
    seedBase()
    render(<AiWorkflowPage />)

    // 页头已移除：一级标题归 shell 顶部栏；app 侧栏用 h2 标识当前所在
    expect(screen.queryByRole('heading', { level: 1 })).not.toBeInTheDocument()
    expect(await screen.findByRole('heading', { name: '研发' })).toBeInTheDocument()
    expect(screen.getByRole('combobox', { name: '选择工作流' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: '工作区：工作台' })).toBeInTheDocument()
    // 聊天栏目已移除：没有栏目切换条、没有会话清单与消息输入
    expect(screen.queryByRole('navigation', { name: '工作台栏目' })).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: '聊天' })).not.toBeInTheDocument()
    expect(screen.queryByLabelText('消息输入')).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: '新对话' })).not.toBeInTheDocument()
    expect(screen.queryByRole('region', { name: '任务详情' })).not.toBeInTheDocument()

    // 设置视图同样没有工作台栏目，只有设置栏目
    await userEvent.setup().click(screen.getByRole('button', { name: '设置' }))
    expect(screen.queryByRole('navigation', { name: '工作台栏目' })).not.toBeInTheDocument()
    expect(screen.getByRole('navigation', { name: '设置栏目' })).toBeInTheDocument()
  })

  it('侧栏底部的视图切换在工作台与设置间往返', async () => {
    seedBase()
    const user = userEvent.setup()
    render(<AiWorkflowPage />)

    // 入口在侧栏底部（带文字的整行按钮）；出口在设置侧栏顶部，跟着栏目一起出现在第一屏
    expect(await screen.findByRole('button', { name: '设置' })).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: '返回工作台' })).not.toBeInTheDocument()

    await user.click(screen.getByRole('button', { name: '设置' }))
    expect(screen.getByRole('button', { name: '返回工作台' })).toBeInTheDocument()
    expect(screen.getByRole('navigation', { name: '设置栏目' })).toBeInTheDocument()
    // 出口在栏目之上：设置视图里第一屏就能看到，不像原来那样只留在左下角
    const back = screen.getByRole('button', { name: '返回工作台' })
    const nav = screen.getByRole('navigation', { name: '设置栏目' })
    expect(back.compareDocumentPosition(nav) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
    // 默认设置栏目 = 智能体
    expect(await screen.findByRole('heading', { name: '智能体' })).toBeInTheDocument()

    await user.click(screen.getByRole('button', { name: '返回工作台' }))
    expect(await screen.findByRole('heading', { name: '研发' })).toBeInTheDocument()
    expect(screen.queryByRole('heading', { name: 'Harness' })).not.toBeInTheDocument()
    expect(screen.queryByRole('navigation', { name: '设置栏目' })).not.toBeInTheDocument()
    expect(screen.getByRole('button', { name: '设置' })).toBeInTheDocument()
  })

  it('任务栏的工作流切换器换工作流后看板随之切换', async () => {
    seedBase()
    const secondWf: WorkflowWithStages = {
      ...wf,
      id: 'w2',
      name: '写作',
      stages: [{ ...stage('s9', '草稿', 0, 'none'), workflowId: 'w2' }],
    }
    kernel.setView('workflows.all', undefined, [wf, secondWf])
    // 项目视图装的是项目下全部任务（混着两个工作流）：看板按 workflowId 自己过滤
    kernel.setView('tasks.byProject', { projectId: 'p1' }, [
      task,
      { ...task, id: 't9', title: '写稿', workflowId: 'w2', currentStageId: 's9' },
    ])
    const user = userEvent.setup()
    render(<AiWorkflowPage />)
    expect(await screen.findByRole('heading', { name: '研发' })).toBeInTheDocument()
    // 研发看板里不出现写作工作流的任务
    expect(screen.queryByText('写稿')).not.toBeInTheDocument()

    await user.click(screen.getByRole('combobox', { name: '选择工作流' }))
    await user.click(await screen.findByRole('option', { name: '写作' }))
    expect(await screen.findByRole('heading', { name: '写作' })).toBeInTheDocument()
    expect(window.location.search).toBe('?workflow=w2')
    expect(screen.getByRole('group', { name: '阶段：草稿' })).toBeInTheDocument()
    expect(await screen.findByText('写稿')).toBeInTheDocument()
    expect(screen.queryByText('任务A')).not.toBeInTheDocument()
  })

  it('设置里调过的工作流顺序在任务栏生效：默认选中的流程跟着换', async () => {
    seedBase()
    const writingWf: WorkflowWithStages = { ...wf, id: 'w2', name: '写作' }
    kernel.setView('workflows.all', undefined, [wf, writingWf])
    const user = userEvent.setup()
    render(<AiWorkflowPage />)
    // 没调过顺序：首个工作流（研发）是默认看板
    expect(await screen.findByRole('heading', { name: '研发' })).toBeInTheDocument()

    await openSection(user, '工作流')
    // 拖动排序：研发拖到写作的位置，研发排到后面
    fireEvent.dragStart(await screen.findByRole('button', { name: '拖动排序：工作流 研发' }))
    fireEvent.drop(screen.getByRole('button', { name: '拖动排序：工作流 写作' }))
    await openView(user, '工作台')

    // 顺序是同一份偏好：回到任务栏，默认落在排完后的第一条
    expect(await screen.findByRole('heading', { name: '写作' })).toBeInTheDocument()
  })

  it('没有项目时落在默认目录：看板照常可用，新建入口仍在', async () => {
    kernel.setView('projects.all', undefined, [])
    kernel.setView('workflows.all', undefined, [wf])
    kernel.setView('agents.all', undefined, [agent])
    render(<AiWorkflowPage />)

    // 项目列表空态 + 默认目录行（当前选中）
    expect(await screen.findByText('还没有工作区，任务会落在默认目录')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: '默认目录' })).toHaveAttribute('aria-current', 'page')
    // 工作区列表只留名称，不展示默认目录路径
    expect(screen.queryByText(DEFAULT_PATH)).not.toBeInTheDocument()
    // 任务可以落默认目录：看板与新建入口都在
    expect(await screen.findByRole('heading', { name: '研发' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: '新建任务' })).toBeInTheDocument()
    // 没有项目不订阅项目任务视图：不出现「必填」类参数错误
    expect(screen.queryByText(/必填/)).toBeNull()
    expect(kernel.store.peek('tasks.byProject', { projectId: 'p1' })).toBeUndefined()
  })

  it('默认目录下新建任务：只读展示默认目录，命令 projectId 为 null', async () => {
    seedBase()
    const user = userEvent.setup()
    render(<AiWorkflowPage />)

    await user.click(await screen.findByRole('button', { name: '默认目录' }))
    await user.click(await screen.findByRole('button', { name: '新建任务' }))
    const dialog = await screen.findByRole('dialog')
    expect(within(dialog).getByText('默认目录')).toBeInTheDocument()
    expect(within(dialog).queryByText(DEFAULT_PATH)).not.toBeInTheDocument()

    await user.type(screen.getByLabelText('任务标题'), '落在默认目录')
    await user.click(screen.getByRole('button', { name: '新建' }))
    await waitFor(() =>
      expectDispatched({
        type: 'task.create',
        input: expect.objectContaining({ title: '落在默认目录', projectId: null }),
      }),
    )
  })

  it('有工作区时新建任务：只读展示所属工作区名称，命令带 projectId', async () => {
    seedBase()
    const user = userEvent.setup()
    render(<AiWorkflowPage />)

    await user.click(await screen.findByRole('button', { name: '新建任务' }))
    // 所属工作区是只读展示：弹窗里只给工作区名，不展示文件夹路径
    const dialog = await screen.findByRole('dialog')
    expect(within(dialog).getByText('工作台')).toBeInTheDocument()
    expect(within(dialog).getByLabelText('所属工作区').textContent).toBe('工作台')

    await user.type(screen.getByLabelText('任务标题'), '要素')
    await user.click(screen.getByRole('button', { name: '新建' }))
    await waitFor(() =>
      expectDispatched({
        type: 'task.create',
        input: expect.objectContaining({ title: '要素', workflowId: 'w1', projectId: 'p1' }),
      }),
    )
  })

  it('新建任务（默认目录）：projectId 落成 null，标题与描述一起提交', async () => {
    seedBase()
    const user = userEvent.setup()
    render(<AiWorkflowPage />)

    // 先切到默认目录：此时没有选中项目，新建任务必须把归属落成 null
    await user.click(await screen.findByRole('button', { name: '默认目录' }))
    await user.click(await screen.findByRole('button', { name: '新建任务' }))
    await user.type(screen.getByLabelText('任务标题'), '默认目录建的')
    await user.type(screen.getByLabelText('任务描述'), '只写标题也行')
    await user.click(screen.getByRole('button', { name: '新建' }))

    await waitFor(() =>
      expectDispatched({
        type: 'task.create',
        input: expect.objectContaining({
          title: '默认目录建的',
          description: '只写标题也行',
          workflowId: 'w1',
          stageId: 's0',
          projectId: null,
        }),
      }),
    )
  })

  it('新建任务失败且后端抛非 Error：页面错误条与弹窗都按字符串展示，输入不丢', async () => {
    seedBase()
    dispatchWith(<C extends Command>(command: C): Promise<CommandDispatchResult<C>> =>
      command.type === 'task.create'
        ? Promise.reject('看板写不进去')
        : Promise.resolve({ facts: [], value: null } as CommandDispatchResult<C>),
    )
    const user = userEvent.setup()
    render(<AiWorkflowPage />)

    await user.click(await screen.findByRole('button', { name: '新建任务' }))
    await user.type(screen.getByLabelText('任务标题'), '会失败的')
    await user.click(screen.getByRole('button', { name: '新建' }))

    // 页面顶部一条 + 弹窗一条：同一个字符串，界面不崩、输入留着可重试
    await waitFor(() => expect(screen.getAllByText('看板写不进去')).toHaveLength(2))
    expect(screen.getByLabelText('任务标题')).toHaveValue('会失败的')
  })

  it('项目弹窗：新建项目 dispatch project.create，成功后选中新项目', async () => {
    seedBase()
    const created: Project = {
      ...project,
      id: 'p2',
      name: '新项目',
      path: 'D:\\Codes\\new-folder',
    }
    dispatchWith(<C extends Command>(command: C): CommandDispatchResult<C> => {
      if (command.type === 'project.create') {
        return { facts: [], value: created } as unknown as CommandDispatchResult<C>
      }
      return { facts: [], value: null } as CommandDispatchResult<C>
    })
    const user = userEvent.setup()
    render(<AiWorkflowPage />)

    await user.click(await screen.findByRole('button', { name: '添加工作区' }))
    await user.type(screen.getByLabelText('工作区名称'), '新项目')
    await user.type(screen.getByLabelText('文件夹路径'), 'D:\\Codes\\new-folder')
    await user.click(screen.getByRole('button', { name: '保存' }))

    await waitFor(() =>
      expectDispatched({
        type: 'project.create',
        input: expect.objectContaining({ name: '新项目', path: 'D:\\Codes\\new-folder' }),
      }),
    )
    // 保存成功即关闭弹窗
    expect(screen.queryByLabelText('工作区名称')).not.toBeInTheDocument()

    // 视图刷新后：新项目排在已有项目之后，但返回值让它成为选中项
    kernel.setView('projects.all', undefined, [project, created])
    expect(window.location.search).toBe('?project=p2')
    expect(await screen.findByRole('button', { name: '工作区：新项目' })).toHaveAttribute(
      'aria-current',
      'page',
    )
    expect(screen.getByRole('button', { name: '工作区：工作台' })).not.toHaveAttribute(
      'aria-current',
    )
  })

  it('删除工作区：先弹确认，取消不发命令', async () => {
    seedBase()
    const user = userEvent.setup()
    render(<AiWorkflowPage />)

    await user.click(await screen.findByRole('button', { name: '删除工作区 工作台' }))
    const confirm = screen.getByRole('dialog', { name: '删除工作区' })
    expect(confirm).toHaveTextContent('工作区「工作台」删除后任务与会话归到默认目录，不可撤销。')

    await user.click(within(confirm).getByRole('button', { name: '取消' }))
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
    expect(kernel.dispatched).toHaveLength(0)
  })

  it('默认目录：入口常驻，选中后看板展示没有项目的任务，新建入口仍在', async () => {
    seedBase()
    // 老数据 / 老规则建的任务没有工作区：它不能因为没有项目而从界面上消失
    kernel.setView('tasks.unassigned', undefined, [
      { ...task, id: 't0', title: '老任务', projectId: null, threadId: null },
    ])
    const user = userEvent.setup()
    render(<AiWorkflowPage />)

    const entry = await screen.findByRole('button', { name: '默认目录' })
    await user.click(entry)
    expect(window.location.search).toBe('?project=default')
    expect(await screen.findByText('老任务')).toBeInTheDocument()
    // 看板只展示默认目录那批：项目里的任务不混进来
    expect(screen.queryByText('任务A')).not.toBeInTheDocument()
    expect(entry).toHaveAttribute('aria-current', 'page')
    // 默认目录也能建任务：入口不消失
    expect(screen.getByRole('button', { name: '新建任务' })).toBeInTheDocument()

    // 切回工作区：看板换回项目任务
    await user.click(screen.getByRole('button', { name: '工作区：工作台' }))
    expect(window.location.search).toBe('?project=p1')
    expect(await screen.findByText('任务A')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: '新建任务' })).toBeInTheDocument()
  })

  it('一个项目都没有：默认落在默认目录', async () => {
    kernel.setView('projects.all', undefined, [])
    kernel.setView('workflows.all', undefined, [wf])
    kernel.setView('agents.all', undefined, [agent])
    kernel.setView('tasks.unassigned', undefined, [
      { ...task, id: 't0', title: '老任务', projectId: null, threadId: null },
    ])
    render(<AiWorkflowPage />)

    expect(await screen.findByText('老任务')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: '默认目录' })).toHaveAttribute('aria-current', 'page')
    expect(screen.getByRole('button', { name: '新建任务' })).toBeInTheDocument()
  })

  it('顶部通知条只列标题：点条目进任务详情，在任务内部作答', async () => {
    seedBase()
    kernel.setView('cards.open', undefined, [{ ...card, taskId: 't1' }])
    const user = userEvent.setup()
    render(<AiWorkflowPage />)

    const bar = await screen.findByRole('region', { name: '待审批' })
    // 通知条只给标题与待选数：正文与选项都留在任务内部
    expect(within(bar).getByText('继续吗')).toBeInTheDocument()
    expect(within(bar).getByText('2 项待选')).toBeInTheDocument()
    expect(within(bar).queryByText('选一个')).toBeNull()
    // 条子里没有选项（选项在任务内部，且是「先选一项，再提交」的 radio）
    expect(within(bar).queryByRole('radio', { name: '继续' })).toBeNull()
    expect(within(bar).queryByRole('button', { name: '提交所选' })).toBeNull()

    await user.click(within(bar).getByRole('button', { name: /继续吗/ }))
    expect(await screen.findByRole('region', { name: '任务详情' })).toBeInTheDocument()
    expect(await screen.findByText('选一个')).toBeInTheDocument()

    // 选中 ≠ 提交：先点一行，再按「提交所选」
    await user.click(screen.getByRole('radio', { name: '继续' }))
    expect(kernel.dispatched).toHaveLength(0)
    await user.click(screen.getByRole('button', { name: '提交所选' }))
    await waitFor(() =>
      expectDispatched({ type: 'card.answer', cardId: 'card-1', optionIndex: 0, via: 'ui' }),
    )
  })

  /** 通知落点须定位并高亮目标卡，否则要进任务手动翻找。 */
  describe('落点与高亮定位', () => {
    /** 卡上出现 `data-focused="true"`：`ApprovalCards` 按 `focusCardId` 找到锚点后打的标记 */
    async function expectFocused(cardId: string): Promise<void> {
      await waitFor(() => {
        const node = document.querySelector(`[data-card-id="${cardId}"]`)
        expect(node).not.toBeNull()
        expect(node).toHaveAttribute('data-focused', 'true')
      })
    }

    it('点顶部通知条条目：进任务详情，并高亮那一张卡', async () => {
      seedBase()
      kernel.setView('cards.open', undefined, [{ ...card, taskId: 't1' }])
      const user = userEvent.setup()
      render(<AiWorkflowPage />)

      const bar = await screen.findByRole('region', { name: '待审批' })
      await user.click(within(bar).getByRole('button', { name: /继续吗/ }))

      expect(await screen.findByRole('region', { name: '任务详情' })).toBeInTheDocument()
      await expectFocused('card-1')
      expect(window.location.pathname).toBe('/tasks/t1')
    })

    it('系统通知落点（taskId + cardId）：进对应任务详情并定位卡片，落点消费后不重放', async () => {
      seedBase()
      kernel.setView('cards.open', undefined, [{ ...card, taskId: 't1' }])
      const user = userEvent.setup()
      render(<AiWorkflowPage />)
      // 先落到看板：落点必须自己把人送到任务详情，而不是等用户点
      expect(await screen.findByRole('heading', { name: '研发' })).toBeInTheDocument()

      act(() => pushOpenTarget({ appId: 'ai-workflow', taskId: 't1', cardId: 'card-1' }))

      expect(await screen.findByRole('region', { name: '任务详情' })).toBeInTheDocument()
      await expectFocused('card-1')

      // 落点是一次性的：返回看板后再来一批事实（必然重渲染），不该被拉回详情
      await user.click(screen.getByRole('button', { name: '返回' }))
      expect(screen.queryByRole('region', { name: '任务详情' })).not.toBeInTheDocument()
      act(() => kernel.pushFacts(['task.updated']))
      expect(screen.queryByRole('region', { name: '任务详情' })).not.toBeInTheDocument()
    })

    it('系统通知落点：左侧项目跟着任务所属项目切（task.byId 单次查询）', async () => {
      seedBase()
      // 任务属于 p2，而页面当前在 p1：只打开详情不切项目的话，看板还停在 p1
      kernel.setView('projects.all', undefined, [project, otherProject])
      kernel.setView('tasks.byProject', { projectId: 'p2' }, [{ ...task, projectId: 'p2' }])
      kernel.setView('task.byId', { taskId: 't1' }, { ...task, projectId: 'p2' })
      render(<AiWorkflowPage />)
      expect(await screen.findByRole('button', { name: '工作区：工作台' })).toHaveAttribute(
        'aria-current',
        'page',
      )

      act(() => pushOpenTarget({ appId: 'ai-workflow', taskId: 't1' }))

      expect(await screen.findByRole('region', { name: '任务详情' })).toBeInTheDocument()
      await waitFor(() =>
        expect(screen.getByRole('button', { name: '工作区：另一个项目' })).toHaveAttribute(
          'aria-current',
          'page',
        ),
      )
      expect(window.location.pathname).toBe('/tasks/t1')
      expect(window.location.search).toBe('?project=p2')
    })

    it('系统通知落点：任务已被删（归属查询为空）时项目回落默认目录，详情照常打开', async () => {
      seedBase()
      // 任务行已经不在（别处删了）：落点打开详情会显示「任务不存在」，左侧不该停在旧项目
      kernel.setView('task.byId', { taskId: 't1' }, null)
      render(<AiWorkflowPage />)

      act(() => pushOpenTarget({ appId: 'ai-workflow', taskId: 't1' }))

      expect(await screen.findByRole('region', { name: '任务详情' })).toBeInTheDocument()
      await waitFor(() =>
        expect(screen.getByRole('button', { name: '默认目录' })).toHaveAttribute(
          'aria-current',
          'page',
        ),
      )
      expect(window.location.search).toBe('?project=default')
    })

    it('连点两条任务通知：迟到的归属查询不覆盖后一条落点的项目', async () => {
      seedBase()
      kernel.setView('projects.all', undefined, [project, otherProject])
      kernel.setView('task.byId', { taskId: 't1' }, { ...task, projectId: 'p2' })
      kernel.setView('task.byId', { taskId: 't2' }, { ...task, id: 't2', projectId: 'p1' })

      // 让第一条落点的归属查询卡住：模拟「查询还在路上，人已经点了下一条通知」
      const realQuery = kernel.store.query.bind(kernel.store)
      let releaseFirst: (value: Task | null) => void = () => {}
      const spy = vi.spyOn(kernel.store, 'query').mockImplementation(((
        view: string,
        params?: unknown,
      ) => {
        if (view === 'task.byId' && (params as { taskId?: string } | undefined)?.taskId === 't1') {
          return new Promise((resolve) => {
            releaseFirst = resolve as (value: Task | null) => void
          })
        }
        return realQuery(view as never, params as never)
      }) as typeof kernel.store.query)

      try {
        render(<AiWorkflowPage />)
        act(() => pushOpenTarget({ appId: 'ai-workflow', taskId: 't1' }))
        act(() => pushOpenTarget({ appId: 'ai-workflow', taskId: 't2' }))

        // 后一条先落地：项目切到它所属的 p1
        await waitFor(() =>
          expect(screen.getByRole('button', { name: '工作区：工作台' })).toHaveAttribute(
            'aria-current',
            'page',
          ),
        )

        // 迟到的第一条带着 p2 回来：seq 已经变了，这次结果必须被丢掉
        await act(async () => {
          releaseFirst({ ...task, projectId: 'p2' })
        })
        expect(screen.getByRole('button', { name: '工作区：工作台' })).toHaveAttribute(
          'aria-current',
          'page',
        )
        expect(screen.getByRole('button', { name: '工作区：另一个项目' })).not.toHaveAttribute(
          'aria-current',
          'page',
        )
      } finally {
        spy.mockRestore()
      }
    })

    it('落点只有 appId（没有任务）：只切回工作台视图', async () => {
      seedBase()
      const user = userEvent.setup()
      render(<AiWorkflowPage />)
      await openView(user, '设置')
      expect(await screen.findByRole('button', { name: '返回工作台' })).toBeInTheDocument()

      act(() => pushOpenTarget({ appId: 'ai-workflow' }))

      // 没有可定位的东西：能做的只有把人从设置带回工作台，页面不动
      await waitFor(() =>
        expect(screen.queryByRole('button', { name: '设置' })).toBeInTheDocument(),
      )
      expect(window.location.pathname).toBe('/')
      expect(screen.queryByRole('region', { name: '任务详情' })).not.toBeInTheDocument()
      expect(screen.queryByRole('button', { name: '返回工作台' })).not.toBeInTheDocument()
    })

    it('落点只有 appId（没有任务）：已在任务详情时保持当前页', async () => {
      seedBase()
      const user = userEvent.setup()
      render(<AiWorkflowPage />)
      await user.click(await screen.findByLabelText('任务：任务A'))
      await screen.findByRole('region', { name: '任务详情' })

      act(() => pushOpenTarget({ appId: 'ai-workflow' }))

      expect(screen.getByRole('region', { name: '任务详情' })).toBeInTheDocument()
      expect(window.location.pathname).toBe('/tasks/t1')
    })

    it('系统通知落点：任务归属查询失败也不崩，项目留在原处、不多弹错误条', async () => {
      seedBase()
      // 单次查询与详情页共用 `task.byId`：这条路径失败时详情页照实播报读错误（既有行为），
      // 但落点自己不能把「问项目归属失败」再挂一份到页面错误条上盖住内容
      kernel.failView('task.byId', { taskId: 't1' }, '归属查询失败')
      render(<AiWorkflowPage />)

      act(() => pushOpenTarget({ appId: 'ai-workflow', taskId: 't1', cardId: 'card-1' }))

      expect(await screen.findByRole('region', { name: '任务详情' })).toBeInTheDocument()
      // 只有详情页那一份：落点的 catch 吞掉查询失败，不往页面顶部加第二条
      expect(await screen.findAllByText('归属查询失败')).toHaveLength(1)
      await waitFor(() =>
        expect(screen.getByRole('button', { name: '工作区：工作台' })).toHaveAttribute(
          'aria-current',
          'page',
        ),
      )
    })
  })

  it('看板卡片无线程入口；任务详情打开线程；线程内点任务进详情；Esc 逐级返回', async () => {
    seedBase()
    const threadedTask: Task = { ...task, threadId: 'th1' }
    kernel.setView('tasks.byProject', { projectId: 'p1' }, [threadedTask])
    kernel.setView('task.byId', { taskId: 't1' }, threadedTask)
    kernel.setView(
      'thread.byId',
      { threadId: 'th1' },
      {
        thread,
        tasks: [threadedTask],
        sessions: {},
      },
    )
    const user = userEvent.setup()
    render(<AiWorkflowPage />)
    await screen.findByRole('heading', { name: '研发' })

    expect(screen.queryByRole('button', { name: /打开线程/ })).not.toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: '任务：任务A' }))
    expect(await screen.findByRole('region', { name: '任务详情' })).toBeInTheDocument()
    await user.click(await screen.findByRole('button', { name: '打开线程' }))
    expect(await screen.findByRole('region', { name: '线程详情' })).toBeInTheDocument()
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
    expect(await screen.findByRole('heading', { name: '线程 · 任务A 的线程' })).toBeInTheDocument()
    expect(screen.getByText('手工创建')).toBeInTheDocument()
    expect(window.location.pathname).toBe('/threads/th1')

    // 线程的任务列表进任务详情页
    await user.click(screen.getByRole('button', { name: '打开任务：任务A' }))
    expect(await screen.findByRole('region', { name: '任务详情' })).toBeInTheDocument()
    expect(window.location.pathname).toBe('/tasks/t1')

    // 返回回到线程详情
    await user.click(screen.getByRole('button', { name: '返回' }))
    expect(await screen.findByRole('region', { name: '线程详情' })).toBeInTheDocument()
    expect(window.location.pathname).toBe('/threads/th1')

    // Esc 逐级回退：线程 → 入口任务 → 看板
    await user.keyboard('{Escape}')
    await waitFor(() =>
      expect(screen.queryByRole('region', { name: '线程详情' })).not.toBeInTheDocument(),
    )
    expect(screen.getByRole('region', { name: '任务详情' })).toBeInTheDocument()
    expect(window.location.pathname).toBe('/tasks/t1')
    await user.keyboard('{Escape}')
    await waitFor(() =>
      expect(screen.queryByRole('region', { name: '任务详情' })).not.toBeInTheDocument(),
    )
    expect(screen.getByRole('heading', { name: '研发' })).toBeInTheDocument()
    expect(window.location.pathname).toBe('/')
  })

  it('新建任务：标题 + 描述 + 所选起始阶段一起 dispatch task.create（带项目）', async () => {
    seedBase()
    const user = userEvent.setup()
    render(<AiWorkflowPage />)

    await user.click(await screen.findByRole('button', { name: '新建任务' }))
    await user.type(screen.getByLabelText('任务标题'), '弹窗新任务')
    // 起始阶段默认首阶段，这里显式选中间那一列：弹窗是「从指定阶段起卡」的唯一入口
    await user.click(screen.getByRole('combobox', { name: '起始阶段' }))
    await user.click(await screen.findByRole('option', { name: '审核' }))
    await user.type(screen.getByLabelText('任务描述'), '把按钮改成绿色')
    await user.click(screen.getByRole('button', { name: '新建' }))

    await waitFor(() =>
      expectDispatched({
        type: 'task.create',
        input: {
          title: '弹窗新任务',
          description: '把按钮改成绿色',
          workflowId: 'w1',
          stageId: 's1',
          projectId: 'p1',
        },
      }),
    )
  })

  it('新建任务失败：弹窗与页面顶部各展示一份原因，输入保留', async () => {
    seedBase()
    dispatchWith(<C extends Command>(command: C): Promise<CommandDispatchResult<C>> =>
      command.type === 'task.create'
        ? Promise.reject(new Error('任务标题重复'))
        : Promise.resolve({ facts: [], value: null } as CommandDispatchResult<C>),
    )
    const user = userEvent.setup()
    render(<AiWorkflowPage />)

    await user.click(await screen.findByRole('button', { name: '新建任务' }))
    const input = screen.getByLabelText('任务标题')
    await user.type(input, '重复任务')
    await user.click(screen.getByRole('button', { name: '新建' }))

    expect(await screen.findAllByText('任务标题重复')).toHaveLength(2)
    expect(input).toHaveValue('重复任务')
  })

  it('建成后看板切到任务所属的工作流：不切就看不到刚建的卡', async () => {
    seedBase()
    kernel.setView('workflows.all', undefined, [wf, secondWorkflow])
    const user = userEvent.setup()
    render(<AiWorkflowPage />)

    // 默认停在第一条工作流
    expect(await screen.findByRole('heading', { name: '研发' })).toBeInTheDocument()

    await user.click(screen.getByRole('button', { name: '新建任务' }))
    // 弹窗默认也是当前看板那条工作流
    expect(screen.getByRole('combobox', { name: '所属工作流' })).toHaveTextContent('研发')
    await user.type(screen.getByLabelText('任务标题'), '投给缺陷流程')
    await user.click(screen.getByRole('combobox', { name: '所属工作流' }))
    await user.click(await screen.findByRole('option', { name: '缺陷流程' }))
    await user.click(screen.getByRole('button', { name: '新建' }))

    // 看板跟着切过去，而不是停在「研发」让人以为没建成
    expect(await screen.findByRole('heading', { name: '缺陷流程' })).toBeInTheDocument()
    expect(window.location.search).toBe('?workflow=w2')
    await waitFor(() =>
      expectDispatched({
        type: 'task.create',
        input: expect.objectContaining({ workflowId: 'w2', stageId: 'o0' }),
      }),
    )
  })

  it('删除线程后回到看板：线程页不残留「线程不存在」', async () => {
    seedBase()
    const threadedTask: Task = { ...task, threadId: 'th1' }
    kernel.setView('tasks.byProject', { projectId: 'p1' }, [threadedTask])
    kernel.setView('task.byId', { taskId: 't1' }, threadedTask)
    kernel.setView(
      'thread.byId',
      { threadId: 'th1' },
      { thread, tasks: [threadedTask], sessions: {} },
    )
    const user = userEvent.setup()
    render(<AiWorkflowPage />)

    await user.click(await screen.findByRole('button', { name: '任务：任务A' }))
    await screen.findByRole('region', { name: '任务详情' })
    await user.click(await screen.findByRole('button', { name: '打开线程' }))
    await screen.findByRole('region', { name: '线程详情' })

    await user.click(screen.getByRole('button', { name: '删除线程' }))
    await user.click(
      within(await screen.findByRole('dialog')).getByRole('button', { name: '删除' }),
    )

    await waitFor(() =>
      expect(screen.queryByRole('region', { name: '线程详情' })).not.toBeInTheDocument(),
    )
    expect(await screen.findByRole('heading', { name: '研发' })).toBeInTheDocument()
  })

  it('删除任务后回到看板：任务详情不残留「任务不存在」', async () => {
    seedBase()
    const user = userEvent.setup()
    render(<AiWorkflowPage />)

    await user.click(await screen.findByLabelText('任务：任务A'))
    await screen.findByRole('region', { name: '任务详情' })

    await user.click(screen.getByRole('button', { name: '删除任务' }))
    await user.click(
      within(await screen.findByRole('dialog')).getByRole('button', { name: '删除' }),
    )

    await waitFor(() =>
      expect(screen.queryByRole('region', { name: '任务详情' })).not.toBeInTheDocument(),
    )
    expect(await screen.findByRole('heading', { name: '研发' })).toBeInTheDocument()
    expectDispatched({ type: 'task.remove', id: 't1' })
  })

  it('详情页在切换视图后回到看板，不残留上一页', async () => {
    seedBase()
    const user = userEvent.setup()
    render(<AiWorkflowPage />)

    await user.click(await screen.findByLabelText('任务：任务A'))
    expect(await screen.findByRole('region', { name: '任务详情' })).toBeInTheDocument()

    // 设置视图清空详情栈：回来时是看板，不是刚才那一页
    await openSection(user, 'Harness')
    await user.click(screen.getByRole('button', { name: '返回工作台' }))
    expect(await screen.findByRole('heading', { name: '研发' })).toBeInTheDocument()
    expect(screen.queryByRole('region', { name: '任务详情' })).not.toBeInTheDocument()
  })

  it('项目弹窗：编辑并保存 dispatch project.update，成功后关闭弹窗且侧栏跟随刷新', async () => {
    seedBase()
    dispatchWith(<C extends Command>(command: C): CommandDispatchResult<C> => {
      if (command.type === 'project.update') {
        kernel.setView('projects.all', undefined, [{ ...project, name: command.patch.name ?? '' }])
      }
      return { facts: [], value: null } as CommandDispatchResult<C>
    })
    const user = userEvent.setup()
    render(<AiWorkflowPage />)

    await user.click(await screen.findByRole('button', { name: '编辑工作区 工作台' }))
    await user.clear(screen.getByLabelText('工作区名称'))
    await user.type(screen.getByLabelText('工作区名称'), '工作台v2')
    await user.click(screen.getByRole('button', { name: '保存' }))

    await waitFor(() =>
      expectDispatched({
        type: 'project.update',
        id: 'p1',
        patch: expect.objectContaining({ name: '工作台v2' }),
      }),
    )
    // 成功即关弹窗（不再走 project.create 分支，也不会顺手切换选中项）
    await waitFor(() => expect(screen.queryByLabelText('工作区名称')).not.toBeInTheDocument())
    expect(await screen.findByRole('button', { name: '工作区：工作台v2' })).toHaveAttribute(
      'aria-current',
      'page',
    )
  })

  it('项目弹窗：新建返回空值时照常关闭弹窗，选中项不动', async () => {
    seedBase()
    // 默认 dispatch 返回 { value: null }：没有可用的新项目实体
    const user = userEvent.setup()
    render(<AiWorkflowPage />)

    await user.click(await screen.findByRole('button', { name: '添加工作区' }))
    await user.type(screen.getByLabelText('工作区名称'), '无返回值')
    await user.type(screen.getByLabelText('文件夹路径'), 'D:\\Codes\\nowhere')
    await user.click(screen.getByRole('button', { name: '保存' }))

    await waitFor(() => expectDispatched({ type: 'project.create' }))
    await waitFor(() => expect(screen.queryByLabelText('工作区名称')).not.toBeInTheDocument())
    // 没有新 id 可选中：保持原有项目，不因为空值把选中项清掉
    expect(screen.getByRole('button', { name: '工作区：工作台' })).toHaveAttribute(
      'aria-current',
      'page',
    )
  })

  it('项目弹窗：保存失败时文案同时挂到页面顶部错误条，弹窗保持可编辑', async () => {
    seedBase()
    dispatchWith(() => Promise.reject(new Error('项目改名失败')))
    const user = userEvent.setup()
    render(<AiWorkflowPage />)

    await user.click(await screen.findByRole('button', { name: '编辑工作区 工作台' }))
    await user.clear(screen.getByLabelText('工作区名称'))
    await user.type(screen.getByLabelText('工作区名称'), '改不动')
    await user.click(screen.getByRole('button', { name: '保存' }))

    await waitFor(async () => expect((await screen.findAllByText('项目改名失败')).length).toBe(2))
    expect(screen.getByRole('dialog')).toBeInTheDocument()
    expect(screen.getByLabelText('工作区名称')).toHaveValue('改不动')
  })

  it('项目弹窗：保存失败为非 Error 时按字符串展示（顶部与弹窗各一份）', async () => {
    seedBase()
    dispatchWith(() => Promise.reject('纯文本保存失败'))
    const user = userEvent.setup()
    render(<AiWorkflowPage />)

    await user.click(await screen.findByRole('button', { name: '编辑工作区 工作台' }))
    await user.click(screen.getByRole('button', { name: '保存' }))

    await waitFor(async () => expect((await screen.findAllByText('纯文本保存失败')).length).toBe(2))
    expect(screen.getByRole('dialog')).toBeInTheDocument()
  })

  it('删除工作区：二次确认后才 dispatch，项目从侧栏消失并回落默认目录', async () => {
    seedBase()
    dispatchWith(<C extends Command>(command: C): CommandDispatchResult<C> => {
      if (command.type === 'project.remove') {
        kernel.setView('projects.all', undefined, [])
      }
      return { facts: [], value: null } as CommandDispatchResult<C>
    })
    const user = userEvent.setup()
    render(<AiWorkflowPage />)

    await user.click(await screen.findByRole('button', { name: '删除工作区 工作台' }))
    const confirm = screen.getByRole('dialog', { name: '删除工作区' })
    expect(kernel.dispatched).toHaveLength(0)
    await user.click(within(confirm).getByRole('button', { name: '删除' }))

    await waitFor(() => expectDispatched({ type: 'project.remove', id: 'p1' }))
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument())
    // 项目没了：回落默认目录（任务照常可用，不是空看板）
    expect(await screen.findByText('还没有工作区，任务会落在默认目录')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: '默认目录' })).toHaveAttribute('aria-current', 'page')
    expect(screen.getByRole('button', { name: '新建任务' })).toBeInTheDocument()
  })

  it('删除工作区失败为非 Error：确认弹窗关闭，按字符串挂到页面错误条，项目保留', async () => {
    seedBase()
    dispatchWith(() => Promise.reject('纯文本删除失败'))
    const user = userEvent.setup()
    render(<AiWorkflowPage />)

    await user.click(await screen.findByRole('button', { name: '删除工作区 工作台' }))
    await user.click(
      within(screen.getByRole('dialog', { name: '删除工作区' })).getByRole('button', {
        name: '删除',
      }),
    )

    expect(await screen.findByText('纯文本删除失败')).toBeInTheDocument()
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
    expect(screen.getByRole('button', { name: '工作区：工作台' })).toBeInTheDocument()
  })

  it('项目弹窗：取消关闭弹窗且不发任何项目命令', async () => {
    seedBase()
    const user = userEvent.setup()
    render(<AiWorkflowPage />)

    await user.click(await screen.findByRole('button', { name: '添加工作区' }))
    expect(screen.getByRole('dialog')).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: '取消' }))

    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument())
    expect(screen.queryByLabelText('工作区名称')).not.toBeInTheDocument()
    expect(kernel.dispatched.filter((command) => command.type.startsWith('project.'))).toHaveLength(
      0,
    )
  })

  it('设置 → 服务：进入服务栏', async () => {
    seedBase()
    const user = userEvent.setup()
    render(<AiWorkflowPage />)
    await screen.findByRole('heading', { name: '研发' })

    await openSection(user, '服务')
    expect(await screen.findByRole('heading', { name: '服务' })).toBeInTheDocument()
    // 没有注入服务信息时给「还没取到」的只读说明，而不是空白
    expect(screen.getByText('暂无服务信息。')).toBeInTheDocument()
  })

  it('工作流视图的 id 缺失（脏投影）：新建任务弹窗的默认工作流按空串兜底', async () => {
    seedBase()
    kernel.setView('workflows.all', undefined, [
      { ...wf, id: undefined as unknown as string, stages: wf.stages },
    ])
    const user = userEvent.setup()
    render(<AiWorkflowPage />)

    await user.click(await screen.findByRole('button', { name: '新建任务' }))
    expect(await screen.findByRole('combobox', { name: '所属工作流' })).toBeInTheDocument()
  })
})

describe('cardLanding', () => {
  it('落点判定：挂任务的卡进任务详情，不挂任务的没有落点', () => {
    expect(cardLanding({ ...card, taskId: 't1' })).toEqual({ kind: 'task', taskId: 't1' })
    // 没有任务（历史会话卡）：通知条那一行整行禁用，走不到落点
    expect(cardLanding({ ...card, taskId: null })).toEqual({ kind: 'none' })
  })
})

describe('trailForCard', () => {
  it('挂任务的卡：路由栈是任务详情；没有落点：null（原地不动，不是回看板）', () => {
    expect(trailForCard({ ...card, taskId: 't1' })).toEqual([{ kind: 'task', taskId: 't1' }])
    // null 而不是 []：空栈会把正在任务详情里的人踢回看板
    expect(trailForCard({ ...card, taskId: null })).toBeNull()
  })
})

describe('AiWorkflowPage：通知条里的无任务卡（聊天卡）', () => {
  it('只读展示；没有按钮语义，点击也不会误跳任务详情', async () => {
    seedBase()
    kernel.setView('cards.open', undefined, [{ ...card, taskId: null }])
    render(<AiWorkflowPage />)

    const title = await screen.findByText(/继续吗/)
    expect(title.closest('button')).toBeNull()
    expect(screen.queryByRole('button', { name: /继续吗/ })).toBeNull()
    fireEvent.click(title)
    expect(screen.queryByText('任务不存在')).toBeNull()
  })
})

describe('AiWorkflowPage：看板头部的待你处理铃铛', () => {
  it('有 open 卡时显示数量，点它进第一张卡的任务详情', async () => {
    seedBase()
    kernel.setView('cards.open', undefined, [{ ...card, taskId: 't1' }])
    const user = userEvent.setup()
    render(<AiWorkflowPage />)

    const bell = await screen.findByRole('button', { name: '待你处理 1 项' })
    await user.click(bell)
    expect(await screen.findByRole('region', { name: '任务详情' })).toBeInTheDocument()
  })
})

describe('AiWorkflowPage：侧栏可收起与记忆', () => {
  it('收起成窄轨后搜索命令与设置入口仍可达，展开写回偏好，重挂载保持收起', async () => {
    seedBase()
    const user = userEvent.setup()
    const first = render(<AiWorkflowPage />)
    expect(await screen.findByRole('heading', { name: '研发' })).toBeInTheDocument()

    const aside = document.getElementById('app-sidebar')
    expect(aside).toHaveClass('w-64')
    const collapse = screen.getByRole('button', { name: '收起侧栏' })
    expect(collapse).toHaveAttribute('aria-expanded', 'true')
    expect(collapse).toHaveAttribute('aria-controls', 'app-sidebar')
    await user.click(collapse)

    expect(screen.queryByRole('button', { name: '收起侧栏' })).not.toBeInTheDocument()
    expect(aside).toHaveClass('w-14')
    expect(window.localStorage.getItem(SIDEBAR_COLLAPSED_KEY)).toBe('1')
    const expand = screen.getByRole('button', { name: '展开侧栏' })
    expect(expand).toHaveAttribute('aria-expanded', 'false')
    expect(expand).toHaveAttribute('aria-controls', 'app-sidebar')
    // 窄轨不渲染工作区列表，但搜索命令与设置入口仍可达
    expect(screen.queryByRole('button', { name: '工作区：工作台' })).not.toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: '搜索命令' }))
    expect(await screen.findByRole('dialog', { name: '命令面板' })).toBeInTheDocument()
    await user.keyboard('{Escape}')
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument())

    await user.click(screen.getByRole('button', { name: '设置' }))
    expect(await screen.findByRole('heading', { name: '智能体' })).toBeInTheDocument()
    expect(aside).toHaveClass('w-14')
    expect(screen.queryByRole('navigation', { name: '设置栏目' })).not.toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: '返回工作台' }))
    expect(await screen.findByRole('heading', { name: '研发' })).toBeInTheDocument()

    first.unmount()
    render(<AiWorkflowPage />)
    expect(await screen.findByRole('heading', { name: '研发' })).toBeInTheDocument()
    expect(document.getElementById('app-sidebar')).toHaveClass('w-14')
    await user.click(screen.getByRole('button', { name: '展开侧栏' }))
    expect(document.getElementById('app-sidebar')).toHaveClass('w-64')
    expect(window.localStorage.getItem(SIDEBAR_COLLAPSED_KEY)).toBe('0')
    expect(screen.getByRole('button', { name: '收起侧栏' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: '工作区：工作台' })).toBeInTheDocument()
  })
})

describe('AiWorkflowPage：命令面板与全局快捷键', () => {
  it('详情页按 Ctrl+K 开命令面板；Esc 只关面板，再按 Esc 才返回看板', async () => {
    seedBase()
    const user = userEvent.setup()
    render(<AiWorkflowPage />)
    await user.click(await screen.findByLabelText('任务：任务A'))
    expect(await screen.findByRole('region', { name: '任务详情' })).toBeInTheDocument()

    await user.keyboard('{Control>}k{/Control}')
    const dialog = await screen.findByRole('dialog', { name: '命令面板' })
    expect(within(dialog).getByRole('combobox', { name: '搜索命令' })).toHaveFocus()

    await user.keyboard('{Escape}')
    await waitFor(() =>
      expect(screen.queryByRole('dialog', { name: '命令面板' })).not.toBeInTheDocument(),
    )
    // 关面板不顺带出栈：详情栈还在
    expect(screen.getByRole('region', { name: '任务详情' })).toBeInTheDocument()
    expect(window.location.pathname).toBe('/tasks/t1')
    // 浮层已消费的 Esc（preventDefault）不再触发出栈
    const consumed = new KeyboardEvent('keydown', {
      key: 'Escape',
      bubbles: true,
      cancelable: true,
    })
    consumed.preventDefault()
    act(() => {
      window.dispatchEvent(consumed)
    })
    expect(screen.getByRole('region', { name: '任务详情' })).toBeInTheDocument()

    await user.keyboard('{Escape}')
    expect(await screen.findByRole('heading', { name: '研发' })).toBeInTheDocument()
    expect(screen.queryByRole('region', { name: '任务详情' })).not.toBeInTheDocument()
    expect(window.location.pathname).toBe('/')
  })

  it('C 打开新建任务弹窗；输入框、已开弹窗与无工作流时忽略', async () => {
    seedBase()
    const user = userEvent.setup()
    const view = render(
      <>
        <AiWorkflowPage />
        <input aria-label="外部输入" />
      </>,
    )
    expect(await screen.findByRole('heading', { name: '研发' })).toBeInTheDocument()

    await user.keyboard('c')
    const taskDialog = await screen.findByRole('dialog', { name: '新建任务' })
    expect(within(taskDialog).getByLabelText('任务标题')).toBeInTheDocument()
    // 弹窗开着时不叠加命令面板或第二个弹窗
    await user.keyboard('{Control>}k{/Control}')
    expect(screen.queryByRole('dialog', { name: '命令面板' })).not.toBeInTheDocument()
    expect(screen.getAllByRole('dialog')).toHaveLength(1)
    await user.keyboard('{Escape}')
    await waitFor(() =>
      expect(screen.queryByRole('dialog', { name: '新建任务' })).not.toBeInTheDocument(),
    )

    // 输入控件里的 C 留给输入本身
    const input = screen.getByLabelText('外部输入')
    await user.click(input)
    await user.type(input, 'c')
    expect(input).toHaveValue('c')
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
    view.unmount()

    // 没有工作流时 C 不弹新建
    kernel.setView('workflows.all', undefined, [])
    render(<AiWorkflowPage />)
    expect(
      await screen.findByText(
        '工作流定义任务要经过哪些阶段。先新建一个工作流，才能新建任务并开始执行。',
      ),
    ).toBeInTheDocument()
    await user.keyboard('c')
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
  })

  it('无工作流时命令面板不列新建任务，仍有导航入口', async () => {
    seedBase()
    kernel.setView('workflows.all', undefined, [])
    const user = userEvent.setup()
    render(<AiWorkflowPage />)
    expect(
      await screen.findByText(
        '工作流定义任务要经过哪些阶段。先新建一个工作流，才能新建任务并开始执行。',
      ),
    ).toBeInTheDocument()

    await user.click(screen.getByRole('button', { name: '搜索命令' }))
    const dialog = await screen.findByRole('dialog', { name: '命令面板' })
    expect(within(dialog).queryByRole('option', { name: /新建任务/ })).not.toBeInTheDocument()
    expect(within(dialog).getByRole('option', { name: /设置：定时任务/ })).toBeInTheDocument()
    expect(within(dialog).queryByRole('option', { name: /设置：规则/ })).not.toBeInTheDocument()
    await user.keyboard('{Escape}')
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument())
  })

  it('命令面板按当前数据分组列出条目，执行操作 / 导航 / 工作区 / 工作流 / 任务并关闭', async () => {
    seedBase()
    kernel.setView('projects.all', undefined, [project, otherProject])
    kernel.setView('workflows.all', undefined, [wf, secondWorkflow])
    kernel.setView('tasks.byProject', { projectId: 'p1' }, [
      task,
      { ...task, id: 't-archived', title: '已归档任务', archivedAt: 't' },
    ])
    kernel.setView('tasks.byProject', { projectId: 'p2' }, [])
    const user = userEvent.setup()
    render(<AiWorkflowPage />)
    expect(await screen.findByRole('heading', { name: '研发' })).toBeInTheDocument()

    const openPalette = async (): Promise<HTMLElement> => {
      await user.click(screen.getByRole('button', { name: '搜索命令' }))
      return screen.findByRole('dialog', { name: '命令面板' })
    }
    const listOf = (dialog: HTMLElement): HTMLElement =>
      within(dialog).getByRole('listbox', { name: '命令结果' })

    let dialog = await openPalette()
    const list = listOf(dialog)
    expect(within(list).getByRole('option', { name: /新建任务/ })).toHaveTextContent(
      '在当前工作区新建任务',
    )
    const nav = within(list).getByRole('group', { name: '导航' })
    expect(within(nav).getAllByRole('option')).toHaveLength(12)
    for (const label of [
      '通用',
      '外观',
      '通知',
      '智能体',
      '工作流',
      '定时任务',
      '用量',
      '连接',
      'Harness',
      '依赖',
      '服务',
    ]) {
      expect(
        within(nav).getByRole('option', { name: new RegExp(`^设置：${label}`) }),
      ).toBeInTheDocument()
    }
    expect(within(nav).queryByRole('option', { name: /^设置：运行时/ })).not.toBeInTheDocument()
    expect(within(nav).queryByRole('option', { name: /^设置：插件/ })).not.toBeInTheDocument()
    const projectGroup = within(list).getByRole('group', { name: '工作区' })
    expect(
      within(projectGroup).getByRole('option', { name: /切换到工作区：工作台/ }),
    ).toHaveTextContent('当前工作区')
    expect(
      within(projectGroup).getByRole('option', { name: /切换到工作区：另一个项目/ }),
    ).not.toHaveTextContent('当前工作区')
    expect(
      within(projectGroup).getByRole('option', { name: /切换到工作区：默认目录/ }),
    ).not.toHaveTextContent('当前工作区')
    const workflowGroup = within(list).getByRole('group', { name: '工作流' })
    expect(
      within(workflowGroup).getByRole('option', { name: /切换工作流：研发/ }),
    ).toHaveTextContent('当前工作流')
    expect(
      within(workflowGroup).getByRole('option', { name: /切换工作流：缺陷流程/ }),
    ).toHaveTextContent('2 阶段')
    const taskGroup = within(list).getByRole('group', { name: '任务' })
    expect(within(taskGroup).getAllByRole('option')).toHaveLength(1)
    expect(within(taskGroup).getByRole('option', { name: /打开任务：任务A/ })).toHaveTextContent(
      '跳到任务详情',
    )

    // 操作：新建任务打开同一弹窗
    await user.click(within(list).getByRole('option', { name: /新建任务/ }))
    expect(await screen.findByRole('dialog', { name: '新建任务' })).toBeInTheDocument()
    expect(screen.queryByRole('dialog', { name: '命令面板' })).not.toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: '取消' }))
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument())

    // 导航：打开设置栏目，再回看板
    dialog = await openPalette()
    await user.click(within(listOf(dialog)).getByRole('option', { name: /^设置：定时任务/ }))
    expect(await screen.findByRole('heading', { name: '定时任务' })).toBeInTheDocument()
    expect(window.location.pathname).toBe('/settings/schedules')
    dialog = await openPalette()
    await user.click(within(listOf(dialog)).getByRole('option', { name: /打开看板/ }))
    expect(await screen.findByRole('heading', { name: '研发' })).toBeInTheDocument()
    expect(window.location.pathname).toBe('/')

    // 工作区：切到另一个项目、再切默认目录并看到「当前工作区」描述，最后回工作台
    dialog = await openPalette()
    await user.click(
      within(listOf(dialog)).getByRole('option', { name: /切换到工作区：另一个项目/ }),
    )
    expect(await screen.findByRole('button', { name: '工作区：另一个项目' })).toHaveAttribute(
      'aria-current',
      'page',
    )
    dialog = await openPalette()
    await user.click(within(listOf(dialog)).getByRole('option', { name: /切换到工作区：默认目录/ }))
    expect(await screen.findByRole('button', { name: '默认目录' })).toHaveAttribute(
      'aria-current',
      'page',
    )
    dialog = await openPalette()
    expect(
      within(listOf(dialog)).getByRole('option', { name: /切换到工作区：默认目录/ }),
    ).toHaveTextContent('当前工作区')
    await user.click(within(listOf(dialog)).getByRole('option', { name: /切换到工作区：工作台/ }))
    expect(await screen.findByRole('button', { name: '工作区：工作台' })).toHaveAttribute(
      'aria-current',
      'page',
    )

    // 工作流：切到缺陷流程、再切回研发
    dialog = await openPalette()
    await user.click(within(listOf(dialog)).getByRole('option', { name: /切换工作流：缺陷流程/ }))
    expect(await screen.findByRole('heading', { name: '缺陷流程' })).toBeInTheDocument()
    expect(screen.getByRole('combobox', { name: '选择工作流' })).toHaveTextContent('缺陷流程')
    dialog = await openPalette()
    await user.click(within(listOf(dialog)).getByRole('option', { name: /切换工作流：研发/ }))
    expect(await screen.findByRole('heading', { name: '研发' })).toBeInTheDocument()

    // 任务：输入过滤后回车打开任务详情
    dialog = await openPalette()
    await user.type(within(dialog).getByRole('combobox', { name: '搜索命令' }), '打开任务')
    expect(within(listOf(dialog)).queryByRole('option', { name: /已归档任务/ })).toBeNull()
    await user.keyboard('{Enter}')
    expect(await screen.findByRole('region', { name: '任务详情' })).toBeInTheDocument()
    expect(window.location.pathname).toBe('/tasks/t1')
    expect(screen.queryByRole('dialog', { name: '命令面板' })).not.toBeInTheDocument()
  })
})
