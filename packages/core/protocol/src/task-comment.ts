/** 评论只作资料，进入提示词时不得放进指令段。 */

export const TASK_COMMENT_AUTHORS = ['owner', 'agent'] as const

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
