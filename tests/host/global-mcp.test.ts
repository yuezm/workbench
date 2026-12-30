// @vitest-environment node
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import {
  GLOBAL_MCP_ENV_KEY,
  ensureGlobalMcpServers,
  nodeGlobalMcpFs,
  withClaudeMcpServer,
  withCodexMcpServer,
} from '@workbench/host/global-mcp'
import type { GlobalMcpFs } from '@workbench/host/global-mcp'

const tempDirs: string[] = []
afterEach(() => {
  for (const dir of tempDirs.splice(0)) rmSync(dir, { recursive: true, force: true })
})
const makeTempDir = (): string => {
  const dir = mkdtempSync(join(tmpdir(), 'wb-global-mcp-'))
  tempDirs.push(dir)
  return dir
}

const ENTRY = { command: '/usr/bin/node', args: ['/app/out/server/workbench-mcp-server.cjs'] }

describe('withCodexMcpServer：只改 [mcp_servers.workbench] 段', () => {
  it('空文件直接生成段（末尾换行收尾）', () => {
    const out = withCodexMcpServer('', ENTRY)
    expect(out).toContain(
      '[mcp_servers.workbench]\ncommand = "/usr/bin/node"\nargs = ["/app/out/server/workbench-mcp-server.cjs"]\n',
    )
  })

  it('已有其它段与注释原样保留，workbench 段追加在末尾', () => {
    const original = '# 用户注释\n[model]\nname = "gpt"\n\n[mcp_servers.other]\ncommand = "other"\n'
    const out = withCodexMcpServer(original, ENTRY)
    expect(out.startsWith(original.trimEnd() + '\n\n')).toBe(true)
    expect(out).toContain('command = "other"')
  })

  it('替换已有 workbench 段且不吞掉后一段，前部多余空行收敛', () => {
    const original =
      'model = "x"\n\n\n[mcp_servers.workbench]\ncommand = "old"\n\n[mcp_servers.workbench.tools]\nenabled = true\n\n[profiles.p]\nx = 1\n'
    const out = withCodexMcpServer(original, ENTRY)
    expect(out).not.toContain('command = "old"')
    expect(out).toContain('[mcp_servers.workbench.tools]\nenabled = true')
    expect(out).toContain('[profiles.p]\nx = 1')
    expect(out).not.toContain('\n\n\n')
    expect(out.indexOf('[mcp_servers.workbench]\n')).toBeLessThan(
      out.indexOf('[mcp_servers.workbench.tools]'),
    )
  })

  it('workbench 段在文件最开头且后面紧跟其它段、段间无空行也处理正确', () => {
    const out = withCodexMcpServer('[mcp_servers.workbench]\ncommand="o"\n[other]\na=1', ENTRY)
    expect(out).toContain('command = "/usr/bin/node"')
    expect(out).toContain('[other]\na=1')
  })

  it('workbench 段在中间且前面只有空白、后面为空：before.trim 分支收敛', () => {
    const out = withCodexMcpServer('\n\n[mcp_servers.workbench]\ncommand="o"\n', ENTRY)
    expect(out.startsWith('[mcp_servers.workbench]\n')).toBe(true)
  })
})

describe('withClaudeMcpServer：只合并 mcpServers.workbench', () => {
  it('null / 空白文本新建对象并写 mcpServers', () => {
    for (const text of [null, '', '   ']) {
      const parsed = JSON.parse(withClaudeMcpServer(text, ENTRY))
      expect(parsed.mcpServers.workbench).toEqual({
        type: 'stdio',
        command: ENTRY.command,
        args: ENTRY.args,
      })
    }
  })

  it('非对象 JSON（数组 / null / 数字）按空对象处理', () => {
    for (const text of ['[1,2]', 'null', '42']) {
      const parsed = JSON.parse(withClaudeMcpServer(text, ENTRY))
      expect(parsed.mcpServers.workbench.command).toBe(ENTRY.command)
    }
  })

  it('非法 JSON 原文返回不覆盖', () => {
    expect(withClaudeMcpServer('{bad json', ENTRY)).toBe('{bad json')
  })

  it('保留已有其它 mcpServers 与顶层字段，替换旧 workbench 条目', () => {
    const existing = JSON.stringify({
      projects: { '/a': { allowedTools: [] } },
      mcpServers: { other: { command: 'keep' }, workbench: { command: 'old', env: { X: '1' } } },
    })
    const parsed = JSON.parse(withClaudeMcpServer(existing, ENTRY))
    expect(parsed.projects['/a']).toEqual({ allowedTools: [] })
    expect(parsed.mcpServers.other).toEqual({ command: 'keep' })
    expect(parsed.mcpServers.workbench).toEqual({
      type: 'stdio',
      command: ENTRY.command,
      args: ENTRY.args,
    })
  })

  it('已有 mcpServers 为非对象（数组 / 字符串 / null）时用新对象替换', () => {
    for (const bad of [[], 'x', null]) {
      const parsed = JSON.parse(withClaudeMcpServer(JSON.stringify({ mcpServers: bad }), ENTRY))
      expect(parsed.mcpServers.workbench.command).toBe(ENTRY.command)
    }
  })
})

