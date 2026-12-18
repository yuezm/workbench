/** 随插件发布的内部参数，宿主不感知、不得硬编码这些值。 */

/** 插件自有的帧兼容版本，不是 CLI 版本号（后者由 probe 读取）。 */
export const CLAUDE_PROTOCOL_VERSION = 1
export const VERSION_TIMEOUT_MS = 15_000
export const HELP_TIMEOUT_MS = 15_000
export const RUN_TIMEOUT_MS = 30 * 60_000
/** SIGTERM 后等待退出的宽限，超时则 SIGKILL；print+stream-json 无 cancel 帧。 */
export const KILL_GRACE_MS = 2_000
export const OUTPUT_TAIL_LIMIT = 4_000
