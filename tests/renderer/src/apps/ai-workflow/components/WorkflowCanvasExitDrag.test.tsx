import { act, fireEvent, render, screen, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type {
  Agent,
  Runtime,
  StageExitGuard,
  StageExits,
  StageInput,
  WorkflowStage,
  WorkflowWithStages,
} from '@workbench/protocol/entities'
import { WorkflowCanvasPage } from '@workbench/client-app-ai-workflow/components/WorkflowCanvasPage'
import {
  CANVAS_LAYOUT,
  canvasDraftFor,
  canvasGuardsOf,
  layoutCanvas,
} from '@workbench/client-app-ai-workflow/model/canvas'
import { installFakeKernel, stopFakeKernel, type FakeKernel } from '../../../../shell/fake-kernel'

let kernel: FakeKernel

const coder: Agent = {
  id: 'ag1',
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

const commandRuntime: Runtime = {
  id: 'rt1',
  name: '本机命令',
  executorKey: 'command',
  command: 'pnpm',
  profile: '',
  argsTemplate: '',
  enabled: true,
  createdAt: 't',
  lastProbe: null,
}

interface StageSpec {
  name: string
  entryMode: WorkflowStage['entryMode']
  builtin?: WorkflowStage['builtin']
  exits?: Partial<Record<StageExitGuard, string | 'await' | 'close'>>
  judge?: StageInput['judge']
}

function workflowOf(specs: StageSpec[], name = '研发交付'): WorkflowWithStages {
  const ids = specs.map((_, index) => `s${index}`)
  const idByName = new Map(specs.map((spec, index) => [spec.name, ids[index]]))
  return {
    id: 'w1',
    name,
    description: '日常交付',
    createdAt: 't',
    stages: specs.map((spec, index) => {
      const exits: StageExits = {}
      for (const [guard, target] of Object.entries(spec.exits ?? {})) {
        if (target === undefined) continue
        exits[guard as StageExitGuard] =
          target === 'await' || target === 'close'
            ? { do: target }
            : { do: 'goto', stageId: idByName.get(target) ?? 'missing' }
      }
      return {
        id: ids[index],
        workflowId: 'w1',
        name: spec.name,
        position: index,
        entryMode: spec.entryMode,
        builtin: spec.builtin ?? null,
        agentId: spec.entryMode === 'agent' ? 'ag1' : null,
        exits,
        judge: spec.judge == null ? null : { maxFails: spec.judge.maxFails ?? null },
        handoffs: [],
        instructions: '',
        acceptance: [],
        script: null,
      }
    }),
  }
}

function dragWorkflow(): WorkflowWithStages {
  return workflowOf([
    { name: '待办', entryMode: 'none', builtin: 'todo' },
    { name: '写代码', entryMode: 'agent' },
    { name: '评审', entryMode: 'agent' },
    { name: '交付', entryMode: 'user' },
    { name: '已阻塞', entryMode: 'none', builtin: 'blocked' },
    { name: '已完成', entryMode: 'none', builtin: 'done' },
    { name: '已取消', entryMode: 'none', builtin: 'cancelled' },
  ])
}

interface Rect {
  x: number
  y: number
  width: number
  height: number
}

function domRect(rect: Rect): DOMRect {
  return {
    x: rect.x,
    y: rect.y,
    left: rect.x,
    top: rect.y,
    right: rect.x + rect.width,
    bottom: rect.y + rect.height,
    width: rect.width,
    height: rect.height,
    toJSON: () => ({}),
  } as DOMRect
}

interface Geometry {
  restore: () => void
  setHit: (element: Element | null) => void
  nodeRect: (key: string) => Rect
  handlePoint: (stageName: string, guard: string) => { x: number; y: number }
  cardPoint: (stageName: string) => { x: number; y: number }
  terminalPoint: () => { x: number; y: number }
  blankElement: () => Element
}

function installGeometry(workflow: WorkflowWithStages): Geometry {
  const draft = canvasDraftFor(workflow)
  const layout = layoutCanvas(draft.stages)
  const rects = new Map<string, Rect>()
  const keyToIndex = new Map<string, number>()
  for (const slot of layout.slots) {
    rects.set(slot.key, {
      x: slot.position.x,
      y: slot.position.y,
      width: CANVAS_LAYOUT.nodeWidth,
      height: CANVAS_LAYOUT.nodeHeight,
    })
    keyToIndex.set(slot.key, slot.index)
  }
  rects.set(layout.terminal.key, {
    x: layout.terminal.position.x,
    y: layout.terminal.position.y,
    width: 168,
    height: 44,
  })

  const rectOfNode = (key: string): Rect => rects.get(key) ?? { x: 0, y: 0, width: 0, height: 0 }
  const rectOfHandle = (el: HTMLElement): Rect => {
    const key = el.getAttribute('data-nodeid') ?? ''
    const handleId = el.getAttribute('data-handleid') ?? ''
    const node = rectOfNode(key)
    if (el.classList.contains('source')) {
      const index = keyToIndex.get(key)
      const guards = index === undefined ? [] : canvasGuardsOf(draft.stages[index])
      const guardIndex = Math.max(0, guards.indexOf(handleId as StageExitGuard))
      return { x: node.x + node.width - 3, y: node.y + 59 + guardIndex * 24, width: 6, height: 6 }
    }
    return { x: node.x - 3, y: node.y + node.height / 2 - 3, width: 6, height: 6 }
  }
  const rectOf = (el: HTMLElement): Rect | null => {
    if (el.classList.contains('react-flow')) return { x: 0, y: 0, width: 1200, height: 800 }
    if (el.classList.contains('react-flow__handle')) return rectOfHandle(el)
    if (el.classList.contains('react-flow__node')) {
      return rectOfNode(el.getAttribute('data-id') ?? '')
    }
    return null
  }

  let hit: Element | null = null
  const originalRect = HTMLElement.prototype.getBoundingClientRect
  const originalOffsetWidth = Object.getOwnPropertyDescriptor(HTMLElement.prototype, 'offsetWidth')
  const originalOffsetHeight = Object.getOwnPropertyDescriptor(
    HTMLElement.prototype,
    'offsetHeight',
  )
  const originalResizeObserver = globalThis.ResizeObserver
  const originalMatrix = (window as unknown as Record<string, unknown>).DOMMatrixReadOnly

  HTMLElement.prototype.getBoundingClientRect = function (this: HTMLElement): DOMRect {
    const rect = rectOf(this)
    return rect === null ? originalRect.call(this) : domRect(rect)
  }
  Object.defineProperty(HTMLElement.prototype, 'offsetWidth', {
    configurable: true,
    get(this: HTMLElement): number {
      return rectOf(this)?.width ?? 0
    },
  })
  Object.defineProperty(HTMLElement.prototype, 'offsetHeight', {
    configurable: true,
    get(this: HTMLElement): number {
      return rectOf(this)?.height ?? 0
    },
  })
  globalThis.ResizeObserver = class {
    cb: (entries: unknown[], obs: unknown) => void
    constructor(cb: (entries: unknown[], obs: unknown) => void) {
      this.cb = cb
    }
    observe(target: unknown): void {
      // 等挂载完成、容器引用就绪后再量测，避免早期量测被丢弃
      window.setTimeout(() => {
        this.cb([{ target }], this)
      }, 0)
    }
    unobserve(): void {}
    disconnect(): void {}
  } as never
  ;(window as unknown as Record<string, unknown>).DOMMatrixReadOnly = class {
    m22 = 1
  }
  document.elementFromPoint = () => hit

  const nodeWrapper = (name: string): HTMLElement => {
    const card = document.querySelector<HTMLElement>(
      `[data-stage-card][data-stage-name="${name}"]`,
    )!
    return card.closest<HTMLElement>('.react-flow__node')!
  }
  return {
    restore: () => {
      HTMLElement.prototype.getBoundingClientRect = originalRect
      if (originalOffsetWidth !== undefined) {
        Object.defineProperty(HTMLElement.prototype, 'offsetWidth', originalOffsetWidth)
      }
      if (originalOffsetHeight !== undefined) {
        Object.defineProperty(HTMLElement.prototype, 'offsetHeight', originalOffsetHeight)
      }
      globalThis.ResizeObserver = originalResizeObserver
      ;(window as unknown as Record<string, unknown>).DOMMatrixReadOnly = originalMatrix
      delete (document as unknown as Record<string, unknown>).elementFromPoint
    },
    setHit: (element) => {
      hit = element
    },
    nodeRect: (key) => rectOfNode(key),
    handlePoint: (name, guard) => {
      const key = nodeWrapper(name).getAttribute('data-id') ?? ''
      const index = keyToIndex.get(key)
      const guards = index === undefined ? [] : canvasGuardsOf(draft.stages[index])
      const guardIndex = Math.max(0, guards.indexOf(guard as StageExitGuard))
      const node = rectOfNode(key)
      return { x: node.x + node.width, y: node.y + 59 + guardIndex * 24 + 3 }
    },
    cardPoint: (name) => {
      const node = rectOfNode(nodeWrapper(name).getAttribute('data-id') ?? '')
      return { x: node.x + node.width / 2, y: node.y + node.height / 2 }
    },
    terminalPoint: () => {
      const node = rectOfNode(layout.terminal.key)
      return { x: node.x + node.width / 2, y: node.y + node.height / 2 }
    },
    blankElement: () => document.querySelector<HTMLElement>('.react-flow__pane')!,
  }
}

function cardEl(name: string): HTMLElement {
  const cards = document.querySelectorAll<HTMLElement>(
    `[data-stage-card][data-stage-name="${name}"]`,
  )
  if (cards.length !== 1) throw new Error(`expected one card ${name}, got ${cards.length}`)
  return cards[0]
}

function edgeEl(id: string): HTMLElement | null {
  return document.querySelector<HTMLElement>(`[data-edge-id="${id}"]`)
}

function handleEl(name: string, guard: StageExitGuard): HTMLElement {
  return cardEl(name).querySelector<HTMLElement>(
    `.react-flow__handle.source[data-handleid="${guard}"]`,
  )!
}

function targetHandleEl(name: string): HTMLElement {
  return cardEl(name).querySelector<HTMLElement>('.react-flow__handle.target')!
}

function renderCanvas(workflow: WorkflowWithStages): {
  onDirtyChange: ReturnType<typeof vi.fn<(dirty: boolean) => void>>
  onCancel: ReturnType<typeof vi.fn<() => void>>
} {
  const onBack = vi.fn<() => void>()
  const onCancel = vi.fn<() => void>()
  const onCreated = vi.fn<(item: WorkflowWithStages) => void>()
  const onDirtyChange = vi.fn<(dirty: boolean) => void>()
  render(
    <WorkflowCanvasPage
      workflowId={workflow.id}
      workflow={workflow}
      onBack={onBack}
      onCancel={onCancel}
      onCreated={onCreated}
      onDirtyChange={onDirtyChange}
    />,
  )
  return { onDirtyChange, onCancel }
}

async function settleGeometry(): Promise<void> {
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 25))
  })
}

