/** 随插件发布的内部参数，宿主不感知、不得硬编码这些值。 */

/** dsh profile 的 stdio 协议版本，须与 Multica DshProtocolVersion 一致。 */
export const DSH_PROTOCOL_VERSION = 1
export const DSH_RUNTIME_ID = 'dsh'
/** 冷启动要加载 profile 插件（实测可达 10s 级），探测超时放宽到 60s。 */
export const PROBE_TIMEOUT_MS = 60_000
export const VERSION_TIMEOUT_MS = 15_000
export const MODELS_TIMEOUT_MS = 120_000
/** 兜底超时：正常由宿主传入阶段剩余时间，仅探针/单测等无 timeoutMs 的调用使用。 */
export const RUN_TIMEOUT_MS = 60 * 60_000
export const CANCEL_GRACE_MS = 3_000
export const KILL_GRACE_MS = 2_000
export const OUTPUT_TAIL_LIMIT = 4_000
