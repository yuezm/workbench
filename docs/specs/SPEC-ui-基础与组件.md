---
type: spec
status: active
---

# Spec: UI 设计规则 · 基础与组件

> 返回 [SPEC-ui.md](./SPEC-ui.md)

## 1. 方向与分层

基线换成 shadcn/ui v4 之后，本项目只做**主题层**与**覆盖层**，不再自造组件结构。

- **组件 API = 上游 API。** `components/ui/` 下的 `button` / `input` / `textarea` / `label` / `select` / `dialog` / `switch`
  是上游 v4 源码，只改 import 路径与 token 引用。调用点用上游复合 API（如 `<Select><SelectTrigger><SelectValue/>…`），不写项目自研的扁平封装。
- **为什么换基座。** 自研的 select / dialog 缺焦点陷阱、缺 `aria-modal`、缺键盘导航，BUG 集中在这些地方；上游是经过验证的实现，AI 辅助开发时也能对上上游文档与 registry。
- **主题层。** 上游 token 语义（`background` / `foreground` / `card` / `popover` / `primary` / `secondary` / `muted` /
  `accent` / `destructive` / `border` / `input` / `ring` / `radius`）原样保留，值由本项目决定。**双主题**：亮色值写在 `:root`（`.light` 同值），
  暗色值写在 `.dark`；`<html>` 上的 `light` / `dark` 类决定用哪一套，同时让组件里的 `dark:` 变体生效。用户在界面里选「亮色 / 暗色 / 跟随系统」，
  偏好存localStorage（`packages/client/ui-kit/src/theme.ts`），渲染层偏好不进工作台事实日志。
- **覆盖层（本文件的重点）。** 上游没有、项目自己需要的部分，见 §4。

方向三条硬取向（不变）：

1. **层次靠底色与描边，不靠模糊。** 四层实心底 + 8%/16% 两档描边。
2. **圆角小一号。** 控件 6px、容器 10px、徽标 4px；胶囊按钮与 16px 卡片圆角不使用。
3. **正文不许暗。** 三级前景的对比度下限写进检查脚本，不能靠调 opacity 或换底色绕过。

## 2. 色彩 token（shadcn 基线）

变量与上游同名，值分两套：**亮色**写在 `:root, .light`，**暗色**写在 `.dark`。语义名与用途两套一致，只有值不同；`@theme inline` 的 `--color-*` 映射两套共用。

### 2.1 暗色主题（`.dark`）

<!-- prettier-ignore -->
| Token | 值 | 用途 | 用途底上的对比度 |
| --- | --- | --- | --- |
| `--background` | `#0a0a0c` | 窗口底色、顶部栏 | — |
| `--foreground` | `#f4f4f6` | 主文字：标题、正文、输入值 | 17.0:1 |
| `--card` | `#121214` | 面板、看板列、侧栏、弹窗 | — |
| `--card-foreground` | `#f4f4f6` | 卡片内文字 | — |
| `--popover` | `#121214` | 下拉、菜单浮层 | — |
| `--popover-foreground` | `#f4f4f6` | 浮层内文字 | — |
| `--primary` | `#4f46e5` | 主按钮底、按下态 | 白字 6.3:1 |
| `--primary-foreground` | `#ffffff` | 主色底上的文字 | — |
| `--secondary` | `#19191d` | 次要按钮底 | — |
| `--secondary-foreground` | `#f4f4f6` | 次要按钮文字 | — |
| `--muted` | `#19191d` | 卡片、输入框、下拉、工具条 | — |
| `--muted-foreground` | `#c7c7d0` | 次要文字：说明、字段值、未选中项 | 11.1:1 |
| `--accent` | `#232329` | 悬停 / 选中行 / 分段当前项 | — |
| `--accent-foreground` | `#f4f4f6` | 强调底上的文字 | — |
| `--destructive` | `#f87171` | 失败、危险操作 | 6.8:1 |
| `--destructive-foreground` | `#ffffff` | 危险底上的文字 | — |
| `--border` | `white/8%` | 常规描边、分隔线 | — |
| `--input` | `white/16%` | 悬停描边、浮层描边、输入控件描边 | — |
| `--ring` | `#6366f1` | 焦点环 | — |

### 2.2 亮色主题（`:root, .light`）

