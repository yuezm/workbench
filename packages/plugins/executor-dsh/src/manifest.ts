import type { PluginManifest } from '@workbench/protocol/manifest'
import { PERMISSION_MODES } from '@workbench/protocol/entities'

export const dshManifest: PluginManifest = {
  id: 'dsh',
  kind: 'executor',
  name: 'DeepSeek Harness',
  version: '1.0.0',
  description: '用 DeepSeek Harness CLI 执行任务：能探测本机安装、列出模型、运行并随时终止',
  // 仅声明 spawn：sdk 没有 fs 面，死声明会被 boundary 门禁拦下。
  capabilities: ['spawn'],
  config: [
    { key: 'command', label: '命令', type: 'text', required: true, default: 'dsh' },
    { key: 'profile', label: 'Profile', type: 'text', required: true, default: 'multica' },
    {
      key: 'permissionMode',
      label: '权限模式',
      type: 'select',
      options: PERMISSION_MODES,
      default: 'workspace-write',
    },
    { key: 'model', label: '模型', type: 'text', help: 'provider/model 形式；留空用 CLI 默认模型' },
    { key: 'reasoningEffort', label: '推理强度', type: 'text', help: '留空用模型默认强度' },
    {
      key: 'workdir',
      label: '工作目录',
      type: 'text',
      help: '留空用宿主默认目录（WORKBENCH_WORKDIR，缺省 ~/.workbench）',
    },
  ],
}
