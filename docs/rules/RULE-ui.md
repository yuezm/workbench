---
type: reference
status: active
---

# UI 视觉与组件编码规则

> 约束写前端组件的人与 agent（界面应该「做成什么样」的实现纪律与覆盖层组件契约）；设计层次、评审标准与
> 迭代方法见 [RULE-ui-design.md](./RULE-ui-design.md)。token 数值以 `global.css` 为准，
> 机检由 `scripts/check/ui-rules.mjs`（`pnpm check:guards`）执行。
> 主题偏好行为见 [SPEC-shell.md](../specs/SPEC-shell.md)；具体页面/弹窗行为见对应 app SPEC（如 `SPEC-ai-workflow-界面.md`）。

## 0. 基座与组件归属

- 视觉基调：macOS 风格、细腻留白、原生控件质感。
- 样式用 Tailwind；**组件基座是 shadcn/ui v4（Radix 底座）**，不另引组件库或自造平行原语。
  唯一例外是阶段画布：可用 `@xyflow/react` 承载卡片摆位、连线与拖线，卡片与控件仍用 shadcn/ui 原语与现有 token
  （画布契约见 [SPEC-ai-workflow-工作流画布.md](../specs/SPEC-ai-workflow-工作流画布.md)）。
- 通用无业务原语放 `packages/client/ui-primitives/`，跨 app 复合组件与主题件放 `packages/client/ui-kit/`；
  看板专属业务组件留在 `packages/client/app-ai-workflow/src/components/`。仓库没有根级 `components/ui/` 目录，不要往里写。

## 1. 圆角刻度

以 `--radius: 0.5rem`（8px，上限 ≤8px，超出报 `radius-too-large`）派生刻度：

| Token         | 值     | 用在哪                                           |
| ------------- | ------ | ------------------------------------------------ |
| `rounded-sm`  | 4.8px  | 徽标、标签、计数、键帽、小方块                   |
| `rounded-md`  | 6.4px  | 按钮、输入、下拉、图标按钮、分段项               |
| `rounded-lg`  | 8px    | 分段容器、工具条、代码块、消息气泡、小卡片、弹窗 |
| `rounded-xl`  | 11.2px | 面板、卡片、看板列、列表块                       |
| `rounded-2xl` | 14.4px | 仅页面级容器，默认不用                           |

禁止 `rounded-3xl` / `rounded-4xl`（`radius-out-of-scale`）与任意值 `rounded-[Npx]`（硬编码圆角由守卫拦截）；矩形块禁
`rounded-full`（胶囊按钮/标签）。`rounded-full` 只用于圆点（`size-*`）、开关滑块与 1px 线段端点。

## 2. 质感

- 不使用 `backdrop-blur`（守卫 `heavy-glass` 拦截）；`DialogOverlay` 用实心半透明遮罩 `bg-black/50`。
- 阴影只给浮层与弹窗（下拉、modal、Tooltip）；平面卡片用描边分层，不加投影。
- 禁用大面积模糊光斑；允许克制的线性渐变与内高光（主按钮顶部微高光、面板顶部极淡 sheen、画布微明暗过渡），
  不铺大面积彩色渐变背景；品牌标记用主色实底方块（可叠顶部微高光）。
- 动效克制：颜色/位移过渡 150–300ms；允许悬停微抬升（≤2px）与按压缩放（≥0.98），入场用 `animate-rise` /
  `animate-fade-in`，进度扫光用 `animate-sheen`；必须尊重 `motion-reduce`。
- 层次靠实心底色与描边（不靠模糊）；圆角走小刻度（控件 `rounded-md`、徽标 `rounded-sm`）；正文对比度由检查脚本强制，不靠 opacity 压暗。
- 一层容器只留一道边框：外层 `Panel` / 卡片已有边框时，内部列表行用 `divide-y divide-border/70` 分隔，内部小节用分隔线或
  `bg-muted/*` 内嵌底区分，不再套第二圈整框；组内条目卡（如看板任务卡）才各自带边框。
