import type { ReactElement } from 'react'
import { Field } from '@workbench/client-ui-kit/field'
import { Input } from '@workbench/client-ui-primitives/input'

export interface WorkflowSettingsPanelProps {
  name: string
  description: string
  nameError?: string
  onNameChange: (value: string) => void
  onDescriptionChange: (value: string) => void
}

/** 未选中阶段时的右侧属性面板：编辑工作流名称与描述；选中阶段后切回阶段设置。 */
export function WorkflowSettingsPanel({
  name,
  description,
  nameError,
  onNameChange,
  onDescriptionChange,
}: WorkflowSettingsPanelProps): ReactElement {
  return (
    <section aria-label="工作流设置" className="flex flex-col gap-3 p-3">
      <h2 className="text-sm font-semibold text-foreground">工作流设置</h2>
      <Field label="名称" required error={nameError}>
        <Input
          aria-label="工作流名称"
          value={name}
          placeholder="工作流名称"
          onChange={(event) => onNameChange(event.target.value)}
          className="bg-card"
        />
      </Field>
      <Field label="描述">
        <Input
          aria-label="工作流描述"
          value={description}
          placeholder="工作流描述"
          onChange={(event) => onDescriptionChange(event.target.value)}
          className="bg-card"
        />
      </Field>
      <p className="text-xs text-faint-foreground">
        点画布空白或按 Esc 回到这里编辑工作流信息；选中阶段卡片显示该阶段设置。
      </p>
    </section>
  )
}
