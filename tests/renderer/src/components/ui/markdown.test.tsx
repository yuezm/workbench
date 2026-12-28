import { render, screen, within } from '@testing-library/react'
import { describe, expect, it } from 'vitest'
import { Markdown } from '@workbench/client-ui-kit/markdown'

describe('Markdown', () => {
  it('空或只有空白：不渲染容器', () => {
    const { container } = render(<Markdown source={'  \n\n\t'} />)
    expect(container).toBeEmptyDOMElement()
  })

  it('段落保留换行并渲染行内格式：粗体 / 斜体 / 行内代码 / 链接', () => {
    render(
      <Markdown
        source={'第一行\n第二行\n\n前 **加粗** 中 *斜体* 后 `代码` [文档](https://example.com/a)'}
      />,
    )
    expect(screen.getByText(/第一行\s+第二行/)).toBeInTheDocument()
    expect(screen.getByText('加粗').tagName).toBe('STRONG')
    expect(screen.getByText('斜体').tagName).toBe('EM')
    expect(screen.getByText('代码').tagName).toBe('CODE')
    const link = screen.getByRole('link', { name: '文档' })
    expect(link).toHaveAttribute('href', 'https://example.com/a')
    expect(link).toHaveAttribute('target', '_blank')
    expect(link).toHaveAttribute('rel', 'noreferrer noopener')
  })

  it('非 http(s) 链接只保留文字，不生成可点链接', () => {
    render(<Markdown source={'[危险](javascript:alert(1))'} />)
    expect(screen.getByText('危险')).toBeInTheDocument()
    expect(screen.queryByRole('link')).not.toBeInTheDocument()
  })

  it.each([
    ['data:text/html', '[危险](data:text/html)'],
    ['vbscript:msgbox', '[危险](vbscript:msgbox)'],
  ])('危险协议 %s 只保留文字，不生成链接', (_, source) => {
    render(<Markdown source={source} />)
    expect(screen.getByText('危险')).toBeInTheDocument()
    expect(screen.queryByRole('link')).not.toBeInTheDocument()
  })

  it('http(s) 协议大小写不敏感，大写 HTTPS 也可点击', () => {
    render(<Markdown source={'[大写](HTTPS://EXAMPLE.COM/Path)'} />)
    const link = screen.getByRole('link', { name: '大写' })
    expect(link).toHaveAttribute('href', 'HTTPS://EXAMPLE.COM/Path')
  })

  it('内嵌 HTML 按纯文本转义渲染，不生成脚本或图片节点', () => {
    const source = '<script>alert(1)</script>\n\n<img src=x onerror=alert(1)>'
    const { container } = render(<Markdown source={source} />)
    expect(container.querySelector('script')).toBeNull()
    expect(container.querySelector('img')).toBeNull()
    expect(container.textContent).toContain('<script>alert(1)</script>')
    expect(container.textContent).toContain('<img src=x onerror=alert(1)>')
  })

  it('1 到 6 级标题渲染为对应 h 标签，段头统一 14px 并与正文用字重区分', () => {
    const source = Array.from({ length: 6 }, (_, i) => `${'#'.repeat(i + 1)} 标题${i + 1}`).join(
      '\n\n',
    )
    render(<Markdown source={source} />)
    for (let level = 1; level <= 6; level += 1) {
      const heading = screen.getByRole('heading', { level, name: `标题${level}` })
      expect(heading.tagName).toBe(`H${level}`)
      expect(heading).toHaveClass('text-sm')
      expect(heading).toHaveClass(level <= 2 ? 'font-semibold' : 'font-medium')
    }
  })

  it('无序与有序列表各自成列表，列表项内行内格式照常渲染', () => {
    render(<Markdown source={'- 甲 **重点**\n- 乙\n\n1. 一\n2. 二'} />)
    const lists = screen.getAllByRole('list')
    expect(lists).toHaveLength(2)
    expect(lists[0]?.tagName).toBe('UL')
    expect(lists[1]?.tagName).toBe('OL')
    expect(screen.getByText('甲').closest('li')).not.toBeNull()
    expect(screen.getByText('重点').tagName).toBe('STRONG')
    expect(screen.getAllByRole('listitem').map((item) => item.textContent)).toEqual([
      '甲 重点',
      '乙',
      '一',
      '二',
    ])
  })

  it('围栏代码块按原文保留，不把里面的 # 当标题；未闭合围栏照常收尾', () => {
    const { rerender } = render(
      <Markdown source={'```ts\nconst a = 1\n# 不是标题\n```\n\n结尾段落'} />,
    )
    expect(screen.getByText(/const a = 1/).closest('pre')).not.toBeNull()
    expect(screen.queryByRole('heading', { name: '不是标题' })).toBeNull()
    expect(screen.getByText('结尾段落')).toBeInTheDocument()

    rerender(<Markdown source={'```\n未闭合'} />)
    expect(screen.getByText('未闭合').closest('pre')).not.toBeNull()
  })

  it('引用块支持多行，分隔线渲染为 hr', () => {
    const { container } = render(<Markdown source={'> 引用一\n> 引用二\n\n---'} />)
    const quote = container.querySelector('blockquote')
    expect(quote?.textContent).toContain('引用一')
    expect(quote?.textContent).toContain('引用二')
    expect(container.querySelector('hr')).not.toBeNull()
  })

  it('表格支持带首尾竖线与不带竖线两种写法，缺格补空', () => {
    const { rerender, container } = render(
      <Markdown source={'| 列A | 列B |\n| --- | :---: |\n| 值1 | 值2 |\n| 只有一列 |\n\n收尾'} />,
    )
    expect(screen.getByRole('table')).toBeInTheDocument()
    const headers = screen.getAllByRole('columnheader')
    expect(headers.map((cell) => cell.textContent)).toEqual(['列A', '列B'])
    const rows = screen.getAllByRole('row')
    expect(rows).toHaveLength(3)
    expect(
      within(rows[2])
        .getAllByRole('cell')
        .map((cell) => cell.textContent),
    ).toEqual(['只有一列', ''])
    expect(screen.getByText('收尾').closest('p')).not.toBeNull()
    expect(container.querySelector('tbody')).not.toBeNull()

    rerender(<Markdown source={'列A | 列B\n--- | ---\n值1 | 值2'} />)
    expect(screen.getAllByRole('columnheader').map((cell) => cell.textContent)).toEqual([
      '列A',
      '列B',
    ])
    expect(screen.getAllByRole('cell').map((cell) => cell.textContent)).toEqual(['值1', '值2'])
  })

  it('只有表头没有数据行也渲染表格', () => {
    render(<Markdown source={'| 列A | 列B |\n| --- | --- |'} />)
    expect(screen.getByRole('table')).toBeInTheDocument()
    expect(screen.queryByRole('cell')).not.toBeInTheDocument()
  })

  it('含竖线但不是表格的内容按段落渲染', () => {
    const { rerender } = render(<Markdown source={'a | b'} />)
    expect(screen.getByText('a | b').closest('p')).not.toBeNull()

    rerender(<Markdown source={'a | b\n---'} />)
    expect(screen.getByText('a | b').closest('p')).not.toBeNull()

    rerender(<Markdown source={'| a | b |\n| c | d |'} />)
    expect(screen.getByText(/a \| b/).closest('p')).not.toBeNull()
  })

  it('段落遇到空行或块级语法即断开，接下一个块', () => {
    render(<Markdown source={'段落一\n段落二\n\n段落三\n- 列表项\n\n- 另一项'} />)
    const paragraphs = screen.getAllByText(/段落/).map((el) => el.closest('p')?.textContent)
    expect(paragraphs).toEqual(['段落一\n段落二', '段落三'])
    expect(screen.getAllByRole('listitem').map((item) => item.textContent)).toEqual([
      '列表项',
      '另一项',
    ])
  })

  it('没有闭合标记的星号按普通文字渲染', () => {
    render(<Markdown source={'单星号 * 不成对，行内没有闭合'} />)
    expect(screen.getByText('单星号 * 不成对，行内没有闭合')).toBeInTheDocument()
  })

  it('任务清单项不吞字符', () => {
    render(<Markdown source={'- [ ] 待办事项'} />)
    expect(screen.getByRole('listitem').textContent).toBe('[ ] 待办事项')
    expect(screen.queryByRole('link')).not.toBeInTheDocument()
  })

  it.each([
    ['[注释] 说明', '[注释] 说明'],
    ['**未闭合', '**未闭合'],
    ['`未闭合', '`未闭合'],
  ])('普通文本 %s 原样输出', (source, expected) => {
    const { container } = render(<Markdown source={source} />)
    expect(container.textContent).toBe(expected)
    expect(container.querySelector('strong, em, code, a')).toBeNull()
  })

  it('标题里的未闭合星号不丢字符', () => {
    render(<Markdown source={'# * 开头'} />)
    expect(screen.getByRole('heading', { level: 1 }).textContent).toBe('* 开头')
    expect(screen.getByRole('heading', { level: 1 }).querySelector('em')).toBeNull()
  })

  it('未闭合的方括号与空链接参数原样作为文本', () => {
    const { rerender, container } = render(<Markdown source={'[未闭合'} />)
    expect(container.textContent).toBe('[未闭合')

    rerender(<Markdown source={'[a]('} />)
    expect(container.textContent).toBe('[a](')

    rerender(<Markdown source={'[a]()'} />)
    expect(container.textContent).toBe('[a]()')

    rerender(<Markdown source={'[a*b**c**'} />)
    expect(container.textContent).toBe('[a*b**c**')
  })

  it('前一个方括号未构成链接时，后面的链接照常解析', () => {
    const { container } = render(<Markdown source={'[[a] [b](https://example.com)'} />)
    expect(screen.getByRole('link', { name: 'b' })).toHaveAttribute('href', 'https://example.com')
    expect(container.textContent).toBe('[[a] b')
  })

  it('粗体内容含单个星号时保留内部星号，不破坏配对', () => {
    const { container } = render(<Markdown source={'**a*b**'} />)
    expect(container.textContent).toBe('a*b')
    expect(screen.getByText('a*b').tagName).toBe('STRONG')
    expect(container.querySelector('em')).toBeNull()
  })

  it('未闭合的粗体标记与通配符原样输出（字符守恒）', () => {
    const { container } = render(<Markdown source={'**/*.ts'} />)
    expect(container.textContent).toBe('**/*.ts')
    expect(container.querySelector('strong, em')).toBeNull()
  })

  it('超长输入降级为纯文本，不做块级解析', () => {
    const source = `# 标题\n\n${'a'.repeat(100_000)}`
    const { container } = render(<Markdown source={source} />)
    expect(screen.queryByRole('heading')).not.toBeInTheDocument()
    expect(container.textContent).toBe(source)
  })
})
