/**
 * 「提PR」阶段的阶段说明（共享常量，工作流配置与文档复用）。
 *
 * 只写连接器提交变更命令：不按平台分支、不调用仓库旧提交脚本、不手写地址与令牌、不自行合并；
 * 成功即交给下一阶段「等CI」自动等待线上检查。
 */
export const SUBMIT_PR_STAGE_NAME = '提PR'

export const SUBMIT_PR_STAGE_INSTRUCTIONS = `### 目标
把本单分支提交成 PR/MR，交给下一阶段「等CI」自动等待线上检查；不要自行合并。

### 产出
- 先对齐交付坐标：从本轮「交付坐标」、线程上下文与上一轮交付回执取分支、基线、worktree 与提交；后续 git 写操作只在交付 worktree 里做，不在主工作树里执行。动手前核对 \`git rev-parse --show-toplevel\` 与 \`git rev-parse --abbrev-ref HEAD\` 与交付坐标一致、工作区干净；对不上或不干净时走本阶段失败出口。
- 用连接器命令提交变更（宿主已注入连接器环境变量，不要手写地址与令牌，也不要按平台分支）：
  \`node "$WORKBENCH_CONNECTOR_CLI" submit --title <标题> --body <正文> [--target <目标分支>]\`
  （PowerShell 写 \`$env:WORKBENCH_CONNECTOR_CLI\`；路径由宿主注入，不要手写相对路径；省略 \`--target\` 时取工作区主分支，省略 \`--head\` 时取当前分支）
- stdout 输出 JSON：\`action\`（\`created\` 或 \`updated\`）、\`platform\`（\`github\` 或 \`gitlab\`）、\`number\`、\`url\`、\`head\`、\`target\`；记下 \`number\` 与 \`url\`，后续阶段会按同一分支与目标分支复用这个 PR/MR。
- 命令成功即完成本阶段，工作流会自动进入「等CI」；不要停在原地等检查结果，也不要在这里发确认卡。

### 边界
- 不按平台分支，不调用仓库里的旧提交脚本，不手拼 \`git push -o merge_request.*\` 或平台接口。
- 不自行合并、不删分支、不 force push、不改写公共历史；不直接向目标主干推送。
- 命令报错（缺凭据、推送失败、平台拒绝等）时把错误原样记下，走本阶段失败出口；不谎称已建 PR/MR、不重复推送，也不自己发明发布通道。
- 禁止读取、复制或导出浏览器 Cookie、登录会话、系统凭据库、密钥文件；禁止翻用户主目录或其他任务产物找 token，只使用本次命令环境已有的凭据。
- 禁止用 \`--no-verify\`，禁止 kill 门禁或校验进程，禁止改测试 / 阈值让门禁变绿。`
