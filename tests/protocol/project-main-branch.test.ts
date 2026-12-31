// @vitest-environment node
import { describe, expect, it } from 'vitest'
import { isValidBranchName, MAIN_BRANCH_LIMITS } from '@workbench/protocol/branch'
import { validateCommand, type ValidateResult } from '@workbench/protocol/validate'

const cmd = (type: string, fields: Record<string, unknown> = {}): Record<string, unknown> => ({
  commandId: 'cmd-1',
  type,
  ...fields,
})

const rejectedMessage = (input: unknown): string => {
  const result = validateCommand(input)
  expect(result.ok).toBe(false)
  return (result as Extract<ValidateResult, { ok: false }>).message
}

describe('validateCommand：工作区主分支', () => {
  it('project.create / project.update：缺省、空串与合法分支名通过', () => {
    const branches = ['', '   ', 'main', 'develop', 'release/v3.4.6', ' feature/x ']
    expect(
      validateCommand(cmd('project.create', { input: { name: '工作台', path: 'D:/w' } })).ok,
    ).toBe(true)
    for (const mainBranch of branches) {
      expect(
        validateCommand(
          cmd('project.create', { input: { name: '工作台', path: 'D:/w', mainBranch } }),
        ).ok,
      ).toBe(true)
      expect(validateCommand(cmd('project.update', { id: 'pj-1', patch: { mainBranch } })).ok).toBe(
        true,
      )
    }
    expect(validateCommand(cmd('project.update', { id: 'pj-1', patch: { name: '改名' } })).ok).toBe(
      true,
    )
  })

  it('非字符串与超长拒收', () => {
    expect(
      rejectedMessage(
        cmd('project.create', { input: { name: '工作台', path: 'D:/w', mainBranch: 7 } }),
      ),
    ).toBe('input.mainBranch必须是字符串')
    expect(
      rejectedMessage(
        cmd('project.create', {
          input: { name: '工作台', path: 'D:/w', mainBranch: 'a'.repeat(201) },
        }),
      ),
    ).toBe('input.mainBranch最长 200 个字符')
    expect(rejectedMessage(cmd('project.update', { id: 'pj-1', patch: { mainBranch: 7 } }))).toBe(
      'input.mainBranch必须是字符串',
    )
    expect(
      rejectedMessage(
        cmd('project.update', { id: 'pj-1', patch: { mainBranch: 'a'.repeat(201) } }),
      ),
    ).toBe('input.mainBranch最长 200 个字符')
  })

  it('非法 git 分支名形状拒收', () => {
    const invalid = [
      'main branch',
      'a\tb',
      'a~b',
      'a^b',
      'a:b',
      'a?b',
      'a*b',
      'a[b',
      'a\\b',
      'a..b',
      'a@{b',
      'a//b',
      '@',
      '-main',
      '/main',
      'main/',
      '.main',
      'main.',
      'main.lock',
      'foo/.bar',
    ]
    for (const mainBranch of invalid) {
      expect(
        rejectedMessage(
          cmd('project.create', { input: { name: '工作台', path: 'D:/w', mainBranch } }),
        ),
      ).toBe('input.mainBranch不是合法的 git 分支名')
      expect(rejectedMessage(cmd('project.update', { id: 'pj-1', patch: { mainBranch } }))).toBe(
        'input.mainBranch不是合法的 git 分支名',
      )
    }
  })
})

describe('isValidBranchName：分支名形状校验', () => {
  it('空串、超长与含控制字符（含非空白控制符与 DEL）判非法', () => {
    expect(isValidBranchName('')).toBe(false)
    expect(isValidBranchName('a'.repeat(MAIN_BRANCH_LIMITS.maxChars + 1))).toBe(false)
    expect(isValidBranchName('a\u0001b')).toBe(false)
    expect(isValidBranchName('a\u001fb')).toBe(false)
    expect(isValidBranchName('a\u007fb')).toBe(false)
  })

  it('常见合法分支名通过', () => {
    for (const name of ['main', 'develop', 'feature/foo-bar', 'release/v3.4.6']) {
      expect(isValidBranchName(name)).toBe(true)
    }
  })
})