<!-- prettier-ignore -->
| Token | 值 | 用途底上的对比度 |
| --- | --- | --- |
| `--background` | `#f5f5f7` | — |
| `--foreground` | `#17171a` | 17.9:1（card）/ 15.9:1（muted） |
| `--card` | `#ffffff` | — |
| `--card-foreground` | `#17171a` | — |
| `--popover` | `#ffffff` | — |
| `--popover-foreground` | `#17171a` | — |
| `--primary` | `#4f46e5` | 白字 6.3:1 |
| `--primary-foreground` | `#ffffff` | — |
| `--secondary` | `#eeeef2` | — |
| `--secondary-foreground` | `#17171a` | — |
| `--muted` | `#f1f1f4` | — |
| `--muted-foreground` | `#43434d` | 9.8:1（card）/ 8.7:1（muted） |
| `--accent` | `#e9e9ee` | — |
| `--accent-foreground` | `#17171a` | — |
| `--destructive` | `#dc2626` | 白字 4.8:1 |
| `--destructive-foreground` | `#ffffff` | — |
| `--border` | `black/10%` | — |
| `--input` | `black/16%` | — |
| `--ring` | `#6366f1` | — |

规则：

- **只用 token 类名**（`bg-card` / `text-foreground` / `border-border`）；tsx 里出现调色板之外的 `#rrggbb` 会被 `verify:guards` 拦下。
- **主色只给可交互强调**：主按钮、当前选中、进行中、进度环。单屏主色面积控制在 10% 以内，不做大面积渐变与光斑。
- **语义色固定为成功 / 信息 / 危险 / 警告四组**，不新增彩色。

## 3. 项目扩展 token（覆盖层）

上游基线没有三级前景与状态色，本项目补 5 个变量（`global.css` 的 `:root, .light` 与 `.dark` 两套，映射到 `@theme inline` 的 `--color-*`）：

<!-- prettier-ignore -->
| Token | 暗色值（`.dark`） | 亮色值（`:root`） | 用途 | 暗色 card/muted | 亮色 card/muted |
| --- | --- | --- | --- | --- | --- |
| `--faint-foreground` | `#8f8f9c` | `#6b6b76` | 第三级前景：占位符、时间戳、计数 | 5.9:1 / 5.5:1 | 5.3:1 / 4.7:1 |
| `--brand` | `#818cf8` | `#4338ca` | 强调**文字与图标** | 6.3:1 / 5.9:1 | 7.9:1 / 7.0:1 |
| `--success` | `#34d399` | `#15803d` | 成功、已完成 | 9.7:1 / 9.1:1 | 5.0:1 / 4.4:1 |
| `--info` | `#38bdf8` | `#0369a1` | 信息、等待中 | 8.7:1 / 8.2:1 | 5.9:1 / 5.3:1 |
| `--warning` | `#fbbf24` | `#b45309` | 提权记录、提醒 | 11.2:1 / 10.5:1 | 5.0:1 / 4.5:1 |

另有 `--success-deep` / `--info-deep` 两个端点色：暗色 `--success-deep: #10b981` / `--info-deep: #0ea5e9`，亮色 `#047857` /
`#075985`（原番茄钟渐变遗留，番茄钟已下线、当前没有组件在用）。

`--brand` 的存在理由：上游 `primary` 是深靛蓝（`#4f46e5`），在暗底上做**文字**对比度不够（4.5:1），做**填充**够。所以强调文字与图标一律 `text-brand`，`primary` 只用于
`bg-` / `border-` / `ring-`。

### 三级前景与对比度底线

- `foreground`：用户必须读到的东西 —— 标题、正文、**输入框里的值**、任务描述、运行输出正文。
- `muted-foreground`：解释性文字 —— 字段值、辅助说明、未选中项、时间戳。
- `faint-foreground`：装饰性/极次要 —— 占位符、计数、空态提示。

底线（`pnpm verify:guards` 强制，分别对 `card` 与 `muted` 计算）：

<!-- prettier-ignore -->
| 层级 | 最小对比度 |
| --- | --- |
| `foreground` | 12:1 |
| `muted-foreground` | 8:1 |
| `faint-foreground` | 4.5:1 |
| `brand` | 4.5:1 |

禁止：

- 用 `text-foreground/60` 之类的透明度压暗文字来代替换层级 —— 对比度不可预测，也不进检查。
- 把正文放进 10px 字号再配 `faint-foreground`。
- 输入框底色叠 `bg-black/*`。

