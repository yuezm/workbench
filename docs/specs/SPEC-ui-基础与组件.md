---
type: spec
status: active
---

# Spec: UI 设计规则 · 基础与组件

> 返回 [SPEC-ui.md](./SPEC-ui.md)；下册见 [SPEC-ui-视觉与交互规范.md](./SPEC-ui-视觉与交互规范.md)。

## 1. 方向与分层

- **基座与分层**：上游基座组件在 `packages/client/ui-primitives/`（`button` / `input` / `textarea` / `label` / `select` /
  `dialog` / `switch` / `tooltip`），调用点用上游复合 API（如
  `Select > SelectTrigger > SelectValue + SelectContent > SelectItem`），不写项目自研扁平封装（如 `options` 数组式 Select）。项目覆盖层组件放
  `packages/client/ui-kit/`。
- **三层定位**：组件 API = 上游 API；主题层只改 token 值；覆盖层承载上游没有、项目必需的语义（见 §4）。
- **双主题**：亮色值写在 `:root, .light`，暗色写在 `.dark`；`<html>` 上的 `light` / `dark` 类切换 token 并激活 `dark:` 变体。用户在界面选「亮色 / 暗色 /
  跟随系统」，偏好存 localStorage `workbench.theme`（不进事实日志）。
- 三条硬取向：层次靠实心底色与描边（不靠模糊）；圆角走小刻度（控件 `rounded-md`、徽标 `rounded-sm`）；正文对比度下限由检查脚本强制，不靠 opacity 压暗。

## 2. 色彩 token（shadcn 基线）

`@theme inline` 把 `--color-*` 映射到下列变量；tsx 只用 token 类名（`bg-card` / `text-foreground` / `border-border`），
不写内置调色板类（`text-red-300` 等）或调色板外 `#rrggbb`。

| Token                                        | 亮色值（`:root, .light`） | 暗色值（`.dark`）        | 用途                                        |
| -------------------------------------------- | ------------------------- | ------------------------ | ------------------------------------------- |
| `--background`                               | `#f5f5f7`                 | `#0a0a0c`                | 窗口底色、顶栏                              |
| `--foreground`                               | `#17171a`                 | `#f4f4f6`                | 主文字、标题、输入值                        |
| `--card` / `--card-foreground`               | `#ffffff` / `#17171a`     | `#121214` / `#f4f4f6`    | 面板、看板列、弹窗                          |
| `--popover` / `--popover-foreground`         | `#ffffff` / `#17171a`     | `#121214` / `#f4f4f6`    | 下拉与菜单浮层                              |
| `--primary` / `--primary-foreground`         | `#4f46e5` / `#ffffff`     | `#4f46e5` / `#ffffff`    | 主按钮底与主色文字（白字对比度 6.3:1）      |
| `--secondary` / `--secondary-foreground`     | `#eeeef2` / `#17171a`     | `#19191d` / `#f4f4f6`    | 次要按钮                                    |
| `--muted` / `--muted-foreground`             | `#f1f1f4` / `#43434d`     | `#19191d` / `#c7c7d0`    | 说明文字（亮 card 对比度 9.8:1，暗 11.1:1） |
| `--accent` / `--accent-foreground`           | `#e9e9ee` / `#17171a`     | `#232329` / `#f4f4f6`    | 悬停、选中行、分段当前项                    |
| `--destructive` / `--destructive-foreground` | `#dc2626` / `#ffffff`     | `#f87171` / `#ffffff`    | 危险操作与失败提示                          |
| `--border` / `--input`                       | `black/10%` / `black/16%` | `white/8%` / `white/16%` | 常规描边 / 输入与悬停描边                   |
| `--ring`                                     | `#6366f1`                 | `#6366f1`                | 焦点环                                      |