- 暗色主题保持可辨认的层级差：画布 → 侧栏 → 卡片 → 悬浮层逐级提亮，暗色边框对比高于亮色描边（约 11% 白）；
  看板列等二级底用 `bg-muted/60` 级别的可感知底色，不叠与画布几乎同值的淡色层。

## 3. 字阶与控件尺寸

沿用 Tailwind 原生档位名并在 `global.css` 定义紧凑的偶数字阶，保证上游组件的 `text-sm` / `text-xs` 与本项目同号。
字阶同时用字号与字重分层：跨层级靠字号，同字号内靠字重（400 正文与元信息 / 500 操作与标签 / 600 标题）。

<!-- prettier-ignore -->
| 角色 | 类名 | 字号 / 行高 | 字重 | 用在哪 |
|---|---|---|---|---|
| 页面标题 | `text-lg` | 18 / 26 | `font-semibold` | 每页顶部唯一标题 |
| 标题 | `text-base` | 16 / 22 | `font-semibold` | 详情页、弹窗、面板、卡片、区块与右栏各节标题 |
| 条目 / 内容标题 | `text-sm` | 14 / 20 | `font-semibold` | 卡片条目、任务卡、任务说明内 Markdown `h1`/`h2` |
| 正文 / 操作 | `text-sm` | 14 / 20 | 正文常规；操作与字段标签 `font-medium` | 描述、活动流、输入值、错误条、按钮、可点行、表单标签 |
| 元信息 / 徽标 | `text-xs` | 12 / 16 | 常规；分组小标题 `font-medium` | 时间戳、计数、状态标签、字段提示与错误 |

- 字号只取偶数刻度（12 / 14 / 16 / 18），字重只用 400 / 500 / 600，不引入奇数档或 `font-bold` 及以上。
- 层级自外向内单调不增：页面标题 18 > 标题 16 > 条目/正文 14 > 元信息 12；同区域同类元素用同一组字号字重。
- 16px 标题统一 `font-semibold`，不写 `text-base font-medium`（一档字重差不足以拉开 16px 标题层级）；
  弹窗标题与详情标题同为 16px，页面标题 18 只用于页面级标题。
- 内嵌 Markdown 标题降一档：`h1`/`h2` 为 `text-sm font-semibold`，`h3`–`h6` 为 `text-sm font-medium`，不与卡片标题抢 16px。
- 统计大数字可用 `text-lg font-semibold`（配 `tabular-nums`）作数据强调，仅限非标题的指标值。
- 禁止 `text-[Npx]`、`tracking-wide`、`leading-*` 覆盖；不写 `leading-relaxed`，中文不加字距。
- 移动端 `Input` / `Textarea` 保留 `text-base`（防 iOS 缩放），`md:` 起回到 14px；`Select` 始终 14px。
- 控件高度：`sm` 32 / `default` 36 / `lg` 40；输入框与下拉统一 `h-9`（36）。间距基数 4px，
  列表行纵向内边距 12–16px，面板内边距 12–20px。
- 图标与文字同行时，文字墨迹中心比行盒中心低约 1px：图标加 `translate-y-px` 补正（`Button` 文字尺寸与
  `SelectTrigger` 已内置；自定义行内图标需自带）。纯 icon-only 按钮与多行行首的图标块不加。

## 4. 状态约定

| 状态          | 表达                                                               |
| ------------- | ------------------------------------------------------------------ |
| hover         | `bg-accent` + 描边加强                                             |
| 选中 / 当前   | `bg-accent text-accent-foreground`（侧栏与顶栏一致）               |
| focus-visible | `ring-[3px] ring-ring/50`                                          |
| disabled      | `opacity-50 cursor-not-allowed`，不另改文字色                      |
| 危险          | `text-destructive` / `bg-destructive/10` + `border-destructive/30` |

焦点环是向外画的 3px box-shadow：放在 `overflow` 容器内的控件，容器内边距须 ≥3px，或负外边距补偿（如 `-mx-1 px-1`），避免聚焦环被边缘裁平。

### 色彩与组件书写禁令

