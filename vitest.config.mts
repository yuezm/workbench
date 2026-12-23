import { resolve } from 'node:path'
import { defineConfig } from 'vitest/config'
import react from '@vitejs/plugin-react'
import { workspaceAliases } from './scripts/workspace-aliases.mjs'

export default defineConfig({
  plugins: [react()],
  resolve: {
    alias: [
      ...workspaceAliases,
      { find: '@renderer', replacement: resolve(import.meta.dirname, 'src/renderer/src') },
    ],
  },
  test: {
    environment: 'jsdom',
    include: ['tests/**/*.test.{ts,tsx}'],
    setupFiles: ['./vitest.setup.ts'],
    // 全量并发下个别用例会在 5s 默认超时边缘随机红（check:all 的 flake 源），给机器抖动留余量。
    testTimeout: 30_000,
    hookTimeout: 30_000,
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
