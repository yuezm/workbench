---
type: spec
status: active
---

# Spec: 代码托管连接器（code-host-connector）

> Module id：`host-code-host`。索引见 [CAPABILITY-MAP.md](../architecture/CAPABILITY-MAP.md)，
> 内核卡片与回执见 [SPEC-kernel-安全与重建.md](./SPEC-kernel-安全与重建.md)，
> 宿主与 HTTP 装配见 [SPEC-host.md](./SPEC-host.md) 与 [SPEC-server.md](./SPEC-server.md)。

## 定位与边界

- 代码托管连接器是宿主内置能力：统一接口提供提交变更、查询 CI 状态、查询合并状态、
  合并与合并护栏五类操作；GitHub 与 GitLab 各一个适配器。不是插件，不是派活目标，不在客户端运行。
- 凭据只在宿主进程内解析与使用，不出宿主；阶段子进程只拿到宿主注入的连接器路由地址、短期令牌与状态/CLI 路径。
- 新增代码托管平台只在宿主加一个适配器，不改内核、卡片与工作流脚本。
- 任务里的智能体与脚本统一经连接器命令行客户端（CLI）调用；脚本阶段调编排命令 `deliver`（代码交付工作流「合代码」
  阶段），或旧检查层（`wait-ci`）与执行层（`do-merge`），不自己拼平台接口。旧仓库提交脚本退役。

## 宿主注入环境变量

宿主为每个领取的阶段运行签发短期令牌，并把下列变量写入 `Turn.env`；智能体/脚本自带同名键一律剔除：

| 变量                            | 内容                                                                  |
| ------------------------------- | --------------------------------------------------------------------- |
| `WORKBENCH_CONNECTOR_URL`       | 连接器服务地址；HTTP 监听成功后才回填，未就绪时不注入                 |
| `WORKBENCH_CONNECTOR_TOKEN`     | 绑定当前任务/阶段/运行/租约的短期令牌，只经 `Authorization` 头传递    |
| `WORKBENCH_CONNECTOR_TASK_ID`   | 当前任务 id（无任务不注入）                                           |
| `WORKBENCH_CONNECTOR_STAGE_ID`  | 当前阶段 id（无阶段不注入）                                           |
| `WORKBENCH_CONNECTOR_STATE_DIR` | 「等CI」与「合代码」跨轮状态目录（宿主数据目录内，按任务/阶段分文件） |
| `WORKBENCH_CONNECTOR_CLI`       | 连接器命令行客户端的绝对路径（智能体/脚本据此调用，不依赖工作目录）   |

- 连接器未装配或签发失败时不注入连接器变量，普通任务照常执行。
- 令牌前缀 `wbc_`，内存态只存摘要、不落盘；同一运行重新签发会作废旧令牌，运行结束（成功/失败/取消）即撤销该运行令牌，
  服务退出撤销全部令牌；重启后旧令牌全部失效。
- 令牌只绑定当前任务、当前阶段、当前运行与工作目录、主分支，不能冒充其他任务；令牌不出现在日志、URL、输出或前端存储。

## HTTP 路由与鉴权边界

五条路由集中在连接器服务：`/api/connector/submit-change`、`/api/connector/ci-status`、`/api/connector/merge-status`、
`/api/connector/merge`、`/api/connector/merge-guard`。请求与应答形状见协议包连接器契约的
`SubmitChangeRequest` / `PrSelector` / `CiStatusResult` / `MergeStatusResult` / `MergeResult` / `MergeGuardResult`
（`platform` 为不透明平台名，由适配器给出）。

- 只接受 `POST`（其它方法 405 `method_not_allowed`）；带 `Origin` 时必须与 `Host` 同源（否则 403 `forbidden_origin`）；
  连接器未装配时 501 `unsupported`。应答信封同主 API：`{ok:true, value}` 或 `{ok:false, error:{code, message}}`。
