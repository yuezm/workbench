import type { PluginManifest } from '@workbench/protocol/manifest'

export const commandManifest: PluginManifest = {
  id: 'command',
  kind: 'executor',
  category: 'harness',
  // 展示名避开「命令」字段：同名会让人误以为执行器下拉选不了命令。
  name: '通用命令',
  version: '1.0.0',
  description: '调用本机任意命令执行任务：命令与参数自己配置，适合接入没有专用执行器的工具',
  capabilities: ['spawn'],
  config: [
    {
      key: 'command',
      label: '命令',
      type: 'text',
      required: true,
      default: '',
      help: '命令名或绝对路径（如 claude、my-agent）；按本机 PATH 解析',
    },
    {
      key: 'profile',
      label: 'Profile',
      type: 'text',
      default: '',
      help: '启动 profile；命令插件不传该参数，留空即可',
    },
    {
      key: 'argsTemplate',
      label: '参数模板',
      type: 'text',
      default: '',
      help: 'JSON 数组文本，每项一个 argv 元素，如 ["--print","{prompt}"]；可用占位符 {model}/{effort}/{cwd}/{context}/{prompt}；不含 {prompt} 时提示词走 stdin；Windows .cmd/.bat 不支持 {prompt}（命令行会被 cmd.exe 重新解析），提示词只能走 stdin',
    },
  ],
}
