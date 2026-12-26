import * as React from 'react'
import { cva, type VariantProps } from 'class-variance-authority'
import { Slot } from 'radix-ui'
import { cn } from '@workbench/client-ui-kit/cn'

const buttonVariants = cva(
  "inline-flex shrink-0 items-center justify-center gap-2 rounded-md text-sm font-medium whitespace-nowrap transition-[color,background-color,border-color,box-shadow,transform] duration-150 outline-none select-none active:scale-[0.98] motion-reduce:transform-none motion-reduce:transition-none focus-visible:border-ring focus-visible:ring-[3px] focus-visible:ring-ring/50 disabled:pointer-events-none disabled:opacity-50 aria-invalid:border-destructive aria-invalid:ring-destructive/20 dark:aria-invalid:ring-destructive/40 [&_svg]:pointer-events-none [&_svg]:shrink-0 [&_svg:not([class*='size-'])]:size-4",
  {
    variants: {
      variant: {
        default:
          'bg-primary bg-linear-to-b from-highlight/15 to-transparent text-primary-foreground hover:from-highlight/25 hover:to-transparent',
        destructive:
          'bg-destructive bg-linear-to-b from-highlight/15 to-transparent text-white hover:bg-destructive/90 focus-visible:ring-destructive/20 dark:bg-destructive/60 dark:focus-visible:ring-destructive/40',
        outline:
          'border border-border bg-card text-foreground shadow-xs hover:bg-accent hover:text-accent-foreground dark:border-input dark:bg-input/30 dark:hover:bg-input/50',
        secondary:
          'border border-border bg-secondary text-secondary-foreground hover:bg-accent hover:text-accent-foreground',
        /**
         * 纯图标按钮：静止态透明、无描边，只有图标本身；hover / 展开 / 选中才出现中性底色。
         * 参考 shadcn/ui 的 ghost、Mantine ActionIcon 的 subtle。
         */
        ghost:
          'text-muted-foreground hover:bg-accent hover:text-accent-foreground active:bg-accent/80 aria-expanded:bg-accent aria-expanded:text-foreground aria-pressed:bg-accent aria-pressed:text-foreground dark:hover:bg-accent/50',
        'ghost-destructive':
          'text-destructive hover:bg-destructive/10 hover:text-destructive active:bg-destructive/15 aria-expanded:bg-destructive/10 aria-expanded:text-destructive dark:hover:bg-destructive/15',
        /**
         * 项目覆盖层：行内文字操作（取消 / 返回这类），纯图标走 ghost。
         *
         * `ghost` 静止态只有文字、没有边界——鼠标不扫过去
         * 就看不出是按钮（RULE-ui.md「可点性（静止态必须看得出是按钮）」）。`quiet` 保留 ghost 的轻量观感，但**静止态
         * 就有边界**：`muted` 底 + 常规描边（暗色下 `muted` 与 `card` 的亮度差很小，光靠底色看不出来，**线**才是可辨识的那一层），hover 再到 `accent`。
         */
        quiet:
          'border border-border bg-muted text-foreground hover:bg-accent hover:text-accent-foreground',
        'quiet-destructive':
          'border border-destructive/30 bg-destructive/10 text-destructive hover:bg-destructive/20 hover:text-destructive',
        link: 'text-primary underline-offset-4 hover:underline',
      },
      size: {
        default: 'h-9 px-4 py-2 has-[>svg]:px-3 [&>svg]:translate-y-px',
        xs: "h-6 gap-1 rounded-md px-2 text-xs has-[>svg]:px-1.5 [&_svg:not([class*='size-'])]:size-3 [&>svg]:translate-y-px",
        sm: 'h-8 gap-1.5 rounded-md px-3 has-[>svg]:px-2.5 [&>svg]:translate-y-px',
        lg: 'h-10 rounded-md px-6 has-[>svg]:px-4 [&>svg]:translate-y-px',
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
