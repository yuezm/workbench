---
type: spec
status: active
---

# Spec: UI 主题 token 与组件覆盖层

> Module id：`ui`。索引见 [CAPABILITY-MAP.md](../architecture/CAPABILITY-MAP.md)。
> 本文件只定主题 token、主题偏好行为与项目覆盖层组件契约（界面 API）。
> 视觉刻度、配色禁令、按钮选型、表单校验与二次确认等编码规则见 [RULE-ui.md](../rules/RULE-ui.md)。
> 机械校验由 `pnpm check:guards`（`scripts/check-ui-rules.mjs`）执行。

## 1. 主题基座与切换

- **包分层**：上游基座组件在 `packages/client/ui-primitives/`（`button` / `input` / `textarea` / `label` / `select` /
  `dialog` / `switch` / `tooltip`），项目覆盖层组件在 `packages/client/ui-kit/`。
- **三层定位**：组件 API = 上游 API；主题层只改 token 值；覆盖层承载上游没有、项目必需的语义（见 §4）。
- **双主题**：亮色值写在 `:root, .light`，暗色写在 `.dark`；`<html>` 上的 `light` / `dark` 类切换 token 并激活 `dark:` 变体。

### 主题偏好与切换

- 三档偏好：亮色 / 暗色 / 跟随系统。跟随系统读 `prefers-color-scheme` 并监听媒体查询变化实时切换；偏好存 localStorage `workbench.theme`（不进事实日志）。
- 在渲染前调用 `initTheme()` 在 `<html>` 挂 `light` / `dark` 类，首帧不闪；切换入口是 shell 顶栏右侧的 `ThemeSwitcher`（图标按钮 + hover 浮层三个选项图标）。

## 2. 色彩 token（shadcn 基线）

`@theme inline` 把 `--color-*` 映射到下列变量；tsx 只用 token 类名与语义色。

<!-- prettier-ignore -->
| Token | 亮色值（`:root, .light`） | 暗色值（`.dark`） | 用途 |
|---|---|---|---|
| `--background` | `#f5f5f7` | `#0a0a0c` | 窗口底色、顶栏 |
| `--foreground` | `#17171a` | `#f4f4f6` | 主文字、标题、输入值 |
| `--card` / `--card-foreground` | `#ffffff` / `#17171a` | `#121214` / `#f4f4f6` | 面板、看板列、弹窗 |
| `--popover` / `--popover-foreground` | `#ffffff` / `#17171a` | `#121214` / `#f4f4f6` | 下拉与菜单浮层 |
| `--primary` / `--primary-foreground` | `#4f46e5` / `#ffffff` | `#4f46e5` / `#ffffff` | 主按钮底与主色文字（白字对比度 6.3:1） |
| `--secondary` / `--secondary-foreground` | `#eeeef2` / `#17171a` | `#19191d` / `#f4f4f6` | 次要按钮 |
| `--muted` / `--muted-foreground` | `#f1f1f4` / `#43434d` | `#19191d` / `#c7c7d0` | 说明文字（亮 card 对比度 9.8:1，暗 11.1:1） |
| `--accent` / `--accent-foreground` | `#e9e9ee` / `#17171a` | `#232329` / `#f4f4f6` | 悬停、选中行、分段当前项 |
| `--destructive` / `--destructive-foreground` | `#dc2626` / `#ffffff` | `#f87171` / `#ffffff` | 危险操作与失败提示 |
| `--border` / `--input` | `black/10%` / `black/16%` | `white/8%` / `white/16%` | 常规描边 / 输入与悬停描边 |
| `--ring` | `#6366f1` | `#6366f1` | 焦点环 |

### 阶段类别配色 token 映射

| `StageKind` | 圆点                  | 文字                    | 对应内置阶段       |
| ----------- | --------------------- | ----------------------- | ------------------ |
| `pending`   | `bg-muted-foreground` | `text-muted-foreground` | 待办               |
| `active`    | `bg-brand`            | `text-brand`            | 已阻塞及自定义阶段 |
| `done`      | `bg-success`          | `text-success`          | 已完成             |
| `closed`    | `bg-destructive`      | `text-muted-foreground` | 已取消             |

## 3. 项目扩展 token（覆盖层）

<!-- prettier-ignore -->
| Token | 亮色值 | 暗色值 | 用途与对比度底线（对 `card` / `muted`） |
|---|---|---|---|
| `--faint-foreground` | `#6b6b76` | `#8f8f9c` | 占位符、计数等极次要信息（底线 4.5:1） |
| `--brand` | `#4338ca` | `#818cf8` | 强调文字与图标 `text-brand`（底线 4.5:1） |
| `--success` | `#15803d` | `#34d399` | 成功、已完成状态 |
| `--info` | `#0369a1` | `#38bdf8` | 信息、等待中状态 |
| `--warning` | `#b45309` | `#fbbf24` | 提权记录、提醒 |

`global.css` 另保留端点色 `--success-deep`（亮 `#047857` / 暗 `#10b981`）与 `--info-deep`（亮 `#075985` / 暗 `#0ea5e9`），当前无组件引用，
不用于常规界面配色。

三级前景与对比度底线（`check:guards` 对 `card` 与 `muted` 两个底色、亮暗两套主题强制计算）：

| 层级                         | 最小对比度 | 适用范围                                     |
| ---------------------------- | ---------- | -------------------------------------------- |
| `foreground`                 | 12:1       | 标题、正文、输入框值、任务描述、运行输出正文 |
| `muted-foreground`           | 8:1        | 字段值、辅助说明、未选中项                   |
| `faint-foreground` / `brand` | 4.5:1      | 占位符与计数 / 强调文字图标                  |

### 主题偏好与切换

- 三档偏好：亮色 / 暗色 / 跟随系统。跟随系统读 `prefers-color-scheme` 并监听媒体查询变化实时切换；偏好存 localStorage `workbench.theme`（不进事实日志）。
- 在渲染前调用 `initTheme()` 在 `<html>` 挂 `light` / `dark` 类，首帧不闪；切换入口是 shell 顶栏右侧的 `ThemeSwitcher`（图标按钮 + hover 浮层三个选项图标）。

## 4. 组件覆盖层（上游之上）

以下组件保留项目语义（均位于 `ui-kit/`，`Field` 原自研 API 保留自研），不改成上游形态：

- `Field`：带必填红 `*` + sr-only「必填」、`Field error` 错误文案语义（上游 `field` 无此口径），承载表单校验展示（规则见 [RULE-ui.md](../rules/RULE-ui.md)）。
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
  `asChild` 挂子元素。变体选择规则见 RULE-ui.md。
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

基座 `DialogContent` 默认类为 `w-full max-w-[calc(100%-2rem)] sm:max-w-lg`（经 `cn()` 合并），
加宽与高度约束写法见 [RULE-ui.md](../rules/RULE-ui.md)。
