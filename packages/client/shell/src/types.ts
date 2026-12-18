import type { ComponentType } from 'react'

export interface AppIconProps {
  /** 图标尺寸，单位像素；缺省由图标组件决定。 */
  size?: number
}

export interface AppPlugin {
  /** kebab-case 的唯一 id。 */
  id: string
  name: string
  icon: ComponentType<AppIconProps>
  component: ComponentType
  /** 可发事件类型（如 `<appId>.<event>`）；未声明则不能发 `app.event`。 */
  events?: readonly string[]
}
