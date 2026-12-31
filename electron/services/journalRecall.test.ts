// 纯本地召回与模型输出边界，不需要任何模型配置。
import { describe, it, expect } from 'vitest'
import type { JournalQuestion, JournalRecord, JournalMemory } from '../../shared/types'
import { recall, parseTurn, dayString } from './journalRecall'

const question: JournalQuestion = {
  text: '上次讨论产品时担心什么',
  mode: 'ask',
  providerId: 1,
  sessionId: 3,
  selectedIds: [],
  excludedIds: [],
}
function row(id: number, body: string, day = '2025-12-31'): JournalRecord {
  return {
    id,
    body,
    day,
    title: '',
    allowed: 1,
    kind: 'user',
    state: 'saved',
    rev: 1,
    sessionId: 1,
    sources: [],
  }
}
const memory: JournalMemory = {
  day: '2025-12-31',
  id: 1,
  body: '做产品的顾虑',
  kind: 'summary',
  sessionId: 1,
  sources: [1, 2],
  status: 'draft',
  rev: 1,
}
const rows = [row(1, '想做产品'), row(2, '房贷')]
describe('日记跨会话召回', () => {
  for (const word of [
    '小王',
    '独立开发',
    '房贷',
    '旅行',
    '运动计划',
    '散步',
    '阅读',
    '上海',
    'AI Agent',
    '摄影',
  ]) {
    it('从旧会话召回' + word, () => {
      const records = Array.from({ length: 25 }, (_, i) => row(20 + i, '今天做了饭'))
      const result = recall(
        { ...question, text: '上次提到' + word + '是什么时候' },
        [...records, row(2, word)],
        []
      )
      expect(result.length).toBeLessThanOrEqual(8)
      expect(result[0].sourceIds).toEqual([2])
    })
  }
  it('跨年按本地日历筛选昨日和上月', () => {
    const now = new Date(2026, 0, 1)
    expect(dayString(now)).toBe('2026-01-01')
    for (const text of ['昨天', '上个月', '去年', '2025-12-31']) {
      expect(recall({ ...question, text }, [...rows, row(3, '产品', '2026-01-01')], [], now)).toHaveLength(2)
    }
  })
  it('撤回原文也排除引用过它的摘要和助手上下文', () => {
    const p = { ...question, excludedIds: [2] }
    const answer = { ...row(3, '回答'), sources: [2] }
    expect(recall(p, rows, [memory], new Date(), [answer]).flatMap((r) => r.sourceIds)).toEqual([1])
    expect(recall(question, rows.slice(0, 1), [memory])).toHaveLength(1)
  })
  it('长日记围绕关键词截取，不发送整篇', () => {
    const result = recall(question, [row(1, '空'.repeat(4000) + '产品')], [])
    expect(result[0].text).toContain('产品')
    expect(result[0].text.length).toBeLessThan(850)
  })
  it('不因评分低丢掉手选日记', () => {
    expect(recall({ ...question, selectedIds: [2] }, rows, [])[0].sourceIds).toEqual([2])
  })
})
describe('摘要和证据校验', () => {
  const snippets = recall(question, rows, [])
  const response = {
    answer: '有记录',
    summary: '之前提过产品',
    citations: ['S1'],
    evidence: [{ ref: 'S1', quote: '产品' }],
  }
  it('对照原文接受真实引用', () => {
    expect(parseTurn(JSON.stringify(response), '问题', snippets).cited).toEqual([1])
  })
  it('拒绝虚假编号、虚构引文和助手观点', () => {
    for (const data of [{ citations: ['S99'] }, { evidence: [{ ref: 'S1', quote: '明天辞职' }] }]) {
      expect(parseTurn(JSON.stringify({ ...response, ...data }), '问题', snippets).summary).toBe('')
    }
    expect(parseTurn(JSON.stringify(response), '问题', [{ ...snippets[0], answerId: 2 }]).summary).toBe('')
  })
  it('非结构化回复保留正文，不建立记忆', () => {
    expect(parseTurn('普通回复', '问题', [])).toMatchObject({ answer: '普通回复', summary: '', cited: [] })
  })
})