### 阶段类别配色（M18）

工作流阶段按四类取色（`model/stage-kinds.ts` 的 `STAGE_KIND_META`，纯类名，不改 token）：

<!-- prettier-ignore -->
| 类别（`StageKind`） | 名称 | 圆点 / 强调 | 文字 | 说明 |
| --- | --- | --- | --- | --- |
| `pending` | 未开始 | `bg-muted-foreground` | `text-muted-foreground` | 内置「待办」 |
| `active` | 进行中 | `bg-brand` | `text-brand` | 内置「已阻塞」自己添加的阶段 |
| `done` | 已完成 | `bg-success` | `text-success` | 内置「已完成」 |
| `closed` | 已关闭 | `bg-destructive` | `text-muted-foreground` | 内置「已取消」（圆点用警示色区分于待办） |

- 颜色只出现在列头圆点与徽标底色（`/10`–`/15`），不铺满列背景，也不给卡片上色。
- 看板列头只显示阶段名 + 类别圆点，不挂类别文案（「待办」旁边不写「未开始」）；类别文案只出现在编辑器阶段详情的徽标上。
- 类别名固定用这四组中文，不出现在按钮上（阶段名才是可点对象）。

### 主题偏好（亮 / 暗 / 跟随系统）

- 偏好只有三档：**亮色 / 暗色 / 跟随系统**。存 localStorage 的 `workbench.theme`（渲染层自己的偏好，不进工作台事实日志）。
- 生效主题 = 偏好解析结果：跟随系统时读 `prefers-color-scheme`；用户在系统里改深浅色，窗口开着也要跟着变（媒体查询监听）。
- 落地方式：`<html>` 上挂 `light` / `dark` 类，token 与 `dark:` 变体随之切换。`initTheme()` 在渲染前调用，首帧不闪。
- 入口：`ThemeSwitcher`（图标按钮，hover 弹三个图标：亮色 / 暗色 / 跟随系统）。主题是**全局设置**，固定在 shell 顶部栏右侧，任何 app 都从这里切；app 侧栏里不再放第二份入口。
- 换主题只改 token：组件里不写任何按主题分支的样式。**app 内的颜色一律走 token**，不写死白/黑——写死就会在另一套主题下看不见。

## 4. 组件覆盖层（上游之上）

上游基座之外的**项目自留**组件。它们保留项目需要的语义，不改成上游形态：

### `Field`

- **保留原因**：上游 `field.tsx` 没有必填星号与 sr-only「必填」，也没有 `error` 的 `role="alert"` 语义（§11 硬规则）

### `Panel`

- **保留原因**：上游无对应物；项目面板是 `card` + 描边的实心容器，附 `panelCls` / `badgeCls` 类名导出

### `Menu`

- **保留原因**：上游 `dropdown-menu` 是 Radix 复合结构且有子菜单能力；项目菜单是「锚定按钮 + 分组条目 + 浮层上翻」的另一种形态，行为不同，保留自研

### `Segmented`

- **保留原因**：分段控件，上游无对应物

### `ThemeSwitcher`

- **保留原因**：主题切换器：图标按钮 + hover 浮层（三个图标），上游无对应物

### `FormError`

- **保留原因**：错误条含 `role="alert"` + `onDismiss` 关闭入口，项目多处复用

### `Toast`

- **保留原因**：轻提示：`role="status"` + `aria-live="polite"` + 约 2.4s 自动消失，动作成功 / 知会走它；错误仍走 `FormError`（§11）

### `ErrorBoundary`

- **保留原因**：渲染层兜底，上游无对应物

### `SortHandle`

- **保留原因**：拖拽抓手：拖拽本身不可键盘操作，抓手聚焦后 ↑ / ↓ 挪一格（到头的方向不传回调）。上游无对应物，三个清单共用

### `FolderPickerDialog`

- **保留原因**：文件夹选择器：上游没有文件/目录选择器（浏览器读不到本机文件系统）。底座仍是上游 `Dialog` + `Button`，列目录能力由调用方注入，项目弹窗与智能体工作目录共用

`Field` 是本项目唯一「既在上游目录、又保留自研 API」的组件：它承载 §11 的必填与错误语义，改成上游形态会丢掉这些。