describe('ensureGlobalMcpServers 与 nodeGlobalMcpFs', () => {
  it('开关 =0 / tool 为 null / args 为空数组时不写任何文件', () => {
    const mem: GlobalMcpFs = {
      exists: () => false,
      read: () => null,
      write: () => {
        throw new Error('不应写入')
      },
    }
    ensureGlobalMcpServers(ENTRY, { env: { [GLOBAL_MCP_ENV_KEY]: '0' }, fs: mem })
    ensureGlobalMcpServers(null, { env: {}, fs: mem })
    ensureGlobalMcpServers({ command: 'node', args: [] }, { env: {}, fs: mem })
    expect(true).toBe(true)
  })

  it('真临时 HOME 走默认 nodeGlobalMcpFs 写入两个全局文件，第二次幂等', () => {
    const home = makeTempDir()
    ensureGlobalMcpServers(ENTRY, { home, env: {} })
    const claudeFile = join(home, '.claude.json')
    const codexFile = join(home, '.codex', 'config.toml')
    expect(JSON.parse(readFileSync(claudeFile, 'utf8')).mcpServers.workbench.command).toBe(
      ENTRY.command,
    )
    expect(readFileSync(codexFile, 'utf8')).toContain('[mcp_servers.workbench]')

    const claudeAgain = withClaudeMcpServer(readFileSync(claudeFile, 'utf8'), ENTRY)
    expect(claudeAgain).toBe(readFileSync(claudeFile, 'utf8'))
    const codexAgain = withCodexMcpServer(readFileSync(codexFile, 'utf8'), ENTRY)
    expect(codexAgain).toBe(readFileSync(codexFile, 'utf8'))
  })

  it('未显式传 home 时优先按传入 env 的 USERPROFILE / HOME 定位，避免误写真实用户目录', () => {
    const userProfileHome = makeTempDir()
    const posixHome = makeTempDir()
    const emptyHome = makeTempDir()
    ensureGlobalMcpServers(ENTRY, {
      env: { USERPROFILE: userProfileHome, HOME: posixHome },
    })
    expect(
      JSON.parse(readFileSync(join(userProfileHome, '.claude.json'), 'utf8')).mcpServers,
    ).toHaveProperty('workbench')
    ensureGlobalMcpServers(ENTRY, {
      env: { USERPROFILE: '   ', HOME: posixHome },
    })
    expect(
      JSON.parse(readFileSync(join(posixHome, '.claude.json'), 'utf8')).mcpServers,
    ).toHaveProperty('workbench')
    ensureGlobalMcpServers(ENTRY, { env: {} })
    // 兜底 homedir() 分支：Windows 下 os.homedir() 读 USERPROFILE，POSIX 下读 HOME，两者都临时指向隔离目录
    const savedUserProfile = process.env['USERPROFILE']
    const savedHome = process.env['HOME']
    try {
      process.env['USERPROFILE'] = emptyHome
      process.env['HOME'] = emptyHome
      ensureGlobalMcpServers(ENTRY, { env: { USERPROFILE: '', HOME: '' } })
      expect(
        JSON.parse(readFileSync(join(emptyHome, '.claude.json'), 'utf8')).mcpServers,
      ).toHaveProperty('workbench')
    } finally {
      if (savedUserProfile === undefined) delete process.env['USERPROFILE']
      else process.env['USERPROFILE'] = savedUserProfile
      if (savedHome === undefined) delete process.env['HOME']
      else process.env['HOME'] = savedHome
    }
  })

  it('nodeGlobalMcpFs.read 对不存在文件返回 null，write 原子替换', () => {
    const home = makeTempDir()
    const f = join(home, 'sub', 'a.json')
    expect(nodeGlobalMcpFs.exists(f)).toBe(false)
    expect(nodeGlobalMcpFs.read(f)).toBeNull()
    nodeGlobalMcpFs.write(f, '1')
    nodeGlobalMcpFs.write(f, '2')
    expect(nodeGlobalMcpFs.read(f)).toBe('2')
  })

  it('~/.claude.json 是坏 JSON：不改写它，但 ~/.codex/config.toml 照常写入', () => {
    const home = makeTempDir()
    writeFileSync(join(home, '.claude.json'), '{broken', 'utf8')
    ensureGlobalMcpServers(ENTRY, { home, env: {} })
    expect(readFileSync(join(home, '.claude.json'), 'utf8')).toBe('{broken')
    expect(readFileSync(join(home, '.codex', 'config.toml'), 'utf8')).toContain('workbench')
  })

  it('读失败与写失败都只记日志不抛异常（Error 与非 Error 分支）', () => {
    const logs: string[] = []
    const failingRead: GlobalMcpFs = {
      exists: () => {
        throw new Error('权限拒绝')
      },
      read: () => null,
      write: () => undefined,
    }
    ensureGlobalMcpServers(ENTRY, { env: {}, fs: failingRead, log: (l) => logs.push(l) })
    expect(logs).toHaveLength(2)
    expect(logs[0]).toContain('.claude.json')
    expect(logs[0]).toContain('权限拒绝')
    expect(logs[1]).toContain('.codex/config.toml')

    const failingWrite: GlobalMcpFs = {
      exists: () => true,
      read: (path) => (path.endsWith('.toml') ? null : '{}'),
      write: () => {
        throw '非 Error 异常'
      },
    }
    ensureGlobalMcpServers(ENTRY, { env: {}, fs: failingWrite, log: (l) => logs.push(l) })
    expect(logs[2]).toContain('非 Error 异常')
    expect(logs[3]).toContain('非 Error 异常')

    // 默认 log 分支（不传 log）：不抛异常即可
    ensureGlobalMcpServers(ENTRY, { env: {}, fs: failingWrite })
    // 默认 fs / home / env 分支（env 传开关关闭避免污染真实 HOME）
    ensureGlobalMcpServers(ENTRY, { env: { [GLOBAL_MCP_ENV_KEY]: '0' } })
  })

  it('注入 fs 时 existing 存在但 read 回 null 走空文本兜底；next === existing 时不重复写', () => {
    const writes: string[] = []
    const fsImpl: GlobalMcpFs = {
      exists: () => true,
      read: () => null,
      write: (p) => writes.push(p),
    }
    // .claude.json 走 withClaudeMcpServer(null) 会写；.codex 若 read 返回 null 用 '' 也会写
    ensureGlobalMcpServers(ENTRY, { env: {}, fs: fsImpl })
    expect(writes).toHaveLength(2)
    writes.length = 0

    // 第二次内容完全一致则不调用 write
    const stableFs: GlobalMcpFs = {
      exists: () => true,
      read: (path) =>
        path.endsWith('.toml') ? withCodexMcpServer('', ENTRY) : withClaudeMcpServer(null, ENTRY),
      write: (p) => writes.push(p),
    }
    ensureGlobalMcpServers(ENTRY, { env: {}, fs: stableFs })
    expect(writes).toEqual([])
  })
})

describe('ensureGlobalMcpServers 默认 env 分支', () => {
  it('不传 options.env 时读 process.env', () => {
    const prev = process.env[GLOBAL_MCP_ENV_KEY]
    process.env[GLOBAL_MCP_ENV_KEY] = '0'
    try {
      ensureGlobalMcpServers(ENTRY, {
        fs: {
          exists: () => {
            throw new Error('不应读')
          },
          read: () => null,
          write: () => undefined,
        },
      })
    } finally {
      if (prev === undefined) delete process.env[GLOBAL_MCP_ENV_KEY]
      else process.env[GLOBAL_MCP_ENV_KEY] = prev
    }
    expect(process.env[GLOBAL_MCP_ENV_KEY]).toBe(prev)
  })
})
