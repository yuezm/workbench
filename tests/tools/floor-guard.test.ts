// @vitest-environment node
import { execFileSync } from 'node:child_process'
import { cpSync, mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'

const ROOT = resolve(import.meta.dirname, '../..')
const tempDirs: string[] = []

/** 剥离 husky/git 钩子注入的 GIT_*，防止临时仓库命令误改外层 worktree 的索引或 HEAD。 */
function cleanEnv(extra: Record<string, string> = {}): NodeJS.ProcessEnv {
  const env = { ...process.env }
  for (const k of Object.keys(env)) if (k.startsWith('GIT_')) delete env[k]
  return { ...env, ...extra }
}

function git(cwd: string, args: string[]) {
  execFileSync('git', args, { cwd, env: cleanEnv(), stdio: 'ignore' })
}

function makeRepo(): string {
  const dir = mkdtempSync(join(tmpdir(), 'floor-guard-'))
  tempDirs.push(dir)
  mkdirSync(join(dir, 'scripts/check'), { recursive: true })
  mkdirSync(join(dir, 'scripts/git'), { recursive: true })
  mkdirSync(join(dir, 'docs/rules'), { recursive: true })
  for (const f of ['floor.mjs', 'doc-lint.mjs', 'doc-rules.json']) {
    cpSync(join(ROOT, 'scripts/check', f), join(dir, 'scripts/check', f))
  }
  cpSync(join(ROOT, 'scripts/git/base-ref.mjs'), join(dir, 'scripts/git/base-ref.mjs'))
  cpSync(join(ROOT, 'docs/rules/RULE-docs.md'), join(dir, 'docs/rules/RULE-docs.md'))
  cpSync(join(ROOT, 'CONSTRAINTS.md'), join(dir, 'CONSTRAINTS.md'))

  git(dir, ['init', '-q', '-b', 'main'])
  git(dir, ['config', 'user.email', 'test@example.com'])
  git(dir, ['config', 'user.name', 'Test'])
  git(dir, ['add', '.'])
  git(dir, ['commit', '-q', '-m', 'base'])
  return dir
}

function edit(dir: string, rel: string, fn: (s: string) => string) {
  const p = join(dir, rel)
  mkdirSync(dirname(p), { recursive: true })
  writeFileSync(p, fn(readFileSync(p, 'utf8')))
}

function runGuard(dir: string, extraArgs: string[] = []): { code: number; output: string } {
  try {
    const output = execFileSync(
      process.execPath,
      [join(dir, 'scripts/check/floor.mjs'), ...extraArgs],
      {
        cwd: dir,
        encoding: 'utf8',
        env: cleanEnv({ CONSTRAINTS_BASE: 'main' }),
        stdio: ['ignore', 'pipe', 'pipe'],
      },
    )
    return { code: 0, output }
  } catch (e) {
    const err = e as { status?: number; stdout?: string; stderr?: string }
    return { code: err.status ?? 1, output: `${err.stdout ?? ''}${err.stderr ?? ''}` }
  }
}

afterEach(() => {
  while (tempDirs.length > 0) rmSync(tempDirs.pop()!, { recursive: true, force: true })
})

describe('scripts/check/floor.mjs 文档规则门禁防放松', () => {
  it('未改动与纯收紧改动均判 clean', () => {
    const dir = makeRepo()
    expect(runGuard(dir).code).toBe(0)

    edit(dir, 'scripts/check/doc-lint.mjs', (s) =>
      s
        .replace('maxLine: 120', 'maxLine: 100')
        .replace("add('error', 'line-too-long'", "add('error', 'line-too-long'"),
    )
    edit(dir, 'docs/rules/RULE-docs.md', (s) =>
      s
        .replace('≤120 字符（error', '≤100 字符（error')
        .replace(
          '| 相对链接 | 0 死链（error） |',
          '| 相对链接 | 0 死链（error） |\n| 新增规则 | ≤50 行（error） |',
        ),
    )
    const res = runGuard(dir)
    expect(res.output).toContain('floor-guard: clean')
    expect(res.code).toBe(0)
  })

  it('拦截删除阈值表行、放大行宽上限、去掉 error 标记', () => {
    const dir = makeRepo()
    edit(dir, 'docs/rules/RULE-docs.md', (s) =>
      s
        .split('\n')
        .filter((l) => !l.startsWith('| 相对链接 |'))
        .join('\n')
        .replace('≤120 字符', '≤200 字符')
        .replace('0 命中（error', '0 命中（warn'),
    )
    const res = runGuard(dir)
    expect(res.code).toBe(1)
    expect(res.output).toContain('体检阈值行被删：相对链接')
    expect(res.output).toContain('上限变大')
    expect(res.output).toContain('不再标 error')
  })

  it('拦截 doc-lint 规则降级为 warn、放大 BUDGET、恢复命令行 --max 放宽', () => {
    const dir = makeRepo()
    edit(dir, 'scripts/check/doc-lint.mjs', (s) =>
      s
        .replaceAll("add('error', 'link-broken'", "add('warn', 'link-broken'")
        .replace('maxLine: 120', 'maxLine: 500')
        .replace('maxCell: 80', "Number(flags.get('max-cell') ?? 80)"),
    )
    edit(dir, 'scripts/check/doc-lint.mjs', (s) => s + '\n// --max-line\n')
    const res = runGuard(dir)
    expect(res.code).toBe(1)
    expect(res.output).toContain('error 规则 link-broken 被删除或降为 warn')
    expect(res.output).toContain('BUDGET.maxLine: 120 -> 500')
    expect(res.output).toContain('禁止通过命令行 --max-*')
  })

  it('docs/changes 退役白名单只放行登记的规则与阈值行，其余规则仍拦截', () => {
    const dir = makeRepo()
    // 先把含变更机制的基线条目与一条未登记条目一起提交为基线，再在当前工作树删除
    edit(
      dir,
      'scripts/check/doc-lint.mjs',
      (s) => s + "\nadd('error', 'delta-target', 'a', 1, 'x')\n",
    )
    edit(dir, 'docs/rules/RULE-docs.md', (s) =>
      s.replace(
        '\n- 不得以 `doc-lint`',
        '\n| 变更与 SPEC 结构 | delta（error） |\n| 未登记行 | 1（error） |\n\n- 不得以 `doc-lint`',
      ),
    )
    git(dir, ['add', '.'])
    git(dir, ['commit', '-q', '-m', 'baseline with legacy change rules'])
    const legacyBase = execFileSync('git', ['rev-parse', 'HEAD'], {
      cwd: dir,
      encoding: 'utf8',
      env: cleanEnv(),
    }).trim()

    // 保持 HEAD 在基线提交上，只改工作树，直接删白名单内的规则与阈值行：放行
    edit(dir, 'docs/rules/RULE-docs.md', (s) =>
      s.replace('\n| 变更与 SPEC 结构 | delta（error） |', ''),
    )
    expect(runGuard(dir, ['--base', legacyBase]).code).toBe(0)

    // 再删白名单外的规则 id、阈值行以及白名单阈值行本身：后两者一个放行、其余拦截
    edit(dir, 'docs/rules/RULE-docs.md', (s) =>
      s
        .replace('\n| 变更与 SPEC 结构 | delta（error） |', '')
        .replace('\n| 未登记行 | 1（error） |', ''),
    )
    edit(dir, 'scripts/check/doc-lint.mjs', (s) =>
      s
        .replaceAll("add('error', 'delta-target'", "add('warn', 'delta-target'")
        .replaceAll("add('error', 'link-broken'", "add('warn', 'link-broken'"),
    )
    const blocked = runGuard(dir, ['--base', legacyBase])
    expect(blocked.code).toBe(1)
    expect(blocked.output).toContain('error 规则 link-broken 被删除或降为 warn')
    expect(blocked.output).toContain('体检阈值行被删：未登记行')
    expect(blocked.output).not.toContain('delta-target')
    expect(blocked.output).not.toContain('体检阈值行被删：变更与 SPEC 结构')
  })

  it('拦截 doc-rules.json 删槽位命名规则或扩充 historyFiles 白名单，保护 CONSTRAINTS.md', () => {
    const dir = makeRepo()
    edit(dir, 'scripts/check/doc-rules.json', (s) => {
      const j = JSON.parse(s)
      delete j.slotFilePatterns.rules
      j.historyFiles.push('docs/rules/FOO.md')
      return JSON.stringify(j, null, 2)
    })
    edit(dir, 'CONSTRAINTS.md', (s) => s.replace(/^\| 密钥\s*\|.*\n/m, ''))
    const res = runGuard(dir)
    expect(res.code).toBe(1)
    expect(res.output).toContain('槽位命名规则 rules 被删除')
    expect(res.output).toContain('新增 history 白名单：docs/rules/FOO.md')
    expect(res.output).toContain('rule-removed')
  })

  it('删除 doc-lint.mjs 或 RULE-docs.md 判违规；JSON 损坏时走干净 bail（退出码 2）', () => {
    const dir = makeRepo()
    rmSync(join(dir, 'scripts/check/doc-lint.mjs'))
    rmSync(join(dir, 'docs/rules/RULE-docs.md'))
    writeFileSync(join(dir, 'scripts/check/doc-rules.json'), '{ broken')
    const res = runGuard(dir)
    expect(res.code).toBe(2)
    expect(res.output).toContain('doc-rules.json 缺失或 JSON 非法')

    // 基线 commit 上的 doc-rules.json 损坏时，后段兜底判违规
    const dir2 = makeRepo()
    writeFileSync(join(dir2, 'scripts/check/doc-rules.json'), '{ broken')
    git(dir2, ['add', 'scripts/check/doc-rules.json'])
    git(dir2, ['commit', '-q', '-m', 'break json'])
    const badBase = execFileSync('git', ['rev-parse', 'HEAD'], {
      cwd: dir2,
      encoding: 'utf8',
      env: cleanEnv(),
    }).trim()
    writeFileSync(
      join(dir2, 'scripts/check/doc-rules.json'),
      readFileSync(join(ROOT, 'scripts/check/doc-rules.json'), 'utf8'),
    )
    git(dir2, ['commit', '-q', '-am', 'fix json'])
    const res2 = runGuard(dir2, ['--base', badBase])
    expect(res2.code, res2.output).toBe(1)
    expect(res2.output).toContain('基线或当前 JSON 解析失败')
  })
})
