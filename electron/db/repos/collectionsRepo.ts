// collections 表数据访问
// 合集仅存标题与创建时间；封面与数量由渲染层从 books 数据本地计算

import type { Collection } from '../../../shared/types'
import { getDatabase } from '../database'

export interface CollectionRow {
  id: number
  title: string
  created_at: number
  space_id: number | null
}

export const collectionsRepo = {
  create(title: string, createdAt: number, spaceId: number | null = null): CollectionRow {
    const result = getDatabase()
      .prepare('INSERT INTO collections (title, created_at, space_id) VALUES (?, ?, ?)')
      .run(title, createdAt, spaceId)
    return getDatabase()
      .prepare('SELECT * FROM collections WHERE id = ?')
      .get(Number(result.lastInsertRowid)) as CollectionRow
  },

  list(): CollectionRow[] {
    return getDatabase()
      .prepare('SELECT * FROM collections ORDER BY created_at DESC')
      .all() as CollectionRow[]
  },

  exists(id: number): boolean {
    return !!getDatabase().prepare('SELECT 1 FROM collections WHERE id = ?').get(id)
  },

  /**
   * 重命名合集
   * @returns 更新后的合集行；合集不存在（已被别处解散）时返回 undefined
   */
  rename(id: number, title: string): CollectionRow | undefined {
    const db = getDatabase()
    const { changes } = db.prepare('UPDATE collections SET title = ? WHERE id = ?').run(title, id)
    if (!changes) return undefined
    return db.prepare('SELECT * FROM collections WHERE id = ?').get(id) as CollectionRow
  },

  setSpace(id: number, spaceId: number | null): boolean {
    return getDatabase().prepare('UPDATE collections SET space_id = ? WHERE id = ?')
      .run(spaceId, id).changes > 0
  },

  /** 解散合集：事务内把成员书移回未分组，再删除合集行 */
  remove(id: number): void {
    const db = getDatabase()
    const tx = db.transaction(() => {
      db.prepare(`
        UPDATE books SET collection_id = NULL,
          space_id = (SELECT space_id FROM collections WHERE id = ?)
        WHERE collection_id = ?
      `).run(id, id)
      db.prepare('DELETE FROM collections WHERE id = ?').run(id)
    })
    tx()
  },
}

/**
 * DB 行 → 渲染层模型（snake_case → camelCase）
 * 必须经此处转换：`SELECT *` 返回的是 `created_at`，而 IPC 契约声明的是 `createdAt`，
 * 直接穿过边界会让合集的「添加时间」排序键取到 undefined（与 progressRepo.toReadingProgress 同构）
 */
export function toCollection(row: CollectionRow): Collection {
  return { id: row.id, title: row.title, createdAt: row.created_at, spaceId: row.space_id }
}
