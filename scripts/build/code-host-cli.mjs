/** 连接器命令行客户端单文件打包：与 MCP server 同样的内联方式，随服务产物落到 out/server。 */
import { mkdirSync } from 'node:fs'
import { resolve } from 'node:path'
import { build as viteBuild } from 'vite'
import { workspaceAliases } from './workspace-aliases.mjs'

const externalNodeBuiltins = (id) => id.startsWith('node:')

export const buildCodeHostCliBundle = async (outDir) => {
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