- tsx 只用 token 类名（`bg-card` / `text-foreground` / `border-border`），不写内置调色板类（`text-red-300` 等）或调色板外 `#rrggbb`。
- `--primary` 只用于填充与边框（`bg-` / `border-` / `ring-`）；暗底上的强调文字与图标用 `--brand`（`text-brand`），不用深靛蓝 `primary` 写暗底小字。
- 主色只给可交互强调（主按钮、当前选中、进行中、进度环），单屏主色面积控制在 10% 以内；语义色只用成功、信息、危险、警告与基线 token。
- 禁止用 `text-foreground/60` 等透明度压暗代替换层级；禁止把正文放进 10px 字号配 `faint-foreground`；输入框底色不叠 `bg-black/*`。
- 阶段类别强调色只用于阶段徽标与阶段画布列表圆点（徽标底色 `/10`–`/15`），不铺满列背景、不给卡片上色；看板列头只显示阶段名与任务计数。
- 主题切换只切 token：组件不写按主题分支的样式或写死黑白色（切换入口唯一性见 `SPEC-shell.md`）。
- 上游基座组件在 `packages/client/ui-primitives/`：调用点用上游复合 API，不写项目自研扁平封装（如 `options` 数组式 Select）或在上游文件塞项目专属逻辑。
- `DialogContent` 加宽一律写 `sm:max-w-*`（不写裸 `max-w-*` 顶掉窄窗保底）。内容可能超高时，字段区可滚动且头尾不动的弹窗用
  `flex max-h-[85vh] flex-col overflow-hidden`，固定头尾、字段区 `min-h-0 flex-1 overflow-y-auto` 自滚（弹窗根不整体滚动，
  滚动区内聚焦控件留 ≥3px 内边距或 `-mx-1 px-1` 补偿）；其余短弹窗可整体 `max-h-[85vh] overflow-y-auto`。
- 面向用户的文字不直出内部枚举值：枚举经统一显示映射翻译（未知原值原样保留），
  耗时用可读格式（`350 毫秒` / `1.5 秒` / `15 分 06 秒` / `1 小时 05 分`），不摆 `ms` 等原始单位；
  计数为 0 的状态统计不占位（如不显示「运行中 0」）。
- 空态统一结构：图标 + 一句结果标题 + 一句说明 + 主动作（有可创建对象时）；无数据可画图时也给出结果与说明。
- 列表或统计表里的专业术语列头、标签可用带虚线下划线的可聚焦 `span` 作 `Tooltip` 触发器补一句解释；表格数据单元格与信息栏字段标签列不换行，数字列右对齐。
- 可折叠区默认收起时头部仍显示摘要（标题、模式徽标等）；依赖前置条件的菜单项用禁用态并在描述里写明原因（如「先建工作流后可用」）；不可用的主按钮同样给出可见原因。

## 5. 检查方式

机械检查命令 `pnpm check:guards`（经 `gate:edit` / `gate:pre-push` 与 pre-commit 执行），覆盖：
圆角刻度上限与 `rounded-3xl/4xl`、任意值圆角、`backdrop-blur` 玻璃拟态、
调色板外色值与 Tailwind 内置色类（`off-palette-color` / `off-palette-utility`）、前景对比度下限、字阶越界、表单静默校验（`silent-validation-guard`）、
纯文字 `ghost` 按钮（`invisible-text-button`）。

脚本管不到、靠审阅保证的项目：

- 重要文字不落进 `faint-foreground`；按钮、输入、下拉均为 `rounded-md` 无胶囊形。
- 新面板用 `card` 实心底，无新增半透明叠层；主色只在强调位，一屏无第二种彩色；空态、错误态、禁用态用既有 token。
- 正文默认可选（`user-select: text`），只有按钮、标签、菜单项外壳设 `user-select: none`；日志、提示词、回复都能选中复制。
- 长 ID（超过 12 字符，如 UUID）在信息栏内用等宽字体完整单行展示（右栏留足宽度，如任务详情 20rem），不再截成前 8 位；放不下时截断并由 Tooltip 给完整值，同时提供复制按钮。
- 横向滚动溢出提示可用两侧窄边缘渐隐（`bg-linear-to-* from-background to-transparent`，不盖可点控件、不承载文字）；其它区域不用渐变装饰。
- 同一区块同类元素字阶字重一致。