- 连接器路由只认 `Authorization: Bearer <wbc_ 令牌>`：主 API 口令、`x-workbench-token` 与浏览器 cookie 都不能调用；
  连接器令牌也不能调用主 API 路由（主路由返回 401）。未授权检查先于请求体校验。
- 每次调用由令牌上下文取工作目录，运行 `git remote get-url origin` 解析远端（认 `git@host:path`、`ssh://`、`http(s)://`；
  剔除 `GIT_*` 仓库变量与 `WORKBENCH_*`）；不是仓库或没有 origin 返回 400 `not_a_repo`。
- 平台判定：远端主机为 `github.com` 走 GitHub；为 `gitlab.com` 或与 `CI_SERVER_URL` / `GITLAB_API_URL` 的主机一致走 GitLab；
  其余 501 `unsupported_platform`。
- 路由只透传操作结果；合并护栏的拒绝是正常结果（200 + `decision:'rejected'`），不是 HTTP 错误。

错误码与 HTTP 状态（连接器服务内归一，消息脱敏）：

| 状态 | 错误码                                           | 场景                                  |
| ---- | ------------------------------------------------ | ------------------------------------- |
| 400  | `invalid_request` / `missing_target`             | 入参非法、缺目标分支                  |
| 400  | `same_branch` / `not_a_repo`                     | 源与目标同分支、非仓库                |
| 401  | `unauthorized`                                   | 令牌缺失、无效或已撤销                |
| 404  | `not_found`                                      | 仓库、分支或 PR/MR 不存在，或无权访问 |
| 412  | `missing_credentials`                            | 缺少平台凭据（推送前失败）            |
| 500  | `internal`                                       | 未归类的内部错误                      |
| 501  | `unsupported_platform` / `unsupported_operation` | 平台或操作不支持                      |
| 502  | `push_failed` / `platform_error`                 | 推送失败、平台报错                    |
| 502  | `auth_failed` / `merge_failed`                   | 鉴权失败、合并被平台拒绝              |
| 503  | `rate_limited`                                   | 平台限流（临时错误）                  |
| 504  | `platform_unavailable`                           | 平台不可达或 5xx（临时错误）          |

临时错误只含 `rate_limited` 与 `platform_unavailable`；其余为确定性错误。平台错误体只留短摘录并替换已知凭据为 `***`。

## 凭据解析

- GitHub：`GH_TOKEN` > `GITHUB_TOKEN` > `gh auth token`；都取不到报 `missing_credentials`。API 基址取 `GITHUB_API_URL`，
  缺省 `https://api.github.com`。
- GitLab：只认 `GITLAB_TOKEN`（`api` 权限）；推送分支沿用 git 自身凭据。API 基址取 `GITLAB_API_URL`（完整 v4 基址）>
  `CI_SERVER_URL` + `/api/v4` > `https://<远端主机>/api/v4`。
- 凭据必须在推送之前解析：缺凭据时不推送、不建单，不留半完成状态。解析结果绝不回显已有值。

## 适配器契约

### 提交变更（`submit-change`）

- 入参 `{title, body, head?, target?}`：标题去空白后必填；`head` 缺省取当前分支（分离 HEAD 或非仓库报 `not_a_repo`），
  `target` 缺省取工作区主分支（为空报 `missing_target`）；分支名须为合法 git 分支名形状；`head === target` 报 `same_branch`
  （同分支直推主干不在连接器范围内）。
- 一次调用内完成推送与建单：先 `git push origin refs/heads/<head>:refs/heads/<head>`（失败报 `push_failed`），再查同源分支到
  同目标分支的已打开 PR/MR；没有则创建（`action:'created'`），已有则更新标题与正文（`action:'updated'`），不重复建单。
- 返回 `{action, platform, number, url, head, target}`；平台响应缺编号或链接报 `platform_error`。
- GitHub 用 `POST /repos/<repo>/pulls`（`{title, head, base, body}`）或 `PATCH /repos/<repo>/pulls/<n>`（`{title, body}`）；
  GitLab 用 `POST .../merge_requests`（`{source_branch, target_branch, title, description}`）或
  `PUT .../merge_requests/<iid>`（`{title, description}`）。

