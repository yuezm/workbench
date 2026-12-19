import { useState, type ReactElement } from 'react'
import type { ConfigField, PluginKind } from '@workbench/protocol/manifest'
import type { PluginStatus, PluginView } from '@workbench/protocol/plugins'
import { Button } from '@workbench/client-ui-primitives/button'
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
} from '@workbench/client-ui-primitives/dialog'
import { Field } from '@workbench/client-ui-kit/field'
import { FormError } from '@workbench/client-ui-kit/form-error'
import { Input } from '@workbench/client-ui-primitives/input'
import { badgeCls, panelCls } from '@workbench/client-ui-kit/panel'
import { Switch } from '@workbench/client-ui-primitives/switch'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@workbench/client-ui-primitives/select'
import { cn } from '@workbench/client-ui-kit/cn'
import { getKernelStore } from '@workbench/client-kernel-store'
import { useKernelView, useKernelViewState } from '@workbench/client-shell/useKernelView'
import { FeishuConnections } from './FeishuConnections'
import { EditIcon } from './icons'

const errMsg = (e: unknown): string => (e instanceof Error ? e.message : String(e))

const EMPTY_PLUGINS: PluginView[] = []

const STATUS_LABELS: Record<PluginStatus, string> = {
  ready: '可用',
  disabled: '已停用',
  unauthorized: '未授权',
  error: '异常',
  manifest_error: '清单不合法',
}

const STATUS_TONES: Record<PluginStatus, string> = {
  ready: 'text-success',
  disabled: 'text-faint-foreground',
  unauthorized: 'text-warning',
  error: 'text-destructive',
  manifest_error: 'text-destructive',
}

const KIND_LABELS: Record<PluginKind, string> = {
  source: '来源',
  executor: '执行器',
  channel: '通道',
  app: '应用',
}

interface ConfigDraft {
  text: Record<string, string>
  flags: Record<string, boolean>
}

function initialConfig(plugin: PluginView): ConfigDraft {
  const draft: ConfigDraft = { text: {}, flags: {} }
  for (const field of plugin.configFields) {
    const current = plugin.config[field.key]
    if (field.type === 'boolean') {
      draft.flags[field.key] = current === true
      continue
    }
    if (field.type === 'secret') continue
    const raw = current ?? field.default
    draft.text[field.key] = raw === undefined ? '' : String(raw)
  }
  return draft
}

/** 非空却不是数字要报错，不能静默回落缺省让输入消失 */
export function numberFieldError(raw: string): string | null {
  const text = raw.trim()
  if (text === '' || Number.isFinite(Number(text))) return null
  return '必须是数字，留空用缺省值'
}

/** 缺省字段按空值处理不算非法；逐字段校验便于单测覆盖 */
export function numberFieldErrors(
  fields: ConfigField[],
  text: Record<string, string>,
): Record<string, string> {
  const invalid: Record<string, string> = {}
  for (const field of fields) {
    if (field.type !== 'number') continue
    const message = numberFieldError(text[field.key] ?? '')
    if (message !== null) invalid[field.key] = message
  }
  return invalid
}

export interface ConfigChoice {
  value: string
  label: string
}

/** 下拉候选取值：失效旧值保留说明项；旧配置存名字时仍按 id 匹配 */
export function choicesOf(
  field: ConfigField,
  current: string,
  agents: readonly { id: string; name: string }[],
): { choices: ConfigChoice[]; selected: string } {
  if (field.type !== 'select') return { choices: [], selected: '' }
  if (field.optionsFrom !== 'agents') {
    const choices = (field.options ?? []).map((option) => ({ value: option, label: option }))
    const known = choices.some((choice) => choice.value === current)
    return { choices, selected: known ? current : '' }
  }
  const choices = agents.map((agent) => ({ value: agent.id, label: agent.name }))
  if (current === '') return { choices, selected: '' }
  if (choices.some((choice) => choice.value === current)) return { choices, selected: current }
  const byName = agents.find((agent) => agent.name === current)
  if (byName !== undefined) return { choices, selected: byName.id }
  return {
    choices: [{ value: current, label: `${current}（找不到对应智能体）` }, ...choices],
    selected: current,
  }
}