## 6. 可操作性与反例（出现即改）

### 反例清单

- 按钮用 `rounded-xl` / `rounded-full`，卡片用 `rounded-2xl`。
- 输入框 `bg-black/25` 配 `text-foreground/60` 输入值或 `faint-foreground` 之外的低对比输入色。
- 面板叠 `bg-white/[0.02]` + `backdrop-blur-xl` + 大阴影；顶栏或背景铺渐变光斑。
- 组件内写 `#8b7cf7` 或 `text-amber-400` 等调色板外/内置色值。
- 在上游组件文件里塞项目专属逻辑或自造扁平 `options` 封装（项目专属行为走 §4 覆盖层）。

### 可操作性底线

拖拽本身不是唯一排序路径（抓手必须有键盘 ↑ / ↓ 替代）；整行可点的列表行要有可见边界或方向指示；
不用 `disabled` 按钮承载不可点的信息行；不可点列表行不设 hover 底色。
侧栏收起的窄轨仍保留搜索与视图切换入口（只留图标并带可访问名）；收起 / 展开按钮维护 `aria-expanded` 与 `aria-controls`。
命令面板类搜索浮层用单输入框 + `role="listbox"` 分组选项，输入框 `role="combobox"` 用 `aria-activedescendant` 指向当前项，
↑ / ↓ 环绕、Enter 执行、Esc 关闭；无匹配给空态文案，不静默无响应。

## 7. 表单校验与错误反馈

「点了没反应」是缺陷，不是简洁。本节由覆盖层 `Field` 与 `FormError` 承载。

<!-- prettier-ignore -->
| 场景 | 必须怎么做 |
|---|---|
| 必填字段 | `Field required`（红 `*` + sr-only「必填」），不靠禁用按钮表达必填 |
| 空值提交 | `role="alert"` 就地文案 + 焦点移回出错字段；禁静默返回 |
| 字段级错误 | `Field error={...}` 就地展示 |
| 表单 / 命令被拒 | `<FormError message={...} />` 在弹窗内展示，弹窗不关、已填输入不丢 |
| 动作成功 | `toast('已保存…')`（`role="status"`），不用 `FormError` 红条 |
| 页面级错误条 | 只放整体状态：视图读失败（不可关）或跨组件写失败（可关），不放字段可改的错误 |
| 同一错误播报 | 一条错误只挂一处播报；通知组件自身不重复挂错误条 |
| 文本字段 | 提交前 `trim()`，以 trim 后判空 |
| 数字 / JSON 字段 | 非法值给可见错误文案，禁 `Number(x)` 兜底 |
| 禁用按钮 | 必须伴随可见原因（空态提示、前置条件说明或已写明的必填错误） |
| 错误配色 | 只用 `text-destructive` / `border-destructive/30` / `bg-destructive/10` 语义 token |

测试「空值提交」用例必须同时断言：没有发出命令 + 页面出现可见提示。

## 8. 可点性（静止态必须看得出是按钮）

行内文字操作只靠 hover 显形视为缺陷。按钮变体按下表选择：

<!-- prettier-ignore -->
| 变体 | 用在哪 | 静止态 |
|---|---|---|
| `default` | 一屏一个主操作（创建 / 保存 / 发送，含区域主新建图标） | 主色实底 |
| `secondary` | 次操作（与主操作并排） | `secondary` 实底 |
| `outline` | 工具按钮或弹窗底部需描边边界的次操作 | 描边 + 底色 |
| `quiet` | 行内文字操作（取消 / 返回 / 重新扫描） | `muted` 底 + 常规描边，hover 到 `accent` |
| `quiet-destructive` | 行内危险文字操作（删除 / 移除） | `destructive/10` 底 + `destructive/30` 描边 |
| `ghost` | 纯 icon-only 按钮，或自带 `border` 的文字按钮 | 透明无描边，hover / 激活出 `accent` 底 |
| `ghost-destructive` | 纯 icon-only 危险操作 | 透明，仅图标 `destructive`；hover 出 `destructive/10` 底 |
| `link` | 正文里的外链或文档跳转 | 主题色文字 |

