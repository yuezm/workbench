#!/usr/bin/env node
/**
 * Workbench 代码托管连接器命令行客户端入口（由 vite.server.config.mts 打包成 out/server/workbench-code-host.cjs）。
 * 只认宿主注入的 WORKBENCH_CONNECTOR_URL 与短期令牌；业务逻辑在 @workbench/host-code-host/cli，随源码内联。
 */
import { runCodeHostCli } from '../../packages/host/code-host/src/cli.ts'

void runCodeHostCli(process.argv.slice(2), {
  env: process.env,
  stdout: (line) => {
    process.stdout.write(`${line}\n`)
  },
  stderr: (line) => {
    process.stderr.write(`${line}\n`)
  },
})
  .then((code) => {
    process.exitCode = code
  })
  .catch((error) => {
    process.stderr.write(
      `连接器命令行客户端异常退出：${error instanceof Error ? error.message : String(error)}\n`,
    )
    process.exitCode = 1
  })
