/** 本机 agent CLI 候选；顺序即 detect 输出顺序，新增可接入 CLI 应写插件而非改此清单。 */

export interface CliCandidate {
  command: string
  label: string
}

export const CLI_CANDIDATES: ReadonlyArray<CliCandidate> = [
  { command: 'dsh', label: 'DeepSeek Harness' },
  { command: 'claude', label: 'Claude Code' },
  { command: 'hermes', label: 'Hermes Agent' },
  { command: 'codex', label: 'Codex CLI' },
  { command: 'gemini', label: 'Gemini CLI' },
  { command: 'opencode', label: 'OpenCode' },
  { command: 'aider', label: 'Aider' },
  { command: 'cursor-agent', label: 'Cursor Agent' },
  { command: 'qwen', label: 'Qwen Code' },
  { command: 'goose', label: 'Goose' },
  { command: 'crush', label: 'Crush' },
]
