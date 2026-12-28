/** 用系统分配的空闲端口，避免固定端口被排除段或残留进程占用。 */
import { createHmac } from 'node:crypto'
import { createServer } from 'node:net'
import { expect, test, type Page } from '@playwright/test'
import path from 'node:path'
import type { PluginView } from '@workbench/protocol/plugins'
import type { WorkbenchApi } from '@workbench/contract-api'
import { createTempUserDataDir, launchApp, type LaunchedApp } from './helpers/launch'
import {
  readWebhookState,
  seedWebhookBase,
  WEBHOOK_E2E_PATH,
  WEBHOOK_E2E_SECRET,
  type WebhookSeed,
} from './helpers/seed-webhook'

let launched: LaunchedApp | undefined
let page: Page
let seed: WebhookSeed | undefined

test.afterEach(async () => {
  await launched?.close()
  launched = undefined
  seed = undefined
})

/** 取一个当前空闲的本机端口（bind 0 → 读端口 → 立即关闭）。 */
async function freeLoopbackPort(): Promise<number> {
  return await new Promise((resolve, reject) => {
    const server = createServer()
    server.once('error', reject)
    server.listen(0, '127.0.0.1', () => {
      const address = server.address()
      const port = typeof address === 'object' && address !== null ? address.port : 0
      server.close(() => {
        if (port > 0) resolve(port)
        else reject(new Error('未能分配空闲端口'))
      })
    })
  })
}

/** 按 webhook 来源的签名口径构造请求头（时间戳 epoch 秒 + `${timestamp}.${body}`）。 */
function signedHeaders(body: string, secret = WEBHOOK_E2E_SECRET): Record<string, string> {
  const timestamp = String(Math.floor(Date.now() / 1_000))
  const signature = createHmac('sha256', secret).update(`${timestamp}.${body}`).digest('hex')
  return {
    'content-type': 'application/json',
    'x-webhook-timestamp': timestamp,
    'x-webhook-signature': `sha256=${signature}`,
  }
}

test('webhook 来源：应用内配置 + 重启生效 → 合法 POST 产事件建任务，坏签名零事件', async () => {
  test.setTimeout(180_000)

  const userDataDir = createTempUserDataDir()
  seed = await seedWebhookBase(path.join(userDataDir, 'ai-workflow.db'))
  const seeded = seed
  const port = await freeLoopbackPort()
  const endpoint = `http://127.0.0.1:${port}${WEBHOOK_E2E_PATH}`

  // 1) 首次启动：经桥写插件设置（启用 + 授权 net + 端口/路径 + secret）
  launched = await launchApp({ userDataDir })
  page = launched.page
  await expect(page).toHaveTitle('Workbench')
  const saved = (await page.evaluate(
    async ({ port, secret }) => {
      const bridge = (globalThis as unknown as { workbench: WorkbenchApi }).workbench
      const result = await bridge.dispatch({
        type: 'plugin.set',
        commandId: 'e2e-webhook-configure',
        pluginId: 'webhook',
        enabled: true,
        granted: ['net'],
        config: { port, path: '/e2e-webhook', toleranceSeconds: 300 },
        secrets: { secret },
      })
      return result.value as PluginView | null
    },
    { port, secret: WEBHOOK_E2E_SECRET },
  )) as PluginView | null
  expect(saved).toMatchObject({
    id: 'webhook',
    category: 'connections',
    enabled: true,
    secretKeys: ['secret'],
  })
  // 视图不泄漏 secret 值
  expect(JSON.stringify(saved)).not.toContain(WEBHOOK_E2E_SECRET)

  // 2) 用同一 userData 重启：来源 hub 按设置启动回环监听
  await launched.close({ removeUserData: false })
  launched = await launchApp({ userDataDir })
  page = launched.page
  await expect(page).toHaveTitle('Workbench')

  // 监听就绪前不保证端口已 bind：轮询到成功为止
  const body = JSON.stringify({
    type: 'issues.opened',
    subject: 'e2e-webhook-1',
    summary: '来自 e2e',
  })
  await expect
    .poll(
      async () => {
        try {
          const response = await fetch(endpoint, {
            method: 'POST',
            headers: signedHeaders(body),
            body,
          })
          return response.status
        } catch {
          return 0
        }
      },
      { timeout: 20_000 },
    )
    .toBe(200)

  await expect
    .poll(() => readWebhookState(seeded.dbPath, seeded), { timeout: 15_000 })
    .toMatchObject({
      eventReceivedFacts: 1,
      taskCount: 1,
      taskTitle: 'e2e-webhook-1',
      origin: 'rule',
      ruleId: seeded.ruleId,
    })

  // 3) 坏签名：401 且不产事件、不建任务
  const badBody = JSON.stringify({ type: 'issues.opened', subject: 'e2e-webhook-bad' })
  const bad = await fetch(endpoint, {
    method: 'POST',
    headers: signedHeaders(badBody, 'wrong-secret'),
    body: badBody,
  })
  expect(bad.status).toBe(401)
  expect(readWebhookState(seeded.dbPath, seeded)).toMatchObject({
    eventReceivedFacts: 1,
    taskCount: 1,
  })
})
