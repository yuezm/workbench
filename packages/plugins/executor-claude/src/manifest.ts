/**
 * Claude Code 执行器 manifest。
 *
 * config 只声明连接字段（command/profile），由宿主写入 Runtime；
 * 模型、推理强度与权限模式属于智能体设置，不在执行器 manifest 中声明（旧配置键不读取、不展示）。
 */
import type { PluginManifest } from '@workbench/protocol/manifest'

export const claudeManifest: PluginManifest = {
  id: 'claude',
  kind: 'executor',
  category: 'harness',
  name: 'Claude Code',
  version: '1.0.0',
  description: '用 Claude Code CLI 执行任务：能探测本机安装、运行并随时终止',
  capabilities: ['spawn'],
  config: [
    { key: 'command', label: '命令', type: 'text', required: true, default: 'claude' },
    {
      key: 'profile',
      label: 'Profile',
      type: 'text',
      default: '',
      help: 'Claude Code 不使用 profile，可留空',
    },
  ],
}