### 查询 CI 状态（`ci-status`）

- 入参为 PR 选择参数 `{number?, head?, target?}`：给了编号直接按编号定位；否则按源分支（缺省当前分支）与目标分支
  （缺省工作区主分支）查已打开的 PR/MR，找不到报 `not_found`。返回 `{platform, pr, status, scope, noChecks, headSha, checks}`；
  `pr` 为 `{number, url, headSha, head, target}`，`status` 为 `waiting` / `passed` / `failed` / `timeout`，`checks[]` 每项为
  `{name, url, state: waiting|passed|failed, raw}`（`raw` 是平台原始状态/结论名）。
- GitHub 判定范围：仓库为目标分支配置了必过检查（分支保护 `required_status_checks` 的 `contexts` 或 `checks[].context` 非空）
  时只看必过项（`scope:'required'`）；未配置保护、读不到（404/403/5xx/网络错）或必过清单为空时看 PR head 上的全部检查
  （`scope:'all'`：检查运行 + 提交状态）。必过项按名称匹配全部检查：缺项按等待（`raw:'missing'`），同名多项取最坏
  （失败 > 等待 > 通过）。读保护规则遇 429 或限流报 `rate_limited`，401 报 `auth_failed`。
  - 检查运行未完成按等待（`raw` 为状态名）；完成后 `success` / `neutral` / `skipped` 为通过，其余非空结论为失败（`raw` 为结论名）。
  - 提交状态 `success` 通过、`pending` 等待、其余失败（`raw` 为状态名）。
- GitLab 判定：只看 MR 的 `head_pipeline`（`scope:'all'`，单项检查）；没有流水线时 `status:'waiting'`、`scope:'none'`、
  `noChecks:true`、`checks:[]`。流水线状态 `success` / `skipped` 为通过；`running` / `pending` / `preparing` /
  `waiting_for_resource` 为等待；其余（失败、取消、超时、人工、阻塞等）为失败，状态名留在 `raw`。检查名取流水线 `name`，
  缺省 `流水线 #<id>`，链接取 `web_url`。
- 汇总：检查为空时 `status:'waiting'`、`noChecks:true`、`scope:'none'`；任一失败为 `failed`；任一等待为 `waiting`；否则 `passed`。
  归一结果不直接产出 `timeout`，等待总上限由「等CI」命令判定。
- 平台错误归一：网络失败与 5xx 为 `platform_unavailable`，限流为 `rate_limited`，401/403 为 `auth_failed`，404 为 `not_found`，
  其余非 2xx 为 `platform_error`；响应缺关键字段也报 `platform_error`。

### 查询合并状态（`merge-status`）

- 入参同 PR 选择参数；返回 `{platform, pr, mergeable, reasons, mergeableState}`，`reasons` 为中文可读原因，可合并时为空数组，
  `mergeableState` 为平台原始状态（读不到为 `null`）。
- GitHub：PR 的 `mergeable` 为 `null` 时重取一次，仍为 `null` 报不可合并（平台尚未算出）；`mergeable_state` 为 `draft` /
  `dirty` / `blocked` / `behind` / `unstable` 时不可合并并给出对应原因（草稿、冲突、保护规则拦截、落后目标分支、检查未通过）；
  `mergeable === false` 报平台报告不可合并；否则可合并。
- GitLab：`has_conflicts` 为真给出合并冲突原因；状态取 `detailed_merge_status`，缺省回退 `merge_status`，为空报尚未给出状态；
  状态为 `mergeable` / `can_be_merged` 才可合并，其余按状态表归一出中文原因（冲突、需变基、缺审批、草稿、流水线未过、
  讨论未解决、检查中、不可合并等），表外状态写「平台报告当前不可合并（<状态>）」。

### 合并（`merge`）

