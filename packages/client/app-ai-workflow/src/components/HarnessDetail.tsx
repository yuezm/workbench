import type { ReactElement } from 'react'
import { FormError } from '@workbench/client-ui-kit/form-error'
import { Panel } from '@workbench/client-ui-kit/panel'
import { useKernelViewState } from '@workbench/client-shell/useKernelView'
import { harnessPluginsOf } from '../model/settings-nav'
import { PluginEditor } from './PluginEditor'
import { RuntimeManager } from './RuntimeManager'

interface HarnessDetailProps {
  executorId: string
}

/** 单个执行器插件子页：插件启停/授权/配置与该 executorKey 下的运行时。 */
export function HarnessDetail({ executorId }: HarnessDetailProps): ReactElement {
  const pluginsState = useKernelViewState('plugins.all')
  const plugins = pluginsState.data
  const plugin =
    plugins === undefined
      ? null
      : (harnessPluginsOf(plugins).find((candidate) => candidate.id === executorId) ?? null)

  if (plugin === null) {
    return (
      <div className="flex flex-col gap-4">
        <FormError message={pluginsState.error} />
        <p className="grid place-items-center rounded-xl border border-dashed border-border py-6 text-sm text-faint-foreground">
          {plugins === undefined && pluginsState.error === null
            ? '正在读取插件清单…'
            : `未找到执行器插件「${executorId}」`}
        </p>
      </div>
    )
  }

  return (
    <div className="flex flex-col gap-4">
      <FormError message={pluginsState.error} />
      <Panel className="flex animate-rise flex-col gap-4 p-5">
        <h3 className="text-base font-semibold text-foreground">执行器插件</h3>
        <PluginEditor key={plugin.id} plugin={plugin} layout="page" />
      </Panel>
      <RuntimeManager executorKey={plugin.id} />
    </div>
  )
}