function PluginIcon(): ReactElement {
  return (
    <svg
      width="14"
      height="14"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={1.8}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <path d="M9 3v4M15 3v4M7 7h10v4a5 5 0 0 1-10 0zM12 16v5" />
    </svg>
  )
}

function PluginSwitch({
  plugin,
  disabled,
  onToggle,
}: {
  plugin: PluginView
  disabled: boolean
  onToggle: () => void
}): ReactElement {
  return (
    <Switch
      aria-label={`启用插件 ${plugin.name}`}
      className="mt-0.5"
      checked={plugin.enabled}
      disabled={disabled}
      onCheckedChange={onToggle}
    />
  )
}

function PluginMeta({ plugin }: { plugin: PluginView }): ReactElement {
  return (
    <div className="flex flex-wrap items-center gap-2">
      <span className="truncate text-sm font-medium text-foreground">{plugin.name}</span>
      <span className={cn('rounded-sm px-1.5 py-0.5 text-xs', STATUS_TONES[plugin.status])}>
        {STATUS_LABELS[plugin.status]}
      </span>
      <span className="rounded-sm bg-accent px-1.5 py-0.5 text-xs text-faint-foreground">
        {plugin.builtin ? '内置' : '外部'}
      </span>
      <span className="text-xs text-faint-foreground">
        {KIND_LABELS[plugin.kind]} · v{plugin.version}
      </span>
    </div>
  )
}

function PluginSummaryRow({
  plugin,
  busy,
  onToggle,
  onEdit,
}: {
  plugin: PluginView
  busy: boolean
  onToggle: () => void
  onEdit: () => void
}): ReactElement {
  return (
    <li className="flex items-center gap-3 px-4 py-3 transition-colors hover:bg-accent">
      <span className="grid size-7 shrink-0 place-items-center rounded-md bg-accent text-muted-foreground">
        <PluginIcon />
      </span>

      <span className="flex min-w-0 flex-1 flex-col gap-1">
        <PluginMeta plugin={plugin} />
        {plugin.description !== '' && (
          <span className="truncate text-xs text-faint-foreground">{plugin.description}</span>
        )}
      </span>

      <Button
        type="button"
        variant="quiet"
        size="icon-sm"
        aria-label={`编辑插件 ${plugin.name}`}
        onClick={onEdit}
      >
        <EditIcon className="size-3.5" />
      </Button>

      <PluginSwitch plugin={plugin} disabled={busy} onToggle={onToggle} />
    </li>
  )
}