- 入参为 PR 选择参数加可选 `headSha`（期望的 head 提交号，给出时随合并请求传给平台做 head 护栏）。
- 使用平台默认 merge commit，不 squash：GitHub `PUT /repos/<repo>/pulls/<n>/merge`，请求体 `{merge_method:'merge', sha?}`；
  GitLab `PUT .../merge_requests/<iid>/merge`，请求体 `{squash:false, should_remove_source_branch:false, sha?}`。
  平台合并失败（GitHub 405/409/422、GitLab 405/406/409/422、响应未进入已合并状态）报 `merge_failed`；鉴权、限流、5xx
  与其他非 2xx 按上一节归一。
- 合并成功后删除源分支：GitHub `DELETE /repos/<repo>/git/refs/heads/<分支>`（分支按 `/` 分段编码），GitLab
  `DELETE .../repository/branches/<编码后的分支>`。源分支为 `main`、`master`、`develop` 或 `release/*` 时不删，只在
  `warnings` 记一条「属于受保护分支，合并后保留不删」；删分支失败不改变已合并结论，只在 `warnings` 记警告（脱敏）。
- 返回 `{platform, merged:true, pr, mergeCommitSha, sourceBranchDeleted, warnings}`；`mergeCommitSha` 平台未返回时为 `null`。

## 合并护栏（`merge-guard`）

`/api/connector/merge-guard` 按令牌绑定的任务取全部卡片，选最近一张确认卡（`key === 'merge'`，按创建时间、id 取最后一张），
依次核对，任一项不满足即返回 `decision:'rejected'`（不调平台合并、不抛 HTTP 错误）：

| 顺序 | 条件                                          | 拒绝码                                              |
| ---- | --------------------------------------------- | --------------------------------------------------- |
| 1    | 任务存在最近一张确认卡                        | `no_confirm_card`                                   |
| 2    | 卡片已作答（`answered` 且选项下标非空）       | `confirm_card_open`                                 |
| 3    | 所选选项文案正是「确认合并（推荐）」          | `confirm_card_not_approved`                         |
| 4    | 卡片正文含 `head 提交：<7–64 位十六进制>`     | `confirm_head_unknown`                              |
| 5    | 能定位仓库与平台适配器                        | `platform_error`                                    |
| 6    | 重新查询 CI 成功                              | `ci_error`                                          |
| 7    | CI 通过（`passed`，或无检查仓库的 `waiting`） | `ci_not_passed`                                     |
| 8    | CI 结果的 head 提交号与确认卡一致             | `head_changed`                                      |
| 9    | 重新查询合并状态成功、head 仍一致且可合并     | `platform_error` / `head_changed` / `not_mergeable` |
| 10   | 调平台合并成功（带确认卡 head 提交号）        | `merge_failed`                                      |

- 返回形状：合并成功 `{decision:'merged', platform, pr, prUrl, code:null, reasons:[], detail:null, merge}`；拒绝
  `{decision:'rejected', platform, pr, prUrl, code, reasons:[string], detail, merge:null}`（`platform` / `pr` / `prUrl`
  未知时为 `null`，`prUrl` 优先平台返回，其次从确认卡正文的 `PR/MR 链接：` 解析）。
- 确认卡被拒时仍尽力查一次合并状态以拿到 PR 链接（查询失败退回卡片正文里的链接）。`reasons` 为中文原因列表；`detail` 为
  补充详情（错误码、错误消息或 head 对比）或 `null`。
- 无令牌、非法请求体等仍按上一节错误码返回错误信封。

## 命令行客户端（CLI）

连接器命令行客户端由宿主随构建产物提供，经 `WORKBENCH_CONNECTOR_CLI` 指向；只认宿主注入的 `WORKBENCH_CONNECTOR_URL` 与
`WORKBENCH_CONNECTOR_TOKEN`。输出与错误里出现的令牌、`GH_TOKEN`、`GITHUB_TOKEN`、`GITLAB_TOKEN` 一律替换成 `***`。