interface DragOptions {
  from: StageExitGuard
  stage: string
  to: Element
  dropAt: { x: number; y: number }
  escapeBeforeDrop?: boolean
}

async function dragExit(geometry: Geometry, options: DragOptions): Promise<void> {
  await settleGeometry()
  const handle = handleEl(options.stage, options.from)
  const start = geometry.handlePoint(options.stage, options.from)
  const hit = targetHandleEl(options.stage) === options.to ? options.to : options.to
  geometry.setHit(hit)
  fireEvent.mouseDown(handle, { button: 0, clientX: start.x, clientY: start.y })
  fireEvent.mouseMove(document, { clientX: start.x + 8, clientY: start.y + 8 })
  fireEvent.mouseMove(document, { clientX: options.dropAt.x, clientY: options.dropAt.y })
  if (options.escapeBeforeDrop === true) {
    fireEvent.keyDown(window, { key: 'Escape' })
  }
  fireEvent.mouseUp(document, { clientX: options.dropAt.x, clientY: options.dropAt.y })
}

beforeEach(() => {
  kernel = installFakeKernel()
  kernel.setView('agents.all', undefined, [coder])
  kernel.setView('runtimes.all', undefined, [commandRuntime])
  kernel.setView('workflows.all', undefined, [dragWorkflow()])
})

