import * as React from 'react'
import { cva, type VariantProps } from 'class-variance-authority'
import { Slot } from 'radix-ui'
import { cn } from '@workbench/client-ui-kit/cn'

/**
 * 基座：shadcn/ui v4 button（new-york-v4 基线）。
 *
 * - 变体：default（主操作）/ secondary（次操作）/ outline / ghost（弱操作）/
 *   destructive / link
 * - 尺寸：default / xs / sm / lg / icon（图标按钮）
 * - `asChild` 让按钮外观挂到任意子元素上（Radix Slot）
 */
const buttonVariants = cva(
  "inline-flex shrink-0 items-center justify-center gap-2 rounded-md text-sm font-medium whitespace-nowrap transition-all outline-none focus-visible:border-ring focus-visible:ring-[3px] focus-visible:ring-ring/50 disabled:pointer-events-none disabled:opacity-50 aria-invalid:border-destructive aria-invalid:ring-destructive/20 dark:aria-invalid:ring-destructive/40 [&_svg]:pointer-events-none [&_svg]:shrink-0 [&_svg:not([class*='size-'])]:size-4",
  {
    variants: {
      variant: {
        default: 'bg-primary text-primary-foreground hover:bg-primary/90',
        destructive:
          'bg-destructive text-white hover:bg-destructive/90 focus-visible:ring-destructive/20 dark:bg-destructive/60 dark:focus-visible:ring-destructive/40',
        outline:
          'border bg-background shadow-xs hover:bg-accent hover:text-accent-foreground dark:border-input dark:bg-input/30 dark:hover:bg-input/50',
        secondary: 'bg-secondary text-secondary-foreground hover:bg-secondary/80',
        ghost: 'hover:bg-accent hover:text-accent-foreground dark:hover:bg-accent/50',
        /**
         * 项目覆盖层：行内文字操作（编辑 / 删除 / 取消 / 展开这类）。
         *
         * 上游 `ghost` 只在 hover 时给底色，静止态与正文一模一样——鼠标不扫过去
         * 就看不出是按钮（SPEC-ui-视觉与交互规范.md §12）。`quiet` 保留 ghost 的轻量观感，但**静止态
         * 就有边界**：`muted` 底 + 常规描边（暗色下 `muted` 与 `card` 的亮度比只有
         * 1.07:1，光靠底色看不出来，**线**才是可辨识的那一层），hover 再到 `accent`。
         */
        quiet:
          'border border-border bg-muted text-foreground hover:bg-accent hover:text-accent-foreground',
        'quiet-destructive':
          'border border-destructive/30 bg-destructive/10 text-destructive hover:bg-destructive/20 hover:text-destructive',
        link: 'text-primary underline-offset-4 hover:underline',
      },
      size: {
        default: 'h-9 px-4 py-2 has-[>svg]:px-3',
        xs: "h-6 gap-1 rounded-md px-2 text-xs has-[>svg]:px-1.5 [&_svg:not([class*='size-'])]:size-3",
        sm: 'h-8 gap-1.5 rounded-md px-3 has-[>svg]:px-2.5',
        lg: 'h-10 rounded-md px-6 has-[>svg]:px-4',
        icon: 'size-9',
        'icon-xs': "size-6 rounded-md [&_svg:not([class*='size-'])]:size-3",
        'icon-sm': 'size-8',
        'icon-lg': 'size-10',
      },
    },
    defaultVariants: {
      variant: 'default',
      size: 'default',
    },
  },
)

function Button({
  className,
  variant = 'default',
  size = 'default',
  asChild = false,
  ...props
}: React.ComponentProps<'button'> &
  VariantProps<typeof buttonVariants> & {
    asChild?: boolean
  }) {
  const Comp = asChild ? Slot.Root : 'button'

  return (
    <Comp
      data-slot="button"
      data-variant={variant}
      data-size={size}
      className={cn(buttonVariants({ variant, size, className }))}
      {...props}
    />
  )
}

export { Button, buttonVariants }
export type ButtonProps = React.ComponentProps<'button'> & VariantProps<typeof buttonVariants>
