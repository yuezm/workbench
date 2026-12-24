/**
 * 服务进程入口（服务器部署形态）。
 *
 * 一个进程干完原来 Electron 主进程 + 窗口的所有事：装配内核与插件、起 HTTP/SSE 服务、
 * 同源托管 Web 产物。没有窗口、没有托盘、没有单实例锁——需要常驻就交给进程管理器
 * （systemd / pm2 / docker），需要几个实例就起几个（各自一个数据目录）。
 *
 * 启动成功会打印一行固定格式：
 *
 *   workbench listening on http://127.0.0.1:9001
 *
 * e2e 与运维脚本按这一行取实际地址（`WORKBENCH_PORT=0` 时端口由系统分配）。
 */
import { fileURLToPath } from 'node:url'
import { startIfDirect } from './lifecycle'

startIfDirect({ entry: fileURLToPath(import.meta.url), argv: process.argv[1] })