afterEach(() => {
  vi.restoreAllMocks()
  stopFakeKernel()
})

describe('阶段画布出口拖线', () => {
  it('拖到阶段卡片设 goto：默认虚线换显式实线，属性面板下拉同步，草稿变脏且不提交', async () => {
    const wf = dragWorkflow()
    const geometry = installGeometry(wf)
    try {
      const { onDirtyChange } = renderCanvas(wf)
      await settleGeometry()
      // 初始：写代码完成是默认虚线，出错也是默认虚线
      expect(edgeEl('s1:done')).toHaveTextContent('默认：下一阶段')
      expect(edgeEl('s1:done')).toHaveAttribute('data-edge-dashed', 'true')
      expect(edgeEl('s1:errored')).toHaveTextContent('默认：已阻塞')
      expect(onDirtyChange).toHaveBeenLastCalledWith(false)

      await dragExit(geometry, {
        stage: '写代码',
        from: 'done',
        to: targetHandleEl('评审'),
        dropAt: geometry.handlePoint('写代码', 'done'),
      })

      expect(edgeEl('s1:done')).toHaveTextContent('完成 → 评审')
      expect(edgeEl('s1:done')).toHaveAttribute('data-edge-dashed', 'false')
      expect(edgeEl('s1:errored')).toHaveTextContent('默认：已阻塞')
      // 属性面板同步（写代码默认选中）
      expect(screen.getByRole('combobox', { name: '阶段2完成时去向' })).toHaveTextContent(
        '进入指定阶段',
      )
      expect(screen.getByRole('combobox', { name: '阶段2完成时目标阶段' })).toHaveTextContent(
        '评审',
      )
      expect(onDirtyChange).toHaveBeenLastCalledWith(true)
      expect(kernel.dispatched).toHaveLength(0)
    } finally {
      geometry.restore()
    }
  }, 30_000)

  it('拖到已有 goto 覆盖原目标并提示已覆盖；拖到空白设显式等待；拖到终端设结束并归档', async () => {
    const wf = dragWorkflow()
    const geometry = installGeometry(wf)
    try {
      renderCanvas(wf)
      await settleGeometry()

      // 先拖到评审，再拖到交付：覆盖并就地提示
      await dragExit(geometry, {
        stage: '写代码',
        from: 'done',
        to: targetHandleEl('评审'),
        dropAt: geometry.cardPoint('评审'),
      })
      await dragExit(geometry, {
        stage: '写代码',
        from: 'done',
        to: targetHandleEl('交付'),
        dropAt: geometry.cardPoint('交付'),
      })
      expect(edgeEl('s1:done')).toHaveTextContent('完成 → 交付')
      expect(within(cardEl('写代码')).getByText('已覆盖原目标「评审」')).toBeInTheDocument()
      expect(screen.getByRole('combobox', { name: '阶段2完成时目标阶段' })).toHaveTextContent(
        '交付',
      )

      // 拖出错到空白：显式 await，不画线，手柄旁出现等待标签
      await dragExit(geometry, {
        stage: '写代码',
        from: 'errored',
        to: geometry.blankElement(),
        dropAt: geometry.cardPoint('交付'),
      })
      expect(within(cardEl('写代码')).getByText('停在这里等人')).toBeInTheDocument()
      expect(edgeEl('s1:errored')).toBeNull()
      expect(screen.getByRole('combobox', { name: '阶段2出错时去向' })).toHaveTextContent(
        '停在这里等人',
      )
      // 另一触发键的显式连线保留，互不覆盖
      expect(edgeEl('s1:done')).toHaveTextContent('完成 → 交付')

      // 拖评审的完成出口到结束并归档终端：画到终端的箭头
      await dragExit(geometry, {
        stage: '评审',
        from: 'done',
        to: document.querySelector<HTMLElement>('[data-terminal-node]')!,
        dropAt: geometry.terminalPoint(),
      })
      expect(edgeEl('s2:done')).toHaveTextContent('完成 → 结束并归档')
      expect(edgeEl('s2:done')).toHaveAttribute('data-edge-kind', 'close')
      expect(edgeEl('s2:done')).toHaveAttribute('data-edge-dashed', 'false')

      // 选中评审看属性面板同步
      fireEvent.click(screen.getByRole('button', { name: '阶段3' }))
      expect(screen.getByRole('combobox', { name: '阶段3完成时去向' })).toHaveTextContent(
        '结束并归档',
      )
      expect(
        screen.queryByRole('combobox', { name: '阶段3完成时目标阶段' }),
      ).not.toBeInTheDocument()
      expect(kernel.dispatched).toHaveLength(0)
    } finally {
      geometry.restore()
    }
  }, 30_000)

  it('拖到本阶段提示自指无效；拖到画布外取消；Esc 取消；都不改草稿', async () => {
    const wf = dragWorkflow()
    const geometry = installGeometry(wf)
    try {
      const { onDirtyChange } = renderCanvas(wf)
      await settleGeometry()

      // 拖回写代码自己：不生效并就地提示
      await dragExit(geometry, {
        stage: '写代码',
        from: 'done',
        to: cardEl('写代码'),
        dropAt: geometry.cardPoint('写代码'),
      })
      expect(
        within(cardEl('写代码')).getByText('自指无效：不能把出口指向本阶段'),
      ).toBeInTheDocument()
      expect(edgeEl('s1:done')).toHaveTextContent('默认：下一阶段')
      expect(edgeEl('s1:done')).toHaveAttribute('data-edge-dashed', 'true')
      expect(onDirtyChange).toHaveBeenLastCalledWith(false)

      // 拖到画布外（工具条）：取消，不提示也不改草稿
      await dragExit(geometry, {
        stage: '写代码',
        from: 'done',
        to: screen.getByRole('toolbar', { name: '画布工具条' }),
        dropAt: geometry.cardPoint('评审'),
      })
      expect(within(cardEl('写代码')).queryByText(/自指无效/)).not.toBeInTheDocument()
      expect(edgeEl('s1:done')).toHaveTextContent('默认：下一阶段')
      expect(onDirtyChange).toHaveBeenLastCalledWith(false)

      // 按 Esc 取消拖线：松手不改草稿，也不取消当前选中
      selectStage('写代码')
      await dragExit(geometry, {
        stage: '写代码',
        from: 'done',
        to: targetHandleEl('评审'),
        dropAt: geometry.cardPoint('评审'),
        escapeBeforeDrop: true,
      })
      expect(edgeEl('s1:done')).toHaveTextContent('默认：下一阶段')
      expect(edgeEl('s1:done')).toHaveAttribute('data-edge-dashed', 'true')
      expect(screen.getByLabelText('阶段2名称')).toHaveValue('写代码')
      expect(onDirtyChange).toHaveBeenLastCalledWith(false)
    } finally {
      geometry.restore()
    }
  }, 30_000)

  it('拖线松手后的补发 click 不清选中；下一次正常点击恢复生效', async () => {
    const wf = dragWorkflow()
    const geometry = installGeometry(wf)
    try {
      renderCanvas(wf)
      await settleGeometry()
      await dragExit(geometry, {
        stage: '写代码',
        from: 'done',
        to: targetHandleEl('评审'),
        dropAt: geometry.cardPoint('评审'),
      })
      expect(edgeEl('s1:done')).toHaveTextContent('完成 → 评审')

      // 松手后浏览器补发的 click（落在卡片/空白上）被忽略，选中保持写代码
      fireEvent.click(cardEl('评审'))
      expect(cardEl('写代码')).toHaveAttribute('aria-current', 'true')
      expect(screen.getByLabelText('阶段2名称')).toHaveValue('写代码')

      await dragExit(geometry, {
        stage: '写代码',
        from: 'errored',
        to: geometry.blankElement(),
        dropAt: geometry.cardPoint('交付'),
      })
      const canvas = screen.getByRole('region', { name: '阶段画布' })
      fireEvent.click(canvas)
      expect(screen.getByLabelText('阶段2名称')).toHaveValue('写代码')

      // 定时器过后正常点击卡片/空白照常切换选中
      await act(async () => {
        await new Promise((resolve) => setTimeout(resolve, 10))
      })
      fireEvent.click(cardEl('评审'))
      expect(cardEl('评审')).toHaveAttribute('aria-current', 'true')
      expect(screen.getByLabelText('阶段3名称')).toHaveValue('评审')
      await act(async () => {
        await new Promise((resolve) => setTimeout(resolve, 10))
      })
      fireEvent.click(canvas)
      expect(screen.getByRole('region', { name: '阶段指标' })).toBeInTheDocument()
    } finally {
      geometry.restore()
    }
  }, 30_000)
})

function selectStage(name: string): void {
  const index = Array.from(document.querySelectorAll<HTMLElement>('[data-stage-card]')).findIndex(
    (card) => card.dataset.stageName === name,
  )
  fireEvent.click(screen.getByRole('button', { name: `阶段${index + 1}` }))
}
