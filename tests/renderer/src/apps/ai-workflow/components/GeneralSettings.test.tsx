import { render, screen } from '@testing-library/react'
import { describe, expect, it } from 'vitest'
import { GeneralSettings } from '@workbench/client-app-ai-workflow/components/GeneralSettings'

describe('GeneralSettings', () => {
  it('展示空态说明，不放禁用的假开关或表单控件', () => {
    render(<GeneralSettings />)
    expect(screen.getByText('语言、开机启动等通用设置将在后续提供')).toBeInTheDocument()
    expect(screen.queryByRole('switch')).not.toBeInTheDocument()
    expect(screen.queryByRole('checkbox')).not.toBeInTheDocument()
    expect(screen.queryByRole('textbox')).not.toBeInTheDocument()
    expect(screen.queryByRole('combobox')).not.toBeInTheDocument()
    expect(screen.queryAllByRole('button')).toHaveLength(0)
  })
})
