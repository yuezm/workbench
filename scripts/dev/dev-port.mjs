/** dev 启动前探测端口，避免重复实例共写数据目录与产物、抢端口后留下失联进程。 */
import { createConnection } from 'node:net'

/** 端口 0 或非正整数恒为 false；连接失败按未占用处理，这里只做启动提示。 */
export const portInUse = (port, host = '127.0.0.1') => {
  if (!Number.isInteger(port) || port <= 0) return Promise.resolve(false)
  return new Promise((resolve) => {
    const socket = createConnection({ host, port })
    const finish = (used) => {
      socket.destroy()
      resolve(used)
    }
    socket.once('connect', () => finish(true))
    socket.once('error', () => finish(false))
    socket.setTimeout(1_500, () => finish(false))
  })
}