规则：

- **文字按钮静止态必须有底色或描边**：`check:guards` 的 `invisible-text-button` 拦截整块 `<Button …>` 中不含 `svg` / `Icon`、
  `size="icon…"` / `border` 的 `ghost` 与 `ghost-destructive`。
- 行内文字操作用 `quiet`（`muted` 底 + 描边、`sm`/`xs` 高度），危险文字用 `quiet-destructive`（不手写
  `className="text-destructive hover:…"`）；`outline` 留给工具条与弹窗底部次操作。
- 可辨识主要来自**描边**：`muted` 与 `card` 在暗/亮下亮度比仅约 1.07/1.13，底色只给体积感，想压暗就调 `--muted` token，不叠 `bg-black/*`。
- 图标按钮不受静止态边界限制：普通 icon-only 统一 `ghost`（危险用 `ghost-destructive`），不套 `quiet`/`secondary`/`quiet-destructive`；区域主新建
  `+` 保留 `default` 主色实底。
- 弹窗底部「取消」用 `quiet`，与 `default` 的「保存 / 创建」分主次。
- 提示用 `Tooltip`（不用原生 `title`）且只给不自明图标写动作短名（如「归档」「停止执行」），不写原因/后果；删除、编辑、新增、关闭、返回、刷新、复制等
  通用图标不设 Tooltip，只留 `aria-label`；禁止给已完整可见的文字或值再挂重复内容的 Tooltip（如来源、状态、时间），只有可能被截断的长值
  （ID、路径、分支）与术语解释才用 Tooltip；禁用按钮要挂 Tooltip 时由可聚焦的 `span` 包住作触发器。
- 状态用只读 `Badge`（跟在名称后，不占行尾操作列），操作才用 `Button`；查看原因另给按钮，徽标不变按钮。

## 9. 不可逆删除的二次确认

- 任何不可撤回的删除动作（设置里的工作区、运行时、智能体、工作流、规则、连接/profile、任务、线程等）在首次点击后必须进入独立二次确认，写明删除对象及不可撤销或连带删除的后果。
- 确认前不 dispatch 删除命令、不调删除接口；取消只关闭确认，不执行任何动作。删除失败原因在弹窗或页面就地展示。
- 二次确认用覆盖层 `ConfirmDialog`（上游 `Dialog` + `Button`），确认按钮只调 `onConfirm`，删除命令由调用方在回调里发起。

## 10. 覆盖层组件契约

以下组件位于 `packages/client/ui-kit/`，承载上游没有的项目语义，保留自研 API、不改成上游形态；上游原语在 `packages/client/ui-primitives/`：

- `Field` / `FormError` / `Toast`（`toast()`）：用法见 §7。`FormError` 为 `role="alert"`，传 `onDismiss` 才显示关闭按钮；
  `toast()` 在常驻容器上以 `role="status"` + `aria-live="polite"` 播报，约 2.4s 自动消失。
- `SortHandle`：拖拽排序抓手，聚焦后 ↑ / ↓ 挪一格（到头方向不传回调），保证排序有键盘路径（底线见 §6）。
- `ConfirmDialog`：二次确认弹窗，契约见 §9。
- `FolderPickerDialog`：文件夹选择弹窗（上游 `Dialog` + `Button`），目录数据由调用方注入，供项目路径与工作目录共用。
- `Panel`（附 `panelCls` / `badgeCls`）：`card` 底 + 描边的面板容器；`Segmented`：分段选择控件；
  `Menu`：锚定按钮 + 分组条目的轻量菜单（条目或触发器可 `disabled`，禁用条目保留展示但不触发、不收起）。
- `ErrorBoundary`：渲染层错误兜底；`Badge`：只读状态/计数标签（使用边界见 §8）。

上游组件仅保留从类型看不出的一条坑（Radix `Select` 空值项）：

- 有 `value=""` 空值项时，触发器显示 `placeholder` 而非该项 label，故 `placeholder` 必须写成空值项的 label（如「未设置」）；无空值项时用中性提示（如「请选择」）。
