/** 仅在缺少 AGENTS.md 时补起点；已有文件绝不覆盖。 */
import { statSync } from 'node:fs'
import { join } from 'node:path'
import { writeProjectDoc } from './artifacts'

export const AGENTS_FILE = 'AGENTS.md'

/** 失败时返回诊断而不抛错，created 必为 false。 */
export interface ProjectAgentsInit {
  readonly path: string
  readonly created: boolean
  readonly error: string | null
}

/** 文档分「真相源」与「过程与产物」两组，避免把契约和记录混在一起。 */
export function agentsDocText(projectName: string): string {
  return [
    `# ${projectName}`,
    '',
    '## 文档导航（按需读取）',
    '',
    '真相源——改动前先读对应的一份，不要凭记忆写：',
    '',
    '- 领域词汇：`CONTEXT.md`（只收词汇，不含实现）',
    '- 架构决策：`docs/adr/`',
    '- 工程规范与踩坑：`docs/knowledge/index.md` → `standards.md`（规范）/ `pitfalls.md`（坑）',
    '- 现行契约与回归：`docs/qa`',
    '- 上下文：仓库根一份 `CONTEXT.md` + `docs/adr/`；消费方式见 `docs/agents/domain.md`',
    '',
    '过程与产物：',
    '',
    '- 版本里程碑：`docs/milestones/`',
    '- 上线清单：`docs/deploy/`',
    '- 过程记录（需求 / 调研 / 计划 / 特性文档，完成后可归档）：`docs/prds/`、`docs/research/`、`docs/plans/`、`docs/features/`、`.scratch/`',
    '- Agent 约定（本地 issue 追踪 / 分诊标签 / 领域文档消费方式）：`docs/agents/`',
    '- 离线运维脚本（导入 / 体检 / 清洗 / 版本修正）：`backend/scripts/`',
    '',
    '---',
    '',
    '这段导航由 workbench 在添加工作区时生成，只是起点：按本工作区实际情况增删，之后由你维护。',
    '用不上的条目删掉比留一堆空目录好——这份文件的价值是让人和 agent 知道「该读哪一份」，不是目录齐全。',
    '',
  ].join('\n')
}

/** 只在文件不存在时写；项目目录缺失或写盘失败返回诊断，不能让添加项目失败。 */
export function ensureProjectAgents(projectPath: string, projectName: string): ProjectAgentsInit {
  const target = join(projectPath, AGENTS_FILE)
  const existing = statSync(target, { throwIfNoEntry: false })
  if (existing !== undefined) {
    // 同名路径是目录时不能写，也不该静默当"已存在"
    if (existing.isDirectory()) {
      return { path: target, created: false, error: `${AGENTS_FILE} 是个目录，无法写入` }
    }
    return { path: target, created: false, error: null }
  }
  if (statSync(projectPath, { throwIfNoEntry: false })?.isDirectory() !== true) {
    return { path: target, created: false, error: `工作区目录不存在，未生成 ${AGENTS_FILE}` }
  }
  try {
    writeProjectDoc(projectPath, AGENTS_FILE, agentsDocText(projectName))
    return { path: target, created: true, error: null }
  } catch (error) {
    return {
      path: target,
      created: false,
      error: error instanceof Error ? error.message : String(error),
    }
  }
}
