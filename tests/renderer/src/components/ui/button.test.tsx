import { render, screen } from '@testing-library/react'
import { describe, expect, it } from 'vitest'
import { Button, buttonVariants, type ButtonProps } from '@workbench/client-ui-primitives/button'

describe('Button（shadcn 基座）', () => {
  it('缺省为 default 变体 / default 尺寸', () => {
    render(<Button>确定</Button>)
    const btn = screen.getByRole('button', { name: '确定' })
    expect(btn).toHaveClass('bg-primary', 'h-9')
    expect(btn).toHaveAttribute('data-variant', 'default')
    expect(btn).toHaveAttribute('data-size', 'default')
  })

  it.each([
    ['default', 'bg-primary'],
    ['secondary', 'bg-secondary'],
    ['outline', 'shadow-xs'],
    ['ghost', 'hover:bg-accent'],
    ['ghost-destructive', 'hover:bg-destructive/10'],
    ['quiet', 'bg-muted'],
    ['quiet-destructive', 'bg-destructive/10'],
    ['destructive', 'bg-destructive'],
    ['link', 'underline-offset-4'],
  ] as const)('variant=%s 应用对应主题', (variant, cls) => {
    render(<Button variant={variant}>{variant}</Button>)
    expect(screen.getByRole('button')).toHaveClass(cls)
  })

  /** 去掉 hover: / focus: 这类状态前缀后剩下的类名 */
  const restingClasses = (btn: HTMLElement): string =>
    btn.className
      .split(/\s+/)
      .filter((cls) => !cls.includes(':'))
      .join(' ')

  it('quiet 静止态就有边界：不 hover 也看得出是按钮', () => {
    render(<Button variant="quiet">编辑</Button>)
    const btn = screen.getByRole('button', { name: '编辑' })
    // SPEC-ui-视觉与交互规范.md §12：行内文字操作不许靠 hover 才显形。
    // 暗色下 muted 与 card 的亮度比只有 1.07:1，底色本身看不出来，描边才是可辨识的那层。
    expect(restingClasses(btn)).toContain('border-border')
    expect(restingClasses(btn)).toContain('bg-muted')
    expect(btn).toHaveClass('hover:bg-accent')
  })

  it('quiet-destructive 静止态有危险边界，文字是危险色', () => {
    render(<Button variant="quiet-destructive">删除</Button>)
    const btn = screen.getByRole('button', { name: '删除' })
    expect(restingClasses(btn)).toContain('border-destructive/30')
    expect(restingClasses(btn)).toContain('bg-destructive/10')
    expect(restingClasses(btn)).toContain('text-destructive')
  })

  it('ghost 静止态无底色无描边，图标中性、hover 与激活才出现反馈（§12）', () => {
    render(<Button variant="ghost">图标位</Button>)
    const btn = screen.getByRole('button', { name: '图标位' })
    expect(restingClasses(btn)).not.toMatch(/bg-(muted|accent|primary|secondary|destructive)/)
    expect(restingClasses(btn)).not.toMatch(/(^|\s)border(-|$)/)
    expect(restingClasses(btn)).toContain('text-muted-foreground')
    expect(btn).toHaveClass(
      'hover:bg-accent',
      'hover:text-accent-foreground',
      'aria-expanded:bg-accent',
      'aria-pressed:bg-accent',
    )
  })

  it('ghost-destructive 静止态无底色无描边，危险操作只保留红色图标', () => {
    render(<Button variant="ghost-destructive">删除图标位</Button>)
    const btn = screen.getByRole('button', { name: '删除图标位' })
    expect(restingClasses(btn)).not.toMatch(/bg-(muted|accent|primary|secondary|destructive)/)
    expect(restingClasses(btn)).not.toMatch(/(^|\s)border(-|$)/)
    expect(restingClasses(btn)).toContain('text-destructive')
    expect(btn).toHaveClass('hover:bg-destructive/10', 'hover:text-destructive')
  })

  it.each([
    ['xs', 'h-6'],
    ['sm', 'h-8'],
    ['default', 'h-9'],
    ['lg', 'h-10'],
    ['icon', 'size-9'],
  ] as const)('size=%s 应用对应尺寸', (size, cls) => {
    render(<Button size={size}>{size}</Button>)
    expect(screen.getByRole('button')).toHaveClass(cls)
  })

  it('统一基座：圆角、焦点环与禁用语义始终存在', () => {
    render(<Button>基座</Button>)
    expect(screen.getByRole('button')).toHaveClass(
      'rounded-md',
      'focus-visible:ring-[3px]',
      'disabled:pointer-events-none',
      'disabled:opacity-50',
    )
  })

  it('透传原生属性，外部 className 可参与合并', () => {
    render(
      <Button className="min-w-40" disabled type="submit">
        提交
      </Button>,
    )
    const btn = screen.getByRole('button', { name: '提交' })
    expect(btn).toBeDisabled()
    expect(btn).toHaveAttribute('type', 'submit')
    expect(btn).toHaveClass('min-w-40')
  })

  it('asChild 把按钮外观挂到子元素上', () => {
    render(
      <Button asChild>
        <a href="/target">链接</a>
      </Button>,
    )
    const link = screen.getByRole('link', { name: '链接' })
    expect(link).toHaveAttribute('href', '/target')
    expect(link).toHaveClass('bg-primary', 'h-9')
  })

  it('buttonVariants 可单独取用类名', () => {
    expect(buttonVariants({ variant: 'destructive', size: 'sm' })).toContain('bg-destructive')
    expect(buttonVariants({ variant: 'ghost' })).toContain('hover:bg-accent')
  })

  it('ButtonProps 导出变体与尺寸联合类型', () => {
    const props: ButtonProps = { variant: 'outline', size: 'sm', disabled: true }
    render(<Button {...props}>透传</Button>)
    expect(screen.getByRole('button')).toHaveAttribute('data-variant', 'outline')
  })
})
