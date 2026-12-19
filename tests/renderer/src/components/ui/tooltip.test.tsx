import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it } from 'vitest'
import { Tooltip, TooltipContent, TooltipTrigger } from '@workbench/client-ui-primitives/tooltip'

describe('Tooltip（shadcn 基座）', () => {
  it('悬停触发器后显示无边框提示浮层', async () => {
    const user = userEvent.setup()
    render(
      <Tooltip>
        <TooltipTrigger asChild>
          <button type="button">归档</button>
        </TooltipTrigger>
        <TooltipContent>已归档任务</TooltipContent>
      </Tooltip>,
    )
    const trigger = screen.getByRole('button', { name: '归档' })
    expect(trigger).not.toHaveAttribute('title')

    await user.hover(trigger)
    const tip = await screen.findByRole('tooltip', {}, { timeout: 1500 })
    expect(tip).toHaveTextContent('已归档任务')
    expect(tip).toHaveAttribute('data-slot', 'tooltip-content')
    expect(tip.className).toContain('bg-foreground')
    expect(tip.className).toContain('text-background')
    expect(tip.className).toContain('shadow-lg')
    expect(tip.className).not.toMatch(/(?:^|\s)border(?:\s|-|$)/)
  })
})
