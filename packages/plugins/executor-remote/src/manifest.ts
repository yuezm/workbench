/** 传输由宿主注入，本执行器没有本机命令或网络访问，故不声明能力、无配置项。 */
import type { PluginManifest } from '@workbench/protocol/manifest'

export const remoteManifest: PluginManifest = {
  id: 'remote',
  kind: 'executor',
  name: '远端 Worker',
  version: '1.0.0',
  description: '远端 Worker 执行器架构位：需宿主注入传输，M7 不监听端口、不实现 daemon',
  capabilities: [],
  config: [],
}
