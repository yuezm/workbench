/** 传输由宿主注入，本执行器没有本机命令或网络访问，故不声明能力、无配置项。 */
import type { PluginManifest } from '@workbench/protocol/manifest'

export const remoteManifest: PluginManifest = {
  id: 'remote',
  kind: 'executor',
  category: 'harness',
  name: '远端 Worker',
  version: '1.0.0',
  description:
    '实验能力：把任务交给远端 Worker 执行；目前还没有可用的连接方式，等宿主接入传输后再用',
  capabilities: [],
  config: [],
}
