// @vitest-environment node
import { execFile } from 'node:child_process'
import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'

const ROOT = resolve(import.meta.dirname, '../..')
const tempDirs: string[] = []

interface Finding {
  level: string
  rule: string
  file: string
  line: number
  msg: string
}

function runLint(cwd: string, args: string[] = ['docs', '--json']) {
  return new Promise<{ code: number; findings: Finding[]; stdout: string }>((done) => {
    execFile(
      process.execPath,
      [join(cwd, 'scripts/check/doc-lint.mjs'), ...args],
      {
        cwd,
        env: Object.fromEntries(Object.entries(process.env).filter(([k]) => !k.startsWith('GIT_'))),
      },
      (error, stdout) => {
        const code = error === null ? 0 : typeof error.code === 'number' ? error.code : 1
        let findings: Finding[]
        try {
          findings = JSON.parse(stdout).findings as Finding[]
        } catch {
          findings = []
        }
        done({ code, findings, stdout })
      },
    )
  })
}

function makeSandbox(): string {
  const dir = mkdtempSync(join(tmpdir(), 'doc-lint-'))
  tempDirs.push(dir)
  mkdirSync(join(dir, 'scripts/check'), { recursive: true })
  for (const f of ['doc-lint.mjs', 'doc-rules.json']) {
    cpSync(join(ROOT, 'scripts/check', f), join(dir, 'scripts/check', f))
  }
  cpSync(join(ROOT, 'docs'), join(dir, 'docs'), { recursive: true })
  for (const f of ['CONSTRAINTS.md', 'GLOSSARY.md', 'README.md', 'AGENTS.md']) {
    cpSync(join(ROOT, f), join(dir, f))
  }
  return dir
}

function editDoc(dir: string, rel: string, fn: (text: string) => string) {
  const p = join(dir, 'docs', rel)
  writeFileSync(p, fn(readFileSync(p, 'utf8')))
}

function writeDoc(dir: string, rel: string, content: string) {
  const p = join(dir, 'docs', rel)
  mkdirSync(dirname(p), { recursive: true })
  writeFileSync(p, content)
}

const fm = (type: string, status = 'active') => `---\ntype: ${type}\nstatus: ${status}\n---\n\n`

afterEach(() => {
  while (tempDirs.length > 0) rmSync(tempDirs.pop()!, { recursive: true, force: true })
})

