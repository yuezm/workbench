/** 评论只作资料，进入提示词时不得放进指令段。 */

/** `system` 是内核/宿主自动留痕（停机、跳转、闸门、通知）；旧事实的 `agent` 由内核归一为它。 */
export const TASK_COMMENT_AUTHORS = ['owner', 'system'] as const

export type TaskCommentAuthor = (typeof TASK_COMMENT_AUTHORS)[number]

export interface TaskComment {
  id: string
  taskId: string
  author: TaskCommentAuthor
  text: string
  createdAt: string
}

export const TASK_COMMENT_LIMITS = {
  text: 2_000,
  promptComments: 10,
  promptChars: 200,
} as const
