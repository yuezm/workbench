/** 随插件发布的内部参数，宿主不感知、不得硬编码这些值。 */

/** ACP 协议版本，initialize 的 protocolVersion 必须逐字匹配。 */
export const ACP_PROTOCOL_VERSION = 1
/** hermes acp 冷启动要拉起 agent 运行时（实测可达 10s 级），探测超时放宽到 60s。 */
export const PROBE_TIMEOUT_MS = 60_000
export const VERSION_TIMEOUT_MS = 15_000
export const MODELS_TIMEOUT_MS = 120_000
export const RUN_TIMEOUT_MS = 30 * 60_000
export const REQUEST_TIMEOUT_MS = 30_000
export const CANCEL_GRACE_MS = 3_000
export const KILL_GRACE_MS = 2_000
export const OUTPUT_TAIL_LIMIT = 4_000