describe('scripts/check/doc-lint.mjs 门禁收紧', () => {
  it('当前仓库 docs 零 error 零 warn，退出码 0', async () => {
    const res = await runLint(ROOT)
    expect(res.stdout).toBeTruthy()
    expect(res.findings).toEqual([])
    expect(res.code).toBe(0)
  })

  it('拦截 rules/ 下非 RULE-* 的 HISTORY 文件（复现 C3 漏点）', async () => {
    const dir = makeSandbox()
    writeDoc(dir, 'rules/HISTORY-文档规则改造.md', fm('history', 'archived') + '# 改造史\n')
    const res = await runLint(dir)
    const rules = res.findings.map((f) => f.rule)
    expect(rules).toContain('slot-name-invalid')
    expect(rules).toContain('archive-misplaced')
    expect(res.code).toBe(1)
  })

  it('historyFiles 登记的台账允许 history，但不在白名单的新增 history 被拦', async () => {
    const dir = makeSandbox()
    expect((await runLint(dir)).code).toBe(0)
    writeDoc(dir, 'testing/CONSTRAINTS-HISTORY-2.md', fm('history', 'archived') + '# 历史2\n')
    const res = await runLint(dir)
    expect(res.findings.some((f) => f.rule === 'archive-misplaced')).toBe(true)
  })

  it('archive/ 目录内允许 archived，但 archived 在目录内则要求放对位置、active 不允许', async () => {
    const dir = makeSandbox()
    writeDoc(dir, 'testing/archive/PLAN.md', fm('plan', 'archived') + '# 完结计划\n')
    expect((await runLint(dir)).findings).toEqual([])
    writeDoc(dir, 'testing/archive/LIVE.md', fm('plan', 'active') + '# 仍在用\n')
    const res = await runLint(dir)
    expect(res.findings.some((f) => f.rule === 'archive-mismatch')).toBe(true)
  })

  it('decisions 只收 ADR-<主题>.md 与 DECISIONS.md，且 docs/ 下禁建 README.md', async () => {
    const dir = makeSandbox()
    writeDoc(dir, 'decisions/0004-bad.md', fm('adr') + '# ADR：错误\n\n## 背景\n\nx\n')
    let res = await runLint(dir)
    expect(
      res.findings.some(
        (f) => f.rule === 'slot-name-invalid' && f.file === 'decisions/0004-bad.md',
      ),
    ).toBe(true)

    rmSync(join(dir, 'docs/decisions/0004-bad.md'))
    writeDoc(dir, 'decisions/ADR-0042-bad.md', fm('adr') + '# 带数字编号也不允许\n')
    res = await runLint(dir)
    expect(
      res.findings.some(
        (f) => f.rule === 'slot-name-invalid' && f.file === 'decisions/ADR-0042-bad.md',
      ),
    ).toBe(true)

    rmSync(join(dir, 'docs/decisions/ADR-0042-bad.md'))
    writeDoc(
      dir,
      'decisions/ADR-single-transport-2.md',
      fm('adr') + '# ADR：新决策\n\n## 背景\n\nx\n',
    )
    res = await runLint(dir)
    expect(res.findings).toEqual([])

    writeDoc(dir, 'decisions/README.md', fm('index') + '# README\n')
    res = await runLint(dir)
    expect(res.findings.some((f) => f.rule === 'readme-in-docs')).toBe(true)
    expect(
      res.findings.some((f) => f.rule === 'slot-name-invalid' && f.file === 'decisions/README.md'),
    ).toBe(true)
  })

  it('architecture 非预算节禁止抄时长/缺省数值，预算节豁免，引用 SPEC 链接允许', async () => {
    const dir = makeSandbox()
    editDoc(dir, 'architecture/ARCHITECTURE-任务派生与汇聚.md', (t) =>
      t.replace('\n## ', '\n租约缺省 10 min，超时 20 分钟。\n\n## '),
    )
    let res = await runLint(dir)
    expect(res.findings.filter((f) => f.rule === 'arch-copies-value').length).toBeGreaterThan(0)

    editDoc(dir, 'architecture/ARCHITECTURE-任务派生与汇聚.md', (t) =>
      t.replace(
        '租约缺省 10 min，超时 20 分钟。',
        '参数口径见 [SPEC-kernel-契约与输入.md](../specs/SPEC-kernel-契约与输入.md)。',
      ),
    )
    res = await runLint(dir)
    expect(res.findings.filter((f) => f.rule === 'arch-copies-value')).toEqual([])
  })

  it('正文超 120 字符判 error，元话语与模糊词判 error 且表格不豁免，index 豁免词表', async () => {
    const dir = makeSandbox()
    editDoc(
      dir,
      'rules/RULE-coding.md',
      (t) =>
        t +
        `\n长行：${'字'.repeat(125)}\n\n- 值得注意的是，我们要尽量快。\n\n| 关键词 |\n| --- |\n| 综上所述 |\n`,
    )
    const res = await runLint(dir)
    expect(res.findings.some((f) => f.rule === 'line-too-long' && f.level === 'error')).toBe(true)
    expect(
      res.findings.filter((f) => f.rule === 'meta-talk' && f.level === 'error').length,
    ).toBeGreaterThan(0)
    expect(
      res.findings.filter((f) => f.rule === 'vague-word' && f.level === 'error').length,
    ).toBeGreaterThan(0)

    const cleanDir = makeSandbox()
    writeDoc(cleanDir, 'testing/TESTING.md', fm('index') + '# 测试索引\n\n综上所述，尽量。\n')
    const idxRes = await runLint(cleanDir)
    expect(idxRes.findings.some((f) => f.rule === 'meta-talk')).toBe(false)
  })

  it('不接受命令行参数放宽 BUDGET（--max-lines 无效）', async () => {
    const dir = makeSandbox()
    editDoc(dir, 'rules/RULE-coding.md', (t) => t + '\n补充。\n'.repeat(320))
    const res = await runLint(dir, ['docs', '--json', '--max-lines=9999'])
    expect(res.findings.some((f) => f.rule === 'size-lines')).toBe(true)
    expect(res.code).toBe(1)
  })

  it('warn 也会导致退出码非零（table-too-wide）', async () => {
    const dir = makeSandbox()
    editDoc(
      dir,
      'rules/RULE-coding.md',
      (t) => t + '\n| a | b | c | d | e | f | g |\n| - | - | - | - | - | - | - |\n',
    )
    const res = await runLint(dir)
    expect(res.findings.some((f) => f.rule === 'table-too-wide' && f.level === 'warn')).toBe(true)
    expect(res.code).toBe(1)
  })

  it('文档目录不存在时退出码为 2', async () => {
    const dir = makeSandbox()
    const res = await new Promise<number>((done) => {
      execFile(
        process.execPath,
        [join(dir, 'scripts/check/doc-lint.mjs'), 'no-such-docs'],
        (err) => {
          done(err && typeof err.code === 'number' ? err.code : 0)
        },
      )
    })
    expect(res).toBe(2)
  })

  it('architecture 的 H1 或跨节重置性能预算豁免', async () => {
    const dir = makeSandbox()
    editDoc(
      dir,
      'architecture/ARCHITECTURE-任务派生与汇聚.md',
      (t) => t + '\n## 规模与性能预算\n\n默认 10 ms。\n\n## 其它章节\n\n默认 10 ms。\n',
    )
    const res = await runLint(dir)
    const hits = res.findings.filter((f) => f.rule === 'arch-copies-value')
    expect(hits).toHaveLength(1)
    expect(hits[0].msg).toContain('架构文档抄录')
  })
})

