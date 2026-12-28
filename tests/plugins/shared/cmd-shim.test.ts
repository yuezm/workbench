// @vitest-environment node
import { describe, expect, it } from 'vitest'
import { hasCmdMetaChars, resolveShimTargetText } from '@workbench/plugins-kit/cmd-shim'

describe('hasCmdMetaChars', () => {
  it('识别双引号、管道、连接符、百分号、重定向、脱字符与换行', () => {
    for (const ch of ['"', '&', '|', '%', '^', '<', '>', '\r', '\n']) {
      expect(hasCmdMetaChars(`a${ch}b`)).toBe(true)
    }
    expect(hasCmdMetaChars('plain-arg')).toBe(false)
    expect(hasCmdMetaChars('中文路径/文件.ts')).toBe(false)
  })
})

describe('resolveShimTargetText', () => {
  const shim = 'C:\\npm\\tool.cmd'

  it('非 .cmd/.bat 返回 null', () => {
    expect(resolveShimTargetText('C:\\npm\\tool.exe', '"C:\\npm\\tool.js" %*', false)).toBeNull()
  })

  it('node + 脚本垫片：按同目录有无 node.exe 选择命令，展开 %~dp0 / %dp0%', () => {
    const text = '@ECHO off\r\n"%_prog%" "%dp0%\\node_modules\\pkg\\cli.mjs" %*\r\n'
    expect(resolveShimTargetText(shim, text, true)).toEqual({
      command: 'C:\\npm\\node.exe',
      args: ['C:\\npm\\node_modules\\pkg\\cli.mjs'],
    })
    expect(resolveShimTargetText(shim, text, false)).toEqual({
      command: 'node',
      args: ['C:\\npm\\node_modules\\pkg\\cli.mjs'],
    })
  })

  it('多个脚本匹配取最后一个；相对脚本路径或非盘符路径拒绝折叠', () => {
    const multi = '"C:\\a\\one.js" "%dp0%\\rel.js" %*'
    expect(resolveShimTargetText(shim, multi, false)).toEqual({
      command: 'node',
      args: ['C:\\npm\\rel.js'],
    })
    const relOnly = '"relative\\run.cjs" %*'
    expect(resolveShimTargetText(shim, relOnly, false)).toBeNull()
  })

  it('纯 exe 与带固定参数的 exe（hermes python 型）垫片均可折叠', () => {
    const claude = '@ECHO off\r\n"%dp0%\\bin\\claude.exe"   %*\r\n'
    expect(resolveShimTargetText(shim, claude, false)).toEqual({
      command: 'C:\\npm\\bin\\claude.exe',
      args: [],
    })

    const hermes =
      '@ECHO off\r\n"C:\\tools\\python.exe" -I -c "import os, sys; exec(\'a & b\')" %*\r\n'
    expect(resolveShimTargetText(shim, hermes, false)).toEqual({
      command: 'C:\\tools\\python.exe',
      args: ['-I', '-c', "import os, sys; exec('a & b')"],
    })

    const noStar = '@ECHO off\r\n"C:\\tools\\tool.exe"\r\n'
    expect(resolveShimTargetText(shim, noStar, false)).toEqual({
      command: 'C:\\tools\\tool.exe',
      args: [],
    })
  })

  it('跳过注释、%* 后还有尾巴、引号未闭合、非 exe 或非绝对路径行，继续找后面的合法行', () => {
    const lines = [
      '@rem "C:\\bad\\a.exe" %*',
      'rem "C:\\bad\\b.exe" %*',
      '"C:\\bad\\c.exe" %* >log.txt',
      '"C:\\bad\\d.exe',
      'echo "C:\\bad\\not-exe.txt" %*',
      '"rel\\ok.exe" %*',
      '"C:/good/run.exe" --flag %*',
    ]
    expect(resolveShimTargetText(shim, lines.join('\r\n'), false)).toEqual({
      command: 'C:\\good\\run.exe',
      args: ['--flag'],
    })
    expect(resolveShimTargetText(shim, '', false)).toBeNull()
  })

  it('固定参数里含未展开变量或 cmd 元字符时拒绝折叠，防止二次解释或语法破坏', () => {
    expect(resolveShimTargetText(shim, '"C:\\t\\t.exe" "%VAR%" %*', false)).toBeNull()
    expect(resolveShimTargetText(shim, '"C:\\t\\t.exe" "!VAR!" %*', false)).toBeNull()
    // 引号本身由 tokenize 剥离；%dp0% 在固定参数里展开为绝对路径是安全的
    expect(resolveShimTargetText(shim, '"C:\\t\\t.exe" "--root=%~dp0sub" %*', false)).toEqual({
      command: 'C:\\t\\t.exe',
      args: ['--root=C:\\npm\\sub'],
    })
    expect(resolveShimTargetText(shim, '"C:\\t\\t.exe" "a^b" %*', false)).toBeNull()
    expect(resolveShimTargetText(shim, '"C:\\t\\t.exe" "unclosed %*', false)).toBeNull()
    expect(
      resolveShimTargetText(shim, '"C:\\t\\t.exe" --link && "C:\\other.exe" %*', false),
    ).toBeNull()
  })

  it('非 Windows 风格 shimDir（正斜杠路径）归一成反斜杠', () => {
    const r = resolveShimTargetText('/c/npm/tool.cmd', '"%dp0%/bin/x.exe" %*', false)
    expect(r).toBeNull()
  })
})

describe('resolveShimTargetText 补充边界', () => {
  it('纯空白行 token 列表为空时 continue，不崩溃', () => {
    const r = resolveShimTargetText('C:\\npm\\tool.cmd', '   \r\n"%~dp0%\\bin\\ok.exe" %*', false)
    expect(r).toEqual({ command: 'C:\\npm\\bin\\ok.exe', args: [] })
  })
})
