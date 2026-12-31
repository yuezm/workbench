import { defineConfig } from 'vitest/config'
import react from '@vitejs/plugin-react'
import { workspaceAliases } from './scripts/build/workspace-aliases.mjs'

export default defineConfig({
  plugins: [react()],
  resolve: {
    alias: [...workspaceAliases],
  },
  test: {
    environment: 'jsdom',
    include: ['tests/**/*.test.{ts,tsx}'],
    setupFiles: ['./vitest.setup.ts'],
    // 全量并发下个别用例会在 5s 默认超时边缘随机红（gate:pr 的 flake 源），给机器抖动留余量。
    testTimeout: 30_000,
    hookTimeout: 30_000,
    // 测试 worker 会 import node:sqlite；实验特性告警每个 worker 刷两行，纯噪声。
    execArgv: ['--disable-warning=ExperimentalWarning'],
    coverage: {
      thresholds: {
        statements: 100,
        branches: 100,
        functions: 100,
        lines: 100,
      },
      // 测试夹具被 import 也会被 v8 计入分母，且随机世界跑不满 100%，故排除 tests/**。
      exclude: ['tests/**'],
    },
  },
})
