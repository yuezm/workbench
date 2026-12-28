import type { ScriptStep, StageScript } from '@workbench/protocol/entities'

/** 脚本超时是整轮总预算（所有步骤共用），恒为数字，缺省 10 分钟 */
export const SCRIPT_TIMEOUT_CHOICES = [
  { value: String(5 * 60_000), label: '5 分钟' },
  { value: String(10 * 60_000), label: '10 分钟' },
  { value: String(30 * 60_000), label: '30 分钟' },
  { value: String(60 * 60_000), label: '60 分钟' },
] as const

export const SCRIPT_DEFAULT_TIMEOUT_MS = 10 * 60_000

export const SCRIPT_MAX_STEPS = 8

export function defaultScript(runtimeId: string): StageScript {
  return {
    runtimeId,
    steps: [{ label: '', args: [] }],
    cwd: null,
    env: {},
    timeoutMs: SCRIPT_DEFAULT_TIMEOUT_MS,
    runAll: true,
  }
}

export function emptyStep(): ScriptStep {
  return { label: '', args: [] }
}

/** 只留当前契约字段：残留旧 command/args 会成第二真相源，每次保存清掉 */
export function cleanScript(script: StageScript): StageScript
export function cleanScript(script: StageScript | null | undefined): StageScript | null
export function cleanScript(script: StageScript | null | undefined): StageScript | null {
  if (!script) return null
  const legacy = script as StageScript & { args?: readonly string[] }
  const steps =
    legacy.steps ??
    (legacy.args === undefined ? [emptyStep()] : [{ label: '', args: [...legacy.args] }])
  return {
    runtimeId: script.runtimeId,
    steps: steps.map((step) => ({
      label: step.label ?? '',
      args: [...(step.args ?? [])],
      ...(step.acceptance === undefined ? {} : { acceptance: step.acceptance }),
    })),
    cwd: script.cwd ?? null,
    env: { ...(script.env ?? {}) },
    timeoutMs: script.timeoutMs ?? null,
    runAll: script.runAll ?? true,
  }
}

export function applyScriptPatch(
  script: StageScript | null | undefined,
  patch: Partial<StageScript>,
): StageScript {
  if (!script) return { ...defaultScript(''), ...patch }
  return { ...script, ...patch }
}

export function patchStep(
  steps: readonly ScriptStep[],
  index: number,
  patch: Partial<ScriptStep>,
): ScriptStep[] {
  if (index < 0 || index >= steps.length) return [...steps]
  return steps.map((step, at) => (at === index ? { ...step, ...patch } : step))
}

export function addStep(steps: readonly ScriptStep[]): ScriptStep[] {
  return steps.length >= SCRIPT_MAX_STEPS ? [...steps] : [...steps, emptyStep()]
}

export function removeStep(steps: readonly ScriptStep[], index: number): ScriptStep[] {
  if (steps.length <= 1 || index < 0 || index >= steps.length) return [...steps]
  return steps.filter((_, at) => at !== index)
}

export function parseArgLines(text: string): string[] {
  return text
    .split('\n')
    .map((line) => line.trim())
    .filter((line) => line !== '')
}

export function formatArgLines(args: readonly string[]): string {
  return args.join('\n')
}

export function parseEnvLines(text: string): Record<string, string> {
  const env: Record<string, string> = {}
  for (const raw of text.split('\n')) {
    const line = raw.trim()
    if (line === '') continue
    const at = line.indexOf('=')
    if (at <= 0) continue
    const key = line.slice(0, at).trim()
    env[key] = line.slice(at + 1).trim()
  }
  return env
}

export function formatEnvLines(env: Record<string, string>): string {
  return Object.keys(env)
    .sort()
    .map((key) => `${key}=${env[key]}`)
    .join('\n')
}
