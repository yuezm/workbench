import { mkdirSync } from 'node:fs'
import { resolve } from 'node:path'
import { build as viteBuild, defineConfig } from 'vite'
import type { Plugin } from 'vite'
import { workspaceAliases } from './scripts/build/workspace-aliases.mjs'

/** Node 内置保持 external 由运行时提供，产物可直接由 node 运行。 */
const externalNodeBuiltins = (id: string): boolean =>
  id.startsWith('node:') || id === 'sqlite' || id === 'better-sqlite3'

/** 独立 stdio MCP server 单文件：源码内联打包，保证与 receipt-fields / mcp-tools 永不漂移。 */
export const buildMcpServerBundle = async (outDir: string): Promise<void> => {
  mkdirSync(outDir, { recursive: true })
  await viteBuild({
    configFile: false,
    logLevel: 'error',
    resolve: { alias: [...workspaceAliases] },
    build: {
      ssr: resolve('scripts/build/mcp-server-entry.mjs'),
      outDir: resolve(outDir),
      emptyOutDir: false,
      target: 'node22',
      sourcemap: false,
      minify: false,
      rollupOptions: {
        external: externalNodeBuiltins,
        output: {
          format: 'cjs',
          entryFileNames: 'workbench-mcp-server.cjs',
        },
      },
    },
  })
}

/** 连接器命令行客户端单文件：与 MCP server 同样的内联打包方式，随服务产物落到 out/server。 */
export const buildCodeHostCliBundle = async (outDir: string): Promise<void> => {
  mkdirSync(outDir, { recursive: true })
  await viteBuild({
    configFile: false,
    logLevel: 'error',
    resolve: { alias: [...workspaceAliases] },
    build: {
      ssr: resolve('scripts/build/code-host-cli-entry.mjs'),
      outDir: resolve(outDir),
      emptyOutDir: false,
      target: 'node22',
      sourcemap: false,
      minify: false,
      rollupOptions: {
        external: externalNodeBuiltins,
        output: {
          format: 'cjs',
          entryFileNames: 'workbench-code-host.cjs',
        },
      },
    },
  })
}

/** 回执工具须与产物同目录，供宿主解析下发与全局注册；SSR 下 emitFile 空转，故用 closeBundle。 */
const copyReceiptMcpServer = (): Plugin => ({
  name: 'build-workbench-mcp-server',
  async closeBundle(): Promise<void> {
    await buildMcpServerBundle(resolve('out/server'))
    await buildCodeHostCliBundle(resolve('out/server'))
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