function PluginDialog({
  plugin,
  onClose,
}: {
  plugin: PluginView
  onClose: () => void
}): ReactElement {
  const [granted, setGranted] = useState<string[]>(() => [...plugin.granted])
  const [config, setConfig] = useState<ConfigDraft>(() => initialConfig(plugin))
  /** 「高级」默认收起：只有改坏了才需要动的项不该和常用项平铺在一起 */
  const [showAdvanced, setShowAdvanced] = useState(false)
  const [secrets, setSecrets] = useState<Record<string, string>>({})
  const [busy, setBusy] = useState(false)
  const [actionError, setActionError] = useState<string | null>(null)
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({})

  const declared = plugin.declared
  const grantedSet = new Set(granted)
  const secretKeys = new Set(plugin.secretKeys)
  /** 高级字段默认收起；校验与保存仍覆盖全部字段，收起不等于丢弃 */
  const fields = plugin.configFields
  const commonFields = fields.filter((field) => field.advanced !== true)
  const advancedFields = fields.filter((field) => field.advanced === true)
  const agents = useKernelView('agents.all') ?? []

  const run = (command: () => Promise<unknown>, after?: () => void): void => {
    setBusy(true)
    setActionError(null)
    void (async () => {
      try {
        await command()
        after?.()
      } catch (e) {
        setActionError(errMsg(e))
      } finally {
        setBusy(false)
      }
    })()
  }

  const toggleEnabled = (): void => {
    run(() =>
      getKernelStore().dispatch({
        type: 'plugin.set',
        commandId: '',
        pluginId: plugin.id,
        enabled: !plugin.enabled,
      }),
    )
  }

  const toggleGranted = (capability: string, checked: boolean): void => {
    setGranted((current) =>
      checked ? [...current, capability] : current.filter((item) => item !== capability),
    )
  }

  const setText = (key: string, value: string): void => {
    setConfig((current) => ({ ...current, text: { ...current.text, [key]: value } }))
    // 改了就不再挂着旧的校验红字
    setFieldErrors((current) => {
      const next = { ...current }
      delete next[key]
      return next
    })
  }

  const setFlag = (key: string, value: boolean): void => {
    setConfig((current) => ({ ...current, flags: { ...current.flags, [key]: value } }))
  }

  /** 草稿转标量时空字符串通常不写入；下拉例外，选回未设置须显式写空以免旧值残留 */
  const configPatch = (): Record<string, string | number | boolean> => {
    const patch: Record<string, string | number | boolean> = {}
    for (const field of fields) {
      if (field.type === 'boolean') {
        patch[field.key] = config.flags[field.key] === true
        continue
      }
      if (field.type === 'secret') continue
      const text = config.text[field.key]
      if (field.type === 'select') {
        patch[field.key] = text
        continue
      }
      if (text.trim() === '') continue
      patch[field.key] = field.type === 'number' ? Number(text) : text
    }
    return patch
  }

  const save = (): void => {
    // 先校验再提交：非法数字不落到内核，也不悄悄回落到缺省值
    const invalid = numberFieldErrors(fields, config.text)
    setFieldErrors(invalid)
    if (Object.keys(invalid).length > 0) {
      setActionError(null)
      return
    }
    run(async () => {
      const hasSecrets = Object.keys(secrets).length > 0
      await getKernelStore().dispatch({
        type: 'plugin.set',
        commandId: '',
        pluginId: plugin.id,
        enabled: plugin.enabled,
        granted: declared.filter((capability) => grantedSet.has(capability)),
        config: configPatch(),
        ...(hasSecrets ? { secrets } : {}),
      })
      setSecrets({})
    }, onClose)
  }

  const renderControl = (field: ConfigField): ReactElement => {
    const name = `${plugin.name} ${field.label}`
    if (field.type === 'boolean') {
      return (
        <Field key={field.key} label={field.label} className="min-w-0">
          <div className="flex h-9 items-center gap-2 rounded-lg border border-border bg-muted px-3 text-sm text-foreground">
            <input
              type="checkbox"
              aria-label={name}
              className="size-4 accent-[var(--ring)]"
              checked={config.flags[field.key] === true}
              onChange={(e) => setFlag(field.key, e.target.checked)}
            />
            <span className="text-xs text-faint-foreground">
              {config.flags[field.key] === true ? '开启' : '关闭'}
            </span>
          </div>
        </Field>
      )
    }
    if (field.type === 'select') {
      const { choices, selected } = choicesOf(field, config.text[field.key], agents)
      const empty = field.optionsFrom === 'agents' ? '不指定智能体（只发卡）' : '未设置'
      const hint =
        field.optionsFrom === 'agents' && agents.length === 0
          ? '还没有智能体，先到「智能体」页新建'
          : field.help
      return (
        <Field key={field.key} label={field.label} className="min-w-0" hint={hint}>
          <Select value={selected} onValueChange={(next) => setText(field.key, next)}>
            <SelectTrigger aria-label={name} className="w-full">
              <SelectValue placeholder={empty} />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="">{empty}</SelectItem>
              {choices.map((choice) => (
                <SelectItem key={choice.value} value={choice.value}>
                  {choice.label}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </Field>
      )
    }
    if (field.type === 'secret') {
      const written = secretKeys.has(field.key)
      return (
        <Field key={field.key} label={field.label} className="min-w-0">
          <Input
            type="password"
            aria-label={name}
            autoComplete="new-password"
            placeholder={written ? '已设置，留空不修改' : '未设置'}
            value={secrets[field.key] ?? ''}
            onChange={(e) => {
              const value = e.target.value
              setSecrets((current) => {
                if (value !== '') return { ...current, [field.key]: value }
                const next = { ...current }
                delete next[field.key]
                return next
              })
            }}
          />
          {written && <span className="text-xs text-success">已设置</span>}
        </Field>
      )
    }
    return (
      <Field
        key={field.key}
        label={field.label}
        className="min-w-0"
        // 数字用文本输入：number 控件会把非法输入静默清空，用户看不到原因
        hint={field.type === 'number' ? (field.help ?? '只填数字；留空用缺省值') : field.help}
        error={fieldErrors[field.key]}
      >
        <Input
          type="text"
          inputMode={field.type === 'number' ? 'numeric' : undefined}
          aria-label={name}
          value={config.text[field.key]}
          onChange={(e) => setText(field.key, e.target.value)}
        />
      </Field>
    )
  }

  return (
    <Dialog
      open
      onOpenChange={() => {
        // Radix 受控弹窗无 Trigger：dismiss 只会发 false，故直接收口
        onClose()
      }}
    >
      <DialogContent className="flex max-h-[85vh] flex-col gap-4 sm:max-w-2xl">
        <DialogHeader className="shrink-0">
          <DialogTitle>编辑插件</DialogTitle>
        </DialogHeader>

        {/* 不用 form 包裹：飞书连接弹窗经 portal 挂载，React 合成 submit 事件仍会沿组件树冒泡到外层 */}
        <div className="flex min-h-0 flex-1 flex-col gap-4">
          {/* 水平内边距给焦点环留位：ring 向外绘制，滚动容器按 padding box 裁剪，否则左环被裁 */}
          <div className="-mx-1 flex min-h-0 flex-1 flex-col gap-4 overflow-y-auto px-1">
            <div className="flex items-start gap-3">
              <span className="mt-0.5 grid size-7 shrink-0 place-items-center rounded-md bg-accent text-muted-foreground">
                <PluginIcon />
              </span>
              <div className="flex min-w-0 flex-1 flex-col gap-1">
                <PluginMeta plugin={plugin} />
                {plugin.description !== '' && (
                  <p className="text-xs text-faint-foreground">{plugin.description}</p>
                )}
              </div>
              <PluginSwitch plugin={plugin} disabled={busy} onToggle={toggleEnabled} />
            </div>

            <FormError message={plugin.error} />

            <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5">
              <span className="text-xs text-faint-foreground">声明能力</span>
              {declared.length === 0 ? (
                <span className="text-xs text-faint-foreground">无</span>
              ) : (
                declared.map((capability) => (
                  <label
                    key={capability}
                    className="flex items-center gap-1.5 rounded-md bg-muted px-2 py-1 text-xs text-muted-foreground"
                  >
                    <input
                      type="checkbox"
                      aria-label={`${plugin.name} 授权 ${capability}`}
                      className="size-3.5 accent-[var(--ring)]"
                      checked={grantedSet.has(capability)}
                      disabled={busy}
                      onChange={(e) => toggleGranted(capability, e.target.checked)}
                    />
                    <span className="font-mono">{capability}</span>
                  </label>
                ))
              )}
            </div>

            {plugin.status === 'unauthorized' && (
              <p className="text-xs text-faint-foreground">未授权：勾选能力并保存后启动。</p>
            )}

            {plugin.id === 'feishu' && (
              <div className="border-t border-border pt-3">
                <FeishuConnections plugin={plugin} />
              </div>
            )}

            {(commonFields.length > 0 || advancedFields.length > 0) && (
              <div
                className={cn(
                  'flex flex-col gap-3',
                  plugin.id === 'feishu' && 'border-t border-border pt-3',
                )}
              >
                {commonFields.length > 0 && (
                  <div className="grid grid-cols-2 gap-3">{commonFields.map(renderControl)}</div>
                )}

                {advancedFields.length > 0 && (
                  <div className="flex flex-col gap-2">
                    <Button
                      type="button"
                      variant="quiet"
                      size="sm"
                      className="self-start"
                      aria-expanded={showAdvanced}
                      aria-label={`${plugin.name} 高级设置`}
                      onClick={() => setShowAdvanced((cur) => !cur)}
                    >
                      {showAdvanced ? '收起高级' : `高级（${advancedFields.length} 项）`}
                    </Button>
                    {showAdvanced && (
                      <div className="grid grid-cols-2 gap-3">
                        {advancedFields.map(renderControl)}
                      </div>
                    )}
                  </div>
                )}
              </div>
            )}
          </div>

          <FormError message={actionError} />

          <div className="flex shrink-0 flex-wrap items-center justify-end gap-2 border-t border-border pt-3">
            <Button type="button" variant="quiet" size="sm" onClick={onClose}>
              取消
            </Button>
            <Button
              type="button"
              variant="default"
              size="sm"
              aria-label={`保存插件 ${plugin.name}`}
              disabled={busy}
              onClick={save}
            >
              {busy ? '保存中…' : '保存'}
            </Button>
          </div>
        </div>
      </DialogContent>
    </Dialog>
  )
}

export function PluginsManager(): ReactElement {
  const pluginsState = useKernelViewState('plugins.all')
  const plugins = pluginsState.data ?? EMPTY_PLUGINS
  const error = pluginsState.error
  const loading = pluginsState.data === undefined && error === null
  /** 编辑弹窗当前插件 id；插件被移除时弹窗自动关闭 */
  const [selectedId, setSelectedId] = useState<string | null>(null)
  const [toggleError, setToggleError] = useState<string | null>(null)
  const [busyId, setBusyId] = useState<string | null>(null)

  const selected = plugins.find((plugin) => plugin.id === selectedId) ?? null

  const toggle = (plugin: PluginView): void => {
    setBusyId(plugin.id)
    setToggleError(null)
    void (async () => {
      try {
        await getKernelStore().dispatch({
          type: 'plugin.set',
          commandId: '',
          pluginId: plugin.id,
          enabled: !plugin.enabled,
        })
      } catch (e) {
        setToggleError(errMsg(e))
      } finally {
        setBusyId(null)
      }
    })()
  }

  return (
    <div className="flex flex-col gap-3">
      <FormError message={error} />
      {/* 启停失败是写命令的结果：可关掉；读视图错误是持续状态，不给关闭入口 */}
      <FormError message={toggleError} onDismiss={() => setToggleError(null)} />

      <div className="flex flex-wrap items-center gap-2">
        <span className={cn(badgeCls)}>共 {plugins.length} 个</span>
      </div>

      {loading ? (
        <p className="grid place-items-center rounded-xl border border-dashed border-border py-6 text-sm text-faint-foreground">
          正在读取插件清单…
        </p>
      ) : plugins.length === 0 ? (
        <p className="grid place-items-center rounded-xl border border-dashed border-border py-6 text-sm text-faint-foreground">
          未发现插件
        </p>
      ) : (
        <ul className={cn(panelCls, 'divide-y divide-border overflow-hidden')}>
          {plugins.map((plugin) => (
            <PluginSummaryRow
              key={plugin.id}
              plugin={plugin}
              busy={busyId === plugin.id}
              onToggle={() => toggle(plugin)}
              onEdit={() => setSelectedId(plugin.id)}
            />
          ))}
        </ul>
      )}

      {selected !== null && (
        <PluginDialog key={selected.id} plugin={selected} onClose={() => setSelectedId(null)} />
      )}
    </div>
  )
}