- 基础子命令：`submit --title <标题> [--body <正文>] [--target <目标分支>] [--head <源分支>]`、`ci-status`、`merge-status`、
  `merge [--head-sha <提交号>]`；选择参数为 `[--pr <编号>] [--head <源分支>] [--target <目标分支>]`（`--pr` 须为正整数）。
  成功时 stdout 输出单行 JSON（连接器返回的 `value`），退出码 0。
- 脚本编排子命令 `deliver` 见「合代码编排命令（`deliver`）」节；检查层 `wait-ci` 与执行层 `do-merge` 供拆分阶段的
  脚本直接调用，输出见各自小节。
- 无参数、`--help` 或 `-h` 打印帮助并退出 0；未知子命令、非法参数、缺参数取值退出 2 并在 stderr 说明；
  缺连接器环境变量退出 2 并说明缺哪个键；连接器调用失败、无法连接或非 JSON 响应在 stderr 输出
  `连接器调用失败（<code>）：<message>` 并退出 1。

## 「等CI」检查命令（`wait-ci`）

每轮短 run 只做一次判断并把结果写成脚本文本输出；默认参数：复查间隔 2 分钟、首次无检查宽限期 30 秒、总等待上限 60 分钟
（`--max-wait-minutes` 可覆盖，正整数且不超过 10080）。每轮向 `/api/connector/ci-status` 查询当前状态。

- 状态文件：放在 `WORKBENCH_CONNECTOR_STATE_DIR`（未注入时用系统临时目录下的专用子目录），按任务与阶段各一个文件，
  内容 `{headSha, startedAt}`；任务/阶段缺省写 `default`，文件名里的特殊字符替换为 `_`。得出终局结论
  （通过、失败卡、超时卡、确定性错误卡）后清除；写不进去不拦本轮结论（宽限与计时退化为每轮重新起算）。
- 等待：输出一行摘要，再输出 `later` 回执块（`{"later":"<当前时刻 + 复查间隔的 ISO 时间>"}`），退出 0；内核按 `later`
  把脚本 run 重新入队，到点复查，不占并发位、不续接会话。首次与后续复查间隔相同；等待期间 head 提交号变化时重置计时与宽限。
- 无检查（`noChecks`）：宽限期内继续输出 `later`；宽限期满后仍无任何检查，按通过（无 CI）输出成功摘要并结束。
- 通过：输出纯文本摘要（写明必过检查或全部检查、PR/MR 编号链接与 head 提交号），退出 0，阶段走 `done` 出口。
- 失败（`status:'failed'`）：输出失败卡正文与回执块，退出 0，内核挂起等待作答。卡片标题「CI 失败」，无键，四个选项及去向
  固定为：`让智能体重修（推荐）`→去「写代码」、`重跑 CI`→原地重跑、`暂不处理`→原地等待、`放弃`→去「已阻塞」。
  正文分行：`仓库：<platform> PR/MR #<编号> <链接>（head <headSha>）`、`判定范围：必过检查|全部检查`、
  `CI 失败（<N> 项检查未通过）。`（无失败明细时写 `CI 结论为失败。`）、`失败检查：`、逐条 `- <名称>：<raw>（<链接>）`
  （检查名与原始状态超过 80 字符截断加 `…`，无链接写 `（无链接）`）。
- 总等待超时：输出标题「等 CI 超时」的失败卡（选项与去向同上），正文写明已超过总等待上限、仍在等待的检查及链接；
  临时错误到上限转超时卡时正文写最后一次错误。
- 查询错误：限流与平台不可用（含连接失败、非 JSON 响应）按等待继续复查（摘要写明临时错误），到总上限转超时卡；
  其余确定性错误（缺凭据、鉴权失败、不存在、非仓库、平台错误、不支持平台、令牌失效等）直接输出标题「CI 查询失败」的
  失败卡（选项与去向同上），正文分行 `原因：<中文原因>`、`错误码：<code>`、`详情：<message>`，退出 0。

## 「合并」执行命令（`do-merge`）

每轮向 `/api/connector/merge-guard` 发选择参数，按护栏结果输出并退出 0（参数错或缺连接器环境退出 2）：