- `--primary` 用于填充与边框（`bg-` / `border-` / `ring-`），暗底上的强调**文字与图标**用 `--brand`（见 §3），不要用深靛蓝 `primary` 写暗底小字。
- 主色只给可交互强调（主按钮、当前选中、进行中、进度环），单屏主色面积控制在 10% 以内，不做大面积渐变与光斑。语义色只用成功、信息、危险、警告与上述 token。

## 3. 项目扩展 token（覆盖层）

| Token                | 亮色值    | 暗色值    | 用途与对比度底线（对 `card` / `muted`）   |
| -------------------- | --------- | --------- | ----------------------------------------- |
| `--faint-foreground` | `#6b6b76` | `#8f8f9c` | 占位符、计数等极次要信息（底线 4.5:1）    |
| `--brand`            | `#4338ca` | `#818cf8` | 强调文字与图标 `text-brand`（底线 4.5:1） |
| `--success`          | `#15803d` | `#34d399` | 成功、已完成状态                          |
| `--info`             | `#0369a1` | `#38bdf8` | 信息、等待中状态                          |
| `--warning`          | `#b45309` | `#fbbf24` | 提权记录、提醒                            |

`global.css` 另保留端点色 `--success-deep`（亮 `#047857` / 暗 `#10b981`）与 `--info-deep`（亮 `#075985` / 暗 `#0ea5e9`），当前无组件引用，
不用于常规界面配色。

三级前景与对比度底线（`check:guards` 对 `card` 与 `muted` 两个底色、亮暗两套主题强制计算）：

| 层级                         | 最小对比度 | 适用范围                                     |
| ---------------------------- | ---------- | -------------------------------------------- |
| `foreground`                 | 12:1       | 标题、正文、输入框值、任务描述、运行输出正文 |
| `muted-foreground`           | 8:1        | 字段值、辅助说明、未选中项                   |
| `faint-foreground` / `brand` | 4.5:1      | 占位符与计数 / 强调文字图标                  |

禁止用 `text-foreground/60` 等透明度压暗代替换层级；禁止把正文放进 10px 字号配 `faint-foreground`；输入框底色不叠 `bg-black/*`。

### 阶段类别配色

四类阶段语义只用列头圆点与徽标强调（底色 `/10`–`/15`），不铺满列背景、不给卡片上色：

| `StageKind` | 圆点 / 强调           | 文字                    | 对应内置阶段                   |
| ----------- | --------------------- | ----------------------- | ------------------------------ |
| `pending`   | `bg-muted-foreground` | `text-muted-foreground` | 待办                           |
| `active`    | `bg-brand`            | `text-brand`            | 已阻塞及自定义阶段             |
| `done`      | `bg-success`          | `text-success`          | 已完成                         |
| `closed`    | `bg-destructive`      | `text-muted-foreground` | 已取消（圆点用警示色区分待办） |

看板列头只显示阶段名与类别圆点，不挂类别文案（「未开始」等文案只出现在编辑器徽标上）；类别名不单独作按钮文案。

### 主题偏好与切换

- 三档偏好：亮色 / 暗色 / 跟随系统。跟随系统读 `prefers-color-scheme` 并监听媒体查询变化实时切换。
- 在渲染前调用 `initTheme()` 在 `<html>` 挂 `light` / `dark` 类，首帧不闪。
- 切换入口只在 shell 顶栏右侧的 `ThemeSwitcher`（图标按钮 + hover 浮层三个选项图标），任何 app 侧栏都不放第二份。
- 换主题只切 token，组件不写按主题分支的样式或写死黑白色。

## 4. 组件覆盖层（上游之上）

以下组件保留项目语义（均位于 `ui-kit/`，`Field` 原自研 API 保留自研），不改成上游形态：

