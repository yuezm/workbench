import { defineConfig, mergeConfig } from 'vitest/config'
import base from './vitest.config.mts'

/** Stryker 并发跑变异时墙钟耗时会被拉长，默认 5 秒超时会被误判为 killed 抬高评分，故单独放宽超时。 */
export default mergeConfig(
  base,
  defineConfig({
    test: {
      testTimeout: 30000,
      hookTimeout: 30000,
      teardownTimeout: 30000,
    },
  }),
)