- 合并成功：输出纯文本摘要（无回执块），阶段走 `done` 出口进入「已完成」：`已合并：<platform> PR/MR #<编号> <链接>`、
  `合并提交：<提交号|未提供>`、`源分支：已删除|未删除`，每条警告一行 `警告：<文本>`。
- 护栏拒绝：先输出 `合并被拒绝（<拒绝码>）：<原因；原因…>`，再输出合并失败卡回执块，退出 0（内核挂起等待作答，
  不自动重排合并）。连接失败、非 JSON 响应或错误信封同样输出合并失败卡（首行 `合并未完成：<原因>`），退出 0。

## 合代码编排命令（`deliver`）

「合代码」脚本阶段调用 `deliver [--pr <编号>] [--head <源分支>] [--target <目标分支>] [--title <标题>] [--body <正文>]`
`[--max-wait-minutes <分钟>]`（`--auto-merge` 为无值开关）。每次运行是一次幂等对账，不保存「第几步」游标，
只通过现有 `submit-change`、`ci-status`、`merge-status`、`merge` 与 `merge-guard` 五个路由推进：

- 状态文件：`WORKBENCH_CONNECTOR_STATE_DIR`（未注入时用系统临时目录 `workbench-deliver`）下按任务与阶段各一个文件，
  内容 `{prNumber, title, headSha, startedAt}`（`prNumber` 与 `title` 在拿到 PR 后保留，等待计时 `headSha`/`startedAt`
  只在 CI 等待中有效，得出通过、确认卡、失败卡或超时后清空计时字段但保留 `prNumber`/`title`；合并成功后删整个文件）。
- 提交变更：未给 `--pr` 且状态文件无 `prNumber` 时调 `submit-change`（标题取 `--title`，缺省取当前 HEAD 提交首行主题，
  再缺省退分支名；正文取 `--body` 缺省空串）；`submit-change` 失败时输出标题「提交 PR/MR 失败」的卡并挂起（选项与去向同
  合并失败卡，第一选项文案为「重试提交（推荐）」）。给了 `--pr` 或已有 `prNumber` 时不重复 `submit`。
- 等 CI：调 `ci-status` 并按 `wait-ci` 同一判定规则（复查间隔、宽限期、`--max-wait-minutes` 上限、head 变化重置计时、
  临时错误与确定性错误归类）执行；等待或未出结论输出 `later` 回执，CI 失败/超时/查询失败输出与 `wait-ci` 相同的
  失败卡（标题、正文与四个选项去向一致），退出码均为 0。
- CI 通过且无 `--auto-merge`：调 `merge-guard`（宿主合并护栏照旧核对最近确认卡、CI、head 与可合并性）。
  - 合并成功：删状态文件，输出与 `do-merge` 相同的成功摘要（无回执块），阶段走 `done` 出口进入「已完成」。
  - 拒绝码为 `no_confirm_card` / `confirm_card_open` / `confirm_card_not_approved` / `confirm_head_unknown` 或
    `head_changed`：再调 `merge-status`；可合并时发确认合并卡（正文带最新 `headSha` 与 PR 链接，任务行取状态里的标题；选项为
    `确认合并（推荐）`、`暂不合并`、`退回修改`，去向依次为 `{"do":"retry"}`、`{"do":"await"}`、`{"do":"goto","stage":"写代码"}`），
    不可合并时改发不可合并卡。
  - 拒绝码为 `ci_not_passed`（护栏内复查 CI 未过）：重新调一次 `ci-status` 交回 CI 判定——CI 失败发 CI 失败卡，仍在等待
    输出 `later`（沿用计时与总上限，防无限等待）。拒绝码为 `not_mergeable`（含护栏报不可合并）与其余拒绝码（含
    `merge_failed`、`ci_error`、`platform_error`）：统一发合并失败卡（与 `do-merge` 相同，原因取护栏返回原因）。
