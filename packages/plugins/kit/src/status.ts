/** 执行器内部状态比回执多 timeout；产出回执时折成 failed + errorCode='timeout'。 */

export type NormalizedRunStatus = 'succeeded' | 'failed' | 'cancelled' | 'timeout'

export function mapResultStatus(status: string | undefined): NormalizedRunStatus {
  switch ((status ?? '').trim().toLowerCase()) {
    case 'completed':
    case 'succeeded':
    case 'success':
      return 'succeeded'
    case 'cancelled':
    case 'canceled':
    case 'aborted':
      return 'cancelled'
    case 'timeout':
    case 'timed_out':
      return 'timeout'
    default:
      return 'failed'
  }
}
