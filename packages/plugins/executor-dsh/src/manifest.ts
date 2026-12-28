/**
 * DeepSeek Harness 执行器 manifest。
 *
 * config 只声明连接字段（command/profile），由宿主写入 Runtime；
 * 模型、推理强度与权限模式属于智能体设置，不在执行器 manifest 中声明（旧配置键不读取、不展示）。
 */
import type { PluginManifest } from '@workbench/protocol/manifest'

export const dshManifest: PluginManifest = {
  id: 'dsh',
  kind: 'executor',
  category: 'harness',
  name: 'DeepSeek Harness',
  version: '1.0.0',
  description: '用 DeepSeek Harness CLI 执行任务：能探测本机安装、列出模型、运行并随时终止',
  // 仅声明 spawn：sdk 没有 fs 面，死声明会被 boundary 门禁拦下。
  capabilities: ['spawn'],
  config: [
    { key: 'command', label: '命令', type: 'text', required: true, default: 'dsh' },
    { key: 'profile', label: 'Profile', type: 'text', required: true, default: 'multica' },
  ],
}
