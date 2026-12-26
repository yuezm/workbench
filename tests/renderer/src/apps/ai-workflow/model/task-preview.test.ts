import { describe, expect, it } from 'vitest'
import { previewText } from '@workbench/client-app-ai-workflow/model/task-preview'

describe('previewText', () => {
  it('去掉标题 / 引用 / 列表 / 代码围栏等行首标记，多行压成一行', () => {
    const source = [
      '## 目标',
      '',
      '- 第一项',
      '1. 第二项',
      '> 引用一句',
      '---',
      '```ts',
      'const a = 1',
      '```',
    ].join('\n')
    expect(previewText(source)).toBe('目标 第一项 第二项 引用一句 const a = 1')
  })

  it('去掉常见行内标记，保留可见文字', () => {
    expect(
      previewText(
        '**加粗** 与 *斜体*、~~删除~~、`code`、[链接](https://example.com)、![图](a.png)',
      ),
    ).toBe('加粗 与 斜体、删除、code、链接、图')
  })

  it('空描述 / 纯空白返回空串；下划线标识符不被当斜体吃掉', () => {
    expect(previewText('')).toBe('')
    expect(previewText('  \n\t \n')).toBe('')
    expect(previewText('snake_case_name 和 __bold__')).toBe('snake_case_name 和 bold')
  })
})