- `--auto-merge`：CI 通过后不调 `merge-guard`，改为调 `merge-status`（不可合并发不可合并卡、`mergeStatus` 报错或临时
  查询失败走 `merge-status` 对应处理；`headSha` 与刚通过的 `ci-status` 不一致则 `later` 重新走 CI 判定），可合并时调
  `merge`（带 `headSha`），成功输出成功摘要，平台合并报错发合并失败卡。
- 不可合并卡：标题与正文同「卡片口径」的不可合并卡，键 `merge-blocked`，选项去向依次为 `{"do":"retry"}`、
  `{"do":"goto","stage":"写代码"}`、`{"do":"await"}`。各 `retry` 均为原地重跑本阶段（即再执行一轮 `deliver`）。
- 连接失败与非 JSON 响应在 `submit`/`merge` 调用处按对应失败卡处理；在 `ci-status` 查询处按临时错误等待处理。
  参数非法或缺连接器环境输出 stderr 并退出 2；正常流程（含发卡、`later`、拒绝）均退出 0，输出与错误一律脱敏。

## 卡片口径

卡片常量由连接器能力提供（连接器模块导出，内核不依赖），连接器与工作流配置共用；
选项文案与去向按 `optionIndex` 平行对应，选项去向的通用契约见
[SPEC-kernel-安全与重建.md](./SPEC-kernel-安全与重建.md)「审批（挂起零消耗）」（本表只列各卡具体去向）。

- 确认合并卡：标题 `确认合并`（带编号时 `确认合并 PR #<n>`），键 `merge`；选项 → 去向：确认合并（推荐）→去「合并」、
  暂不合并→原地等待、退回修改→去「写代码」。
- 不可合并卡：标题 `不可合并`，键 `merge-blocked`；选项 → 去向：重新检查（推荐）→原地重跑、退回写代码→去「写代码」、
  暂不处理→原地等待。
- 合并失败卡：标题 `合并失败`，无键；选项 → 去向：重试合并（推荐）→原地重跑、退回写代码→去「写代码」、原地等待→原地等待。
- CI 失败 / 超时 / 查询失败卡：标题 `CI 失败` / `等 CI 超时` / `CI 查询失败`，无键；选项 → 去向：让智能体重修（推荐）→
  去「写代码」、重跑 CI→原地重跑、暂不处理→原地等待、放弃→去「已阻塞」。
- 确认合并卡正文分行：`任务：`、`方案：`、`影响范围：`、`代码评审结论：`、`验收结论：`、`PR/MR 链接：`、
  `head 提交：<sha>`（给出时）；空字段写 `（未提供）`。确认项文案固定为「确认合并（推荐）」且在第一位。
- 不可合并卡正文分行：`PR/MR 链接：`、`平台可合并状态：`、`不可合并原因：` 与逐条 `- <原因>`（无原因写
  `- 平台未给出具体原因`）。
- 合并失败卡正文分行：`PR/MR 链接：`（未知写 `未提供`）、`失败原因：` 与逐条 `- <原因>`（无原因写 `- 未给出具体原因`）。
- 正文长度：所有卡片正文封顶到回执 `ask.text` 上限（2000 字）；列表放不下时保留靠前项并写 `…等 N 项`
  （合并护栏原因里的检查名/原因以 `、`/`；` 行内连接，同样写 `…等 N 项`），PR/MR 链接、head 提交行与关键原因优先保留。
- `deliver` 确认合并卡正文分行同下述确认合并卡格式，但「任务：」取 `submit` 时标题（未给时缺省标题），确认项去向为
  `{"do":"retry"}`（原地重跑本阶段脚本），不跳往其它阶段；`mergeConfirmAsk` 的默认选项去向只供旧「确认合并」阶段使用。
- 「提PR」阶段说明（`SUBMIT_PR_STAGE_INSTRUCTIONS`）与「确认合并」阶段说明（`CONFIRM_MERGE_STAGE_INSTRUCTIONS`）
  仅供仍手动配置四阶段拆分的旧工作流参考；现行「代码交付」工作流为「合代码」单脚本阶段（无阶段说明文本）。