### 组件 API 速查

### `Button`

- **上游形态要点**：`variant`: `default` / `secondary` / `outline` / `ghost` /
  `ghost-destructive` / `quiet` / `quiet-destructive` / `destructive` / `link`；
  `size`: `default` / `xs` / `sm` / `lg` / `icon` 系列；`asChild` 挂到子元素
- `ghost` 是纯图标按钮的默认外观（透明无描边、中性图标、hover / 激活才出中性底色）；`ghost-destructive` 同形态的危险图标变体，口径见视觉规范 §12。

### `Input`

- **上游形态要点**：原生 `input` 透传，`h-9`，非法值走 `aria-invalid:border-destructive`

### `Textarea`

- **上游形态要点**：原生 `textarea` 透传，`min-h-16` + `field-sizing-content`

### `Label`

- **上游形态要点**：Radix `Label`，`htmlFor` 关联控件

### `Select`

- **上游形态要点**：复合：`Select` > `SelectTrigger` > `SelectValue` + `SelectContent` > `SelectItem`

### `Dialog`

- **上游形态要点**：复合：`Dialog` > `DialogContent` > `DialogHeader` / `DialogTitle` / `DialogDescription` / `DialogFooter`

### `Tooltip`

- **上游形态要点**：复合：`Tooltip` > `TooltipTrigger`（`asChild`） + `TooltipContent`；默认延迟 350ms，悬停与聚焦均可触发
- 视觉：无边框、`rounded-lg`、`bg-foreground text-background`
  （暗色 `dark:bg-accent dark:text-accent-foreground`），`shadow-lg`，`pointer-events-none`
- 原生 `title` 不再用于提示；禁用按钮由可聚焦的 `span` 包住按钮作为触发器

### Select 的空值项（Radix 语义，踩过的坑）

上游 Radix（仓内锁 `radix-ui ^1.8.1`）支持 `value=""` 的选项，但 **`value === ''` 时触发器显示的是 `SelectValue` 的 `placeholder` 文案**，
不是那条空值项自身的文案。所以：

- 有空值项时，`placeholder` 必须写成**该空值项的 label**（如空值项是「未设置」，就写 `placeholder="未设置"`），观感才与迁移前逐字一致。
- 无空值项时，`placeholder` 用中性文案（如「请选择」）。
- 旧组件的 `toHaveValue` 断言不成立：上游触发器**没有** `value` 属性，也没有 `aria-haspopup`。断言改成触发器可见文案（`toHaveTextContent`），或打开浮层后断言对应
  option 的 `data-state="checked"` / `aria-selected="true"`。

### Dialog 的模态语义（Radix 语义，踩过的坑）

Radix `DialogContent` 是真模态：打开时 `hideOthers` 把背景整片标 `aria-hidden`，并给 `body` 加 `pointer-events: none`。因此：

- 模态打开时**背景不可交互、也不在无障碍树里**。测试里不要用 `hidden: true` 把背景的可访问性放回去——那等于把 Radix 刚修好的语义退回去。正确做法是「先关模态再操作背景」，或改为断言弹窗内元素。
- jsdom 下 `user.click` 会被 user-event 的可交互性检查拒掉（`pointer-events: none`）。需要点击浮层外部时，用
  `userEvent.setup({ pointerEventsCheck: 0 })` 或 `fireEvent`。
- Radix 拦截 `Tab`（焦点锁在浮层内），`Esc` 才关闭。

### Dialog 的尺寸（Tailwind 变体，踩过的坑）

基座 `DialogContent` 带的是 `w-full max-w-[calc(100%-2rem)] sm:max-w-lg`。`cn()` 用 tailwind-merge 合并，**只合并同一变体**：

- 传裸 `max-w-3xl` → 只会顶掉 `max-w-[calc(100%-2rem)]`，`sm:max-w-lg` 仍在，宽度还是锁在 512px，同时丢掉窄窗保底。
- 传 `sm:max-w-3xl` → 顶掉 `sm:max-w-lg`，窄窗仍受 `calc(100%-2rem)` 约束。

所以**弹窗宽度一律写 `sm:max-w-*`**。内容可能超出视口高度时同时给 `max-h-[85vh] overflow-y-auto`（弹窗是 `fixed` 居中 + translate，没有 `max-h`
会被裁掉上下两端）。
