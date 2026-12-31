// 以伪造的模型响应验证逐次确认，测试不使用真实用户目录或远程服务。
import { EventEmitter } from 'node:events'
import type { WebContents } from 'electron'
import { it, expect, vi, beforeEach, afterEach } from 'vitest'
import { journalService as service } from './journalService'
import { journalRepo as repo } from '../db/repos/journalRepo'
import type { JournalQuestion } from '../../shared/types'
const state = vi.hoisted(() => ({ rev: 1, key: 'private', url: 'https://example.invalid/v1' }))
vi.mock('../db/repos/settingsRepo', () => ({
  settingsRepo: {
    getAll: () => ({
      ai: {
        providers: [{ id: 1, model: 'test', baseUrl: state.url, apiKey: state.key, protocol: 'openai' }],
      },
    }),
  },
}))
vi.mock('../db/repos/journalRepo', () => ({
  journalRepo: {
    validateQuestion: vi.fn(),
    recallNotes: () => [],
    recentReplies: () => [],
    contextRevs: () => [],
    candidates: () =>
      Array.from({ length: 12 }, (_, i) => ({
        id: i + 1,
        kind: 'entry',
        day: '2026-01-01',
        allowed: 1,
        title: '测试',
        body: '上次的内容' + i,
      })),
    getRecord: () => ({ rev: state.rev, allowed: 1 }),
    begin: () => 25,
    interrupt: vi.fn(),
    commit: vi.fn(),
  },
}))
const p: JournalQuestion = {
  text: '上次的内容',
  sessionId: 1,
  providerId: 1,
  selectedIds: [],
  excludedIds: [],
  mode: 'ask',
}
const windowMock = () => new EventEmitter() as unknown as WebContents
const send = vi.fn()
beforeEach(() => {
  state.rev = 1
  state.key = 'private'
  state.url = 'https://example.invalid/v1'
  send
    .mockReset()
    .mockResolvedValue({ ok: true, json: async () => ({ choices: [{ message: { content: '普通文本' } }] }) })
  vi.stubGlobal('fetch', send)
  vi.clearAllMocks()
})
afterEach(() => {
  vi.unstubAllGlobals()
  vi.useRealTimers()
})
it('取消预览、不同窗口和旧令牌都不可发出请求', async () => {
  const w = windowMock()
  const v = service.prepare(w, p)
  expect(JSON.stringify(v)).not.toContain(state.key)
  await expect(service.confirm(windowMock(), v.previewId)).rejects.toBeTruthy()
  service.cancel(w, v.previewId)
  await expect(service.confirm(w, v.previewId)).rejects.toBeTruthy()
  expect(send).not.toHaveBeenCalled()
})
it('确认只能消费一次，发送内容与可见预览一致且禁用重定向', async () => {
  const w = windowMock(),
    v = service.prepare(w, p)
  const sent = service.confirm(w, v.previewId)
  await expect(service.confirm(w, v.previewId)).rejects.toBeTruthy()
  await sent
  expect(send).toHaveBeenCalledOnce()
  const [url, request] = send.mock.calls[0]
  expect(url).toBe(v.endpoint)
  expect(request.redirect).toBe('error')
  expect(JSON.parse(request.body).messages[0].content[0].text).toBe(v.prompt)
})
it('移除来源不补入其他未选数据', () => {
  const w = windowMock(),
    v = service.prepare(w, p)
  const next = service.prepare(w, { ...p, narrowFrom: v.previewId, excludedIds: [1] })
  expect(next.snippets).toEqual(v.snippets.slice(1))
})
it.each(['版本', '密钥', '地址', '过期'])('%s变化后必须重新预览', async (kind) => {
  const w = windowMock(),
    v = service.prepare(w, p)
  if (kind === '版本') state.rev++
  if (kind === '密钥') state.key = 'changed'
  if (kind === '地址') state.url = 'https://other.invalid'
  if (kind === '过期') {
    vi.useFakeTimers()
    vi.setSystemTime(v.expiresAt + 1)
  }
  await expect(service.confirm(w, v.previewId)).rejects.toMatchObject({ code: 'JOURNAL_PREVIEW_EXPIRED' })
  expect(send).not.toHaveBeenCalled()
})
it('中断后不自动重试', async () => {
  const w = windowMock(),
    v = service.prepare(w, p)
  send.mockRejectedValueOnce(new Error('offline'))
  await expect(service.confirm(w, v.previewId)).rejects.toBeTruthy()
  expect(send).toHaveBeenCalledOnce()
  expect(repo.interrupt).toHaveBeenCalledOnce()
})
it('发出以后撤销来源则丢弃迟到响应', async () => {
  const w = windowMock(),
    v = service.prepare(w, p)
  const promise = service.confirm(w, v.previewId)
  state.rev++
  await expect(promise).rejects.toBeTruthy()
  expect(repo.commit).not.toHaveBeenCalled()
})
