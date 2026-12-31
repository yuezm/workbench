// 基线不能写死分支名，否则 merge-base 落旧提交，会把已推送历史算进 diff。
import { execFileSync } from 'node:child_process'

const git = (args) => {
  try {
    return (
      execFileSync('git', args, {
        encoding: 'utf8',
        stdio: ['ignore', 'pipe', 'pipe'],
        maxBuffer: 1024 * 1024,
      }).trim() || null
    )
  } catch {
    return null
  }
}

const exists = (ref) => git(['rev-parse', '--verify', '--quiet', `${ref}^{commit}`]) !== null

const CANDIDATES = ['origin/main', 'origin/master', 'main', 'master']

export const resolveBase = (argv = process.argv) => {
  const i = argv.indexOf('--base')
  if (i > -1 && argv[i + 1] !== undefined && !argv[i + 1].startsWith('--')) {
    return { ref: argv[i + 1], source: '--base' }
  }
  if (process.env.CONSTRAINTS_BASE) {
    return { ref: process.env.CONSTRAINTS_BASE, source: 'CONSTRAINTS_BASE' }
  }
  const head = git(['symbolic-ref', '--quiet', '--short', 'refs/remotes/origin/HEAD'])
  if (head !== null && exists(head)) return { ref: head, source: 'origin/HEAD' }
  for (const ref of CANDIDATES) {
    if (exists(ref)) return { ref, source: 'probe' }
  }
  return null
}

export const BASE_MISSING_HINT =
  '无法确定 diff 基线：传 --base <ref>、设 CONSTRAINTS_BASE，或先 `git fetch origin` 并 `git remote set-head origin -a`'
