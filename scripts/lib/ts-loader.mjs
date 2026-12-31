/** 脚本直接加载仓库 TS 需 vite SSR 与共享包别名，别名与构建同源以免漂移。 */
import { createServer } from 'vite'
import { workspaceAliases } from '../build/workspace-aliases.mjs'

export async function createLoader() {
  const server = await createServer({
    configFile: false,
    server: { middlewareMode: true },
    appType: 'custom',
    logLevel: 'error',
    resolve: { alias: [...workspaceAliases] },
  })
  return {
    server,
    load: (path) => server.ssrLoadModule(path),
    close: () => server.close(),
  }
}
