// @vitest-environment node
/** 票 08：提PR 阶段说明只写连接器提交变更命令，不按平台分支、不调仓库脚本、不自行合并。 */
import { describe, expect, it } from 'vitest'
import {
  SUBMIT_PR_STAGE_INSTRUCTIONS,
  SUBMIT_PR_STAGE_NAME,
} from '@workbench/host-code-host/submit-pr'
import { COMMAND_LIMITS } from '@workbench/protocol/validate'

describe('提PR 阶段说明', () => {
  it('只写连接器 submit 命令：不按平台分支、不调旧脚本、不手写地址令牌、不自行合并', () => {
    expect(SUBMIT_PR_STAGE_NAME).toBe('提PR')
    const text = SUBMIT_PR_STAGE_INSTRUCTIONS
    for (const keyword of [
      'WORKBENCH_CONNECTOR_CLI',
      'submit --title',
      '--body',
      '--target',
      '不按平台分支',
      '不自行合并',
      '不删分支',
      'force push',
      '不改写公共历史',
      '等CI',
      '失败出口',
    ]) {
      expect(text, keyword).toContain(keyword)
    }
    // 不再按平台分支、不再调用仓库旧提交脚本
    expect(text).not.toContain('pnpm git:mr')
    expect(text).not.toContain('submit-mr')
    expect(text).not.toContain('GitHub API：POST')
    expect(text).not.toContain('git push -o merge_request.create')
    expect(text).not.toContain('ask_user')
    expect(Array.from(text).length).toBeLessThanOrEqual(COMMAND_LIMITS.stageInstructions)
  })
})
