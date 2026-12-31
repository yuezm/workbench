// @vitest-environment node
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { describe, expect, it } from 'vitest'
import { decide } from '@workbench/kernel/decide'
import { project } from '@workbench/kernel/scopes/project'
import { viewSpec } from '@workbench/kernel/scopes/view-spec'
import { openDatabase } from '@workbench/host-store/db'
import { SCHEMA_SQL } from '@workbench/host-store/schema'
import { createStore } from '@workbench/host-store/index'

const AT = '2026-01-01T00:00:00.000Z'
const NOW = '2026-11-04T12:00:00.000Z'
const kernel = { decide, project, viewSpec }

const projectColumns = (db: DatabaseSync): string[] =>
  (db.prepare('PRAGMA table_info(projects)').all() as unknown as Array<{ name: string }>).map(
    (row) => row.name,
  )

describe('host-store：工作区主分支列与旧事实重建', () => {
  it('新库：project.create 带 mainBranch 落库，projects.all 原样返回', () => {
    const db = openDatabase(':memory:')
    try {
      let seq = 0
      const store = createStore({
        db,
        kernel,
        now: () => NOW,
        newId: () => {
          seq += 1
          return `id-${seq}`
        },
      })
      store.dispatch({
        type: 'project.create',
        commandId: 'c-1',
        input: { name: '工作台', path: 'D:/work', mainBranch: ' release/v3.4.6 ' },
      })
      expect(projectColumns(db)).toContain('main_branch')
      expect(store.query('projects.all')).toEqual([
        {
          id: 'id-1',
          name: '工作台',
          path: 'D:/work',
          description: '',
          mainBranch: 'release/v3.4.6',
          createdAt: NOW,
          updatedAt: NOW,
        },
      ])
    } finally {
      db.close()
    }
  })

  it('旧库 projects 缺 main_branch：openDatabase 补列，老行取空串', () => {
    const root = mkdtempSync(path.join(tmpdir(), 'hostdb-project-branch-'))
    const file = path.join(root, 'ai-workflow.db')
    const seeded = new DatabaseSync(file)
    try {
      seeded.exec(SCHEMA_SQL)
      seeded.exec('ALTER TABLE projects DROP COLUMN main_branch')
      seeded
        .prepare(
          `INSERT INTO projects (id, name, path, description, created_at, updated_at)
           VALUES (?, ?, ?, ?, ?, ?)`,
        )
        .run('pj-old', '旧工作区', 'D:/old', '', AT, AT)
      expect(projectColumns(seeded)).not.toContain('main_branch')
    } finally {
      seeded.close()
    }

    const db = openDatabase(file)
    try {
      expect(projectColumns(db)).toContain('main_branch')
      expect(db.prepare('SELECT main_branch FROM projects WHERE id = ?').get('pj-old')).toEqual({
        main_branch: '',
      })
    } finally {
      db.close()
      rmSync(root, { recursive: true, force: true })
    }
  })

  it('全量重建：缺 mainBranch 的旧 project.created 事实归一为空串并成功写列', () => {
    const db = openDatabase(':memory:')
    try {
      let seq = 0
      const store = createStore({
        db,
        kernel,
        now: () => NOW,
        newId: () => {
          seq += 1
          return `id-${seq}`
        },
      })
      db.prepare('INSERT INTO facts (type, actor_json, at, payload) VALUES (?, ?, ?, ?)').run(
        'project.created',
        JSON.stringify({ kind: 'owner', via: 'ui' }),
        AT,
        JSON.stringify({
          project: {
            id: 'pj-old',
            name: '旧工作区',
            path: 'D:/old',
            description: '',
            createdAt: AT,
            updatedAt: AT,
          },
        }),
      )
      store.rebuild()
      expect(store.query('projects.all')).toEqual([
        {
          id: 'pj-old',
          name: '旧工作区',
          path: 'D:/old',
          description: '',
          mainBranch: '',
          createdAt: AT,
          updatedAt: AT,
        },
      ])
    } finally {
      db.close()
    }
  })
})