describe('scripts/check/doc-lint.mjs 跨文件链接与 SPEC 可达性', () => {
  it('根 README.md 的坏链接被 link-broken 拦截', async () => {
    const dir = makeSandbox()
    writeFileSync(join(dir, 'README.md'), '# readme\n\n[x](docs/specs/SPEC-not-exist.md)\n')
    const res = await runLint(dir)
    expect(res.findings.some((f) => f.rule === 'link-broken' && f.file === 'README.md')).toBe(true)
    expect(res.code).toBe(1)
  })

  it('指向存在文件的失效 #锚点被 anchor-broken 拦截', async () => {
    const dir = makeSandbox()
    editDoc(
      dir,
      'architecture/CAPABILITY-MAP.md',
      (t) => t + '\n[坏锚](../rules/RULE-coding.md#不存在的锚点)\n',
    )
    const res = await runLint(dir)
    expect(res.findings.some((f) => f.rule === 'anchor-broken')).toBe(true)
    expect(res.code).toBe(1)
  })

  it('有效 #锚点与忽略编号前缀的「节名」指针通过，不存在的「节名」报错', async () => {
    const dir = makeSandbox()
    editDoc(
      dir,
      'rules/RULE-coding.md',
      (t) =>
        t +
        '\n[有节](../specs/SPEC-artifacts.md)「目录与格式」\n[坏节](../specs/SPEC-artifacts.md)「没有这一节」\n',
    )
    editDoc(
      dir,
      'architecture/ARCHITECTURE.md',
      (t) =>
        t +
        '\n[带锚](../rules/RULE-coding.md#%E4%BE%9D%E8%B5%96%E6%96%B9%E5%90%91%E4%B8%8E%E5%89%AF%E4%BD%9C%E7%94%A8%E5%BD%92%E5%B1%9E)\n',
    )
    const res = await runLint(dir)
    const secHits = res.findings.filter((f) => f.rule === 'section-title-missing')
    expect(secHits).toHaveLength(1)
    expect(secHits[0].msg).toContain('没有这一节')
    expect(res.findings.some((f) => f.rule === 'anchor-broken')).toBe(false)
  })

  it('未登记到 CAPABILITY-MAP 的顶层 SPEC 报 spec-unlisted', async () => {
    const dir = makeSandbox()
    writeDoc(dir, 'specs/SPEC-orphan.md', fm('spec') + '# orphan\n\n正文。\n')
    const res = await runLint(dir)
    expect(
      res.findings.some((f) => f.rule === 'spec-unlisted' && f.file === 'specs/SPEC-orphan.md'),
    ).toBe(true)
    expect(res.code).toBe(1)
  })

  it('分册未登记到对应母索引时报 spec-unlisted', async () => {
    const dir = makeSandbox()
    writeDoc(dir, 'specs/SPEC-kernel-孤儿.md', fm('spec') + '# orphan part\n\n正文。\n')
    const res = await runLint(dir)
    expect(
      res.findings.some(
        (f) => f.rule === 'spec-unlisted' && f.file === 'specs/SPEC-kernel-孤儿.md',
      ),
    ).toBe(true)
  })
})

describe('doc-lint 反引号 docs/ 路径与根文件清单', () => {
  it('反引号里的不存在 docs/ 路径报 path-broken，合法/占位/代码块/模板豁免', async () => {
    const dir = makeSandbox()
    writeDoc(
      dir,
      'rules/RULE-extra-check.md',
      fm('reference') +
        [
          '# extra',
          '',
          '- 坏路径：`docs/specs/SPEC-not-exist.md` 和 `docs/gone-dir/`',
          '- 好路径：`docs/specs/`',
          '- 占位与通配符：`docs/SPEC-<主题>.md`、`docs/specs/*`',
          '- 非 docs 路径：`packages/not-exist`',
          '```',
          '`docs/in-fence-not-exist/`',
          '```',
        ].join('\n') +
        '\n',
    )
    writeDoc(
      dir,
      'templates/skip-tick.md',
      fm('reference') + '# tpl\n\n`docs/template-not-exist/`\n',
    )
    const res = await runLint(dir)
    const hits = res.findings.filter((f) => f.rule === 'path-broken')
    expect(hits.map((h) => h.msg).sort()).toEqual([
      'docs/ 路径不存在: docs/gone-dir/',
      'docs/ 路径不存在: docs/specs/SPEC-not-exist.md',
    ])
    expect(res.code).toBe(1)
  })

  it('根 CODING_STANDARDS.md 链接进 rootDocFiles 死链检查', async () => {
    const dir = makeSandbox()
    cpSync(join(ROOT, 'CODING_STANDARDS.md'), join(dir, 'CODING_STANDARDS.md'))
    writeFileSync(
      join(dir, 'CODING_STANDARDS.md'),
      readFileSync(join(dir, 'CODING_STANDARDS.md'), 'utf8') + '\n[坏](docs/no-such-file.md)\n',
    )
    const res = await runLint(dir)
    expect(
      res.findings.some((f) => f.rule === 'link-broken' && f.file === 'CODING_STANDARDS.md'),
    ).toBe(true)
  })
})
