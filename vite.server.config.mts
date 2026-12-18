import { copyFileSync, mkdirSync } from 'node:fs'
import { resolve } from 'node:path'
import { defineConfig } from 'vite'
import type { Plugin } from 'vite'
import { workspaceAliases } from './scripts/workspace-aliases.mjs'

/** Node 内置保持 external 由运行时提供，产物可直接由 node 运行。 */
const externalNodeBuiltins = (id: string): boolean =>
  id.startsWith('node:') || id === 'sqlite' || id === 'better-sqlite3'

/** 回执工具须原样拷到产物目录供宿主直接定位；SSR 下 emitFile 会静默空转，故用 closeBundle。 */
const copyReceiptMcpServer = (): Plugin => ({
  name: 'copy-receipt-mcp-server',
  closeBundle(): void {
    const target = resolve('out/server')
    mkdirSync(target, { recursive: true })
    copyFileSync(
      resolve('packages/plugins/kit/src/receipt-mcp-server.cjs'),
      resolve(target, 'receipt-mcp-server.cjs'),
    )
  },
})

export default defineConfig({
  resolve: {
    // 别名与 tsconfig paths 同源，由 gen:paths 生成。
    alias: [...workspaceAliases],
  },
  build: {
    ssr: resolve('apps/server/src/index.ts'),
    outDir: resolve('out/server'),
    emptyOutDir: true,
    target: 'node22',
    sourcemap: true,
    minify: false,
    rollupOptions: {
      external: externalNodeBuiltins,
      output: {
        format: 'cjs',
        entryFileNames: 'index.js',
      },
    },
  },
  plugins: [copyReceiptMcpServer()],
})
