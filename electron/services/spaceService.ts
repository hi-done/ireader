// 校验空间名称、目标和顶层项目归属。
import type { SpaceAssignment, SpaceAssignmentTarget, SpaceBatchAssignment } from '../../shared/types'
import { getDatabase } from '../db/database'
import { booksRepo } from '../db/repos/booksRepo'
import { collectionsRepo } from '../db/repos/collectionsRepo'
import { spacesRepo } from '../db/repos/spacesRepo'

function invalid(message: string): never {
  throw { code: 'INVALID_PARAMS', message }
}

function validateId(id: number): void {
  if (!Number.isSafeInteger(id) || id <= 0) invalid('空间或项目编号无效')
}

function validateTitle(title: string, id?: number): string {
  const name = typeof title === 'string' ? title.trim() : ''
  if (!name) invalid('空间名称不能为空')
  if (['全部文件', 'All files', 'すべてのファイル'].includes(name)) invalid('该名称为系统空间保留')
  if (spacesRepo.list().some((space) => space.id !== id && space.title === name)) {
    invalid('空间名称已存在')
  }
  return name
}

function setSpace({ target, id }: SpaceAssignmentTarget, spaceId: number | null): void {
  validateId(id)
  if (target === 'collection' && collectionsRepo.setSpace(id, spaceId)) return
  if (target === 'book' && booksRepo.setSpace(id, spaceId)) return
  invalid('合集或独立文件不存在')
}

export const spaceService = {
  list: () => spacesRepo.list(),

  validateSelection(id: number | null): void {
    if (id === null) return
    validateId(id)
    if (!spacesRepo.find(id)) invalid('空间不存在')
  },

  create(title: string) {
    return spacesRepo.create(validateTitle(title), Date.now())
  },

  rename(id: number, title: string) {
    this.validateSelection(id)
    return spacesRepo.rename(id, validateTitle(title, id)) ?? invalid('空间不存在')
  },

  remove(id: number): void {
    validateId(id)
    if (!spacesRepo.remove(id)) invalid('空间不存在')
  },

  /** 整批验证和写入，失效项目导致本次操作全部回滚。 */
  assignMany({ targets, spaceId }: SpaceBatchAssignment): void {
    if (!Array.isArray(targets) || targets.length === 0) invalid('请选择要分配的项目')
    this.validateSelection(spaceId)
    getDatabase().transaction(() => {
      for (const target of targets) setSpace(target, spaceId)
    })()
  },

  assign({ spaceId, ...target }: SpaceAssignment): void {
    this.validateSelection(spaceId)
    setSpace(target, spaceId)
  },
}
