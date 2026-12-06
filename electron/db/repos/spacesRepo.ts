// 自定义空间的数据访问。
import type { Space } from '../../../shared/types'
import { getDatabase } from '../database'

const columns = 'id, title, created_at AS createdAt'

export const spacesRepo = {
  find(id: number): Space | undefined {
    return getDatabase().prepare(`SELECT ${columns} FROM spaces WHERE id = ?`).get(id) as Space | undefined
  },

  list(): Space[] {
    return getDatabase().prepare(`SELECT ${columns} FROM spaces ORDER BY created_at, id`).all() as Space[]
  },

  create(title: string, now: number): Space {
    const row = getDatabase().prepare('INSERT INTO spaces (title, created_at) VALUES (?, ?)').run(title, now)
    return { id: Number(row.lastInsertRowid), title, createdAt: now }
  },

  rename(id: number, title: string): Space | undefined {
    getDatabase().prepare('UPDATE spaces SET title = ? WHERE id = ?').run(title, id)
    return this.find(id)
  },

  remove(id: number): boolean {
    return getDatabase().prepare('DELETE FROM spaces WHERE id = ?').run(id).changes > 0
  },
}
