/** 只声明 net：监听与 HMAC 验签都经 sdk.net 由宿主完成；未配置 secret 时来源不监听。 */
import type { PluginManifest } from '@workbench/protocol/manifest'

export const webhookManifest: PluginManifest = {
  id: 'webhook',
  kind: 'source',
  category: 'connections',
  name: 'Webhook 来源',
  version: '1.0.0',
  description:
    '接收外部系统推来的事件（如 CI、监控告警）：配置一个本机地址和密钥，事件进来后按规则建任务',
  capabilities: ['net'],
  config: [
    {
      key: 'port',
      label: '监听端口',
      type: 'number',
      default: 47615,
      help: '只绑 127.0.0.1（由宿主保证）；需与推送方一致',
    },
    {
      key: 'path',
      label: '请求路径',
      type: 'text',
      default: '/webhook',
      help: '必须与推送地址的路径一致，例如 /webhook',
    },
    {
      key: 'secret',
      label: '签名密钥',
      type: 'secret',
      required: true,
      help: 'HMAC-SHA256 的共享密钥；未配置时不监听',
    },
    {
      key: 'toleranceSeconds',
      label: '时间窗（秒）',
      type: 'number',
      default: 300,
      help: '时间戳与本机时钟的最大偏差，超出即拒收',
    },
  ],
}