- `Field`：带必填红 `*` + sr-only「必填」、`Field error` 错误文案语义（上游 `field` 无此口径），是 §11 的承载组件。
- `Panel`（附 `panelCls` / `badgeCls`）：`card` + 描边的实心面板容器；`Segmented`：分段选择控件。
- `Menu`：锚定按钮 + 分组条目 + 浮层定位的轻量菜单（不走 `dropdown-menu` 子菜单结构）。
- `FormError`：错误条，含 `role="alert"` 与可选 `onDismiss` 关闭按钮。
- `Toast` / `toast()`：轻提示，`role="status"` + `aria-live="polite"`，约 2.4s 自动消失。
- `ErrorBoundary`：渲染层错误兜底。
- `SortHandle`：拖拽排序抓手，聚焦后 ↑ / ↓ 挪一格（到头方向不传回调）。
- `FolderPickerDialog`：文件夹选择弹窗（底座为上游 `Dialog` + `Button`，目录数据由调用方注入，供项目路径与工作目录共用）。

### 上游组件使用要点

- `Button`：`variant` 为 `default` / `secondary` / `outline` / `ghost` / `ghost-destructive` / `quiet` /
  `quiet-destructive` / `destructive` / `link`；`size` 为 `default`（36）/ `xs` / `sm`（32）/ `lg`（40）/ `icon` 系列；
  `asChild` 挂子元素。变体选择规则见视觉规范 §12。
- `Input`（原生透传 `h-9`，`aria-invalid:border-destructive`）、`Textarea`（`min-h-16` + `field-sizing-content`）、
  `Label`（Radix，`htmlFor` 关联）。
- `Select`：`Select` > `SelectTrigger` > `SelectValue` + `SelectContent` > `SelectItem`。
- `Dialog`：`Dialog` > `DialogContent` > `DialogHeader` / `DialogTitle` / `DialogDescription` / `DialogFooter`。
- `Tooltip`：`Tooltip` > `TooltipTrigger`（`asChild`）+ `TooltipContent`；默认延迟 350ms，悬停与聚焦触发；视觉为无边框、`rounded-lg`、
  深色实底（`bg-foreground text-background`，暗色 `dark:bg-accent dark:text-accent-foreground`）+ `shadow-lg` +
  `pointer-events-none`。不用原生 `title` 作提示，禁用按钮由可聚焦的 `span` 包住作触发器。
- `Badge`：只读状态/计数标签，不响应点击，不作按钮用。

### Select 的空值项（Radix 语义）

Radix Select 允许 `value=""` 的选项，但触发器在值为 `''` 时显示 `SelectValue` 的 `placeholder` 文案而非该项自身 label：

- 有空值项时，`placeholder` 必须写成该空值项的 label（如空值项「未设置」→ `placeholder="未设置"`）。
- 无空值项时，`placeholder` 用中性提示（如「请选择」）。
- 触发器没有 `value` / `aria-haspopup` 属性；断言选中态看触发器可见文案，或打开浮层查 `data-state="checked"`。

### Dialog 的模态语义（Radix 语义）

- `DialogContent` 为真模态：打开时背景被 `hideOthers` 标 `aria-hidden` 且 `body` 设 `pointer-events: none`，焦点锁在浮层内、`Esc` 关闭。
- 模态打开时背景不可交互也不在无障碍树里；测试与交互须「先关模态再操作背景」或只断言弹窗内元素（不要用 `hidden: true` 绕过背景隐藏）。测试点击浮层外部用 `pointerEventsCheck: 0` 或
  `fireEvent`。

### Dialog 的尺寸

基座 `DialogContent` 默认类为 `w-full max-w-[calc(100%-2rem)] sm:max-w-lg`，经 `cn()`（tailwind-merge）合并时只合并同一断点前缀：

- 弹窗加宽一律写 `sm:max-w-*`（如 `sm:max-w-3xl`），覆盖 `sm:max-w-lg` 且保留窄窗 `calc(100%-2rem)` 保底；不写裸 `max-w-3xl`（只会顶掉窄窗保底而留下
  `sm:max-w-lg`）。
- 内容可能超出视口高度时必须同时加 `max-h-[85vh] overflow-y-auto`（弹窗 fixed + translate 居中，无 `max-h` 会裁掉上下两端）。表单弹窗最高不超过视口 85%。
