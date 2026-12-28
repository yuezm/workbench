import { afterEach } from 'vitest'

// 测试进程默认不托管写用户的 ~/.claude.json 与 ~/.codex/config.toml；测全局注册的单测直接传 home/env 覆盖。
process.env.WORKBENCH_GLOBAL_MCP = '0'

/** jsdom 缺的垫片（ResizeObserver / Pointer Capture / scrollIntoView / DragEvent）：只补缺失实现，不覆盖已有行为；node 环境的用例也加载本文件，先判 DOM 再碰 Element。 */
const hasDom = typeof globalThis.Element !== 'undefined'

if (typeof globalThis.ResizeObserver === 'undefined') {
  globalThis.ResizeObserver = class ResizeObserver {
    observe(): void {}
    unobserve(): void {}
    disconnect(): void {}
  }
}

if (hasDom && typeof Element.prototype.hasPointerCapture !== 'function') {
  Element.prototype.hasPointerCapture = () => false
  Element.prototype.setPointerCapture = () => {}
  Element.prototype.releasePointerCapture = () => {}
}

if (hasDom && typeof Element.prototype.scrollIntoView !== 'function') {
  Element.prototype.scrollIntoView = () => {}
}

if (hasDom && typeof globalThis.DragEvent === 'undefined') {
  class DragEventPolyfill extends MouseEvent {}
  Object.defineProperty(globalThis, 'DragEvent', {
    configurable: true,
    writable: true,
    value: DragEventPolyfill,
  })
}

// RTL 与 jest-dom 只在 DOM 环境加载，避免占多数的 node 用例每文件冷启动都白装。
if (hasDom) {
  await import('@testing-library/jest-dom/vitest')
  const { cleanup } = await import('@testing-library/react')
  afterEach(() => cleanup())
}
