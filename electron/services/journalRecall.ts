// 本地日历、短语匹配与回复证据校验。此模块不依赖数据库或网络。
import type { JournalRecord, JournalPreview, JournalQuestion, JournalMemory } from '../../shared/types'

export function check(ok: unknown): asserts ok {
  if (!ok) throw { code: 'INVALID_PARAMS', message: '请检查输入内容和选中记录' }
}
export function dayString(d = new Date()) {
  return [
    d.getFullYear(),
    String(d.getMonth() + 1).padStart(2, '0'),
    String(d.getDate()).padStart(2, '0'),
  ].join('-')
}
function period(text: string, now: Date) {
  const y = now.getFullYear(),
    m = now.getMonth(),
    d = now.getDate()
  if (/昨天|昨日|yesterday/i.test(text)) return [dayString(new Date(y, m, d - 1)), dayString(now)]
  if (/上个月|上月|先月|last month/i.test(text))
    return [dayString(new Date(y, m - 1, 1)), dayString(new Date(y, m, 1))]
  if (/去年|last year/i.test(text)) return [y - 1 + '-01-01', y + '-01-01']
  const days = text.match(/\d{4}-\d\d-\d\d/g)
  return days ? [days[0], (days[1] || days[0]) + '~'] : null
}
type Snippet = JournalPreview['snippets'][number]
export function recall(
  p: JournalQuestion,
  rows: Iterable<JournalRecord>,
  notes: JournalMemory[],
  now = new Date(),
  replies: JournalRecord[] = []
) {
  const range = period(p.text, now)
  const terms = new Set<string>()
  for (const word of p.text.toLowerCase().match(/[\p{Script=Han}]+|[\p{L}\d]+/gu) ?? []) {
    if (word.length > 1) terms.add(word)
    if (/[\p{Script=Han}]/u.test(word))
      for (let i = 1; i < word.length; i++) terms.add(word.slice(i - 1, i + 1))
  }
  // 限制超长问题的单篇匹配次数，避免阻塞桌面进程。
  const keywords = Array.from(terms).slice(0, 40)
  const top: (Snippet & { score: number })[] = []
  const chosen = new Set(p.selectedIds)
  const excluded = new Set(p.excludedIds)
  function consider(
    id: number,
    day: string,
    session: number | null,
    text: string,
    sourceIds: number[],
    bonus: number,
    context: Pick<Snippet, 'memoryId' | 'answerId'> = {}
  ) {
    const pinned = id > 0 && chosen.has(id)
    if (sourceIds.some((n) => excluded.has(n) || n === p.turnId)) return
    if (!pinned && range && (day < range[0] || day >= range[1])) return
    let score = bonus + (session === p.sessionId ? 3 : 0)
    let position = 0,
      longest = 0
    const normalized = text.toLowerCase()
    for (const term of keywords) {
      const hit = normalized.indexOf(term)
      if (hit < 0) continue
      if (term.length > longest) {
        position = hit
        longest = term.length
      }
      score += Math.min(term.length, 12) * 2
    }
    if (
      !pinned &&
      !range &&
      !longest &&
      session !== p.sessionId &&
      !/上次|之前|继续|前回|last time/i.test(p.text)
    )
      return
    if (pinned) score = 1e9
    if (top.length === 8 && top[7].score >= score) return
    const start = Math.max(0, position - 180)
    top.push({
      ...context,
      ref: '',
      text:
        day +
        ' ' +
        (start ? '…' : '') +
        text.slice(start, start + 800) +
        (text.length > start + 800 ? '…' : ''),
      sourceIds,
      score,
    })
    top.sort((a, b) => b.score - a.score)
    if (top.length > 8) top.pop()
  }
  const dates = new Map<number, string>()
  const needed = new Set(notes.flatMap((m) => m.sources))
  for (const r of rows) {
    if (r.allowed !== 1 || r.kind === 'assistant') continue
    if (needed.has(r.id)) dates.set(r.id, r.day)
    consider(
      r.id,
      r.day,
      r.sessionId,
      (r.kind === 'entry' ? '日记 ' + r.title : '用户发言') + '\n' + r.body,
      [r.id],
      0
    )
  }
  for (const n of notes) {
    if (n.sources.length && n.sources.every((id) => dates.has(id)))
      consider(
        -n.id,
        n.day,
        n.sessionId,
        (n.status === 'confirmed' ? '用户确认' : 'AI 整理（仅作线索）') + ' ' + n.body,
        n.sources,
        n.status === 'confirmed' ? 6 : n.kind === 'open' ? 2 : 1,
        { memoryId: n.id }
      )
  }
  for (const r of replies)
    consider(0, r.day, p.sessionId, '助手回复（不是用户事实） ' + r.body, r.sources, 2, { answerId: r.id })
  return top.map(({ text, sourceIds, memoryId, answerId }, i) => ({
    text,
    sourceIds,
    memoryId,
    answerId,
    ref: 'S' + (i + 1),
  }))
}
export interface ParsedTurn {
  answer: string
  summary: string
  open: string
  cited: number[]
}
export function parseTurn(raw: string, question: string, items: Snippet[]): ParsedTurn {
  const fallback = { answer: raw, summary: '', open: '', cited: [] }
  try {
    const data = JSON.parse(raw.trim().replace(/^```(?:json)?\s*|\s*```$/gi, ''))
    if (typeof data.answer !== 'string' || !data.answer.trim()) return fallback
    fallback.answer = data.answer
    const refs = new Map(items.map((i) => [i.ref, i]))
    if (!Array.isArray(data.citations) || data.citations.some((s: string) => s !== 'Q' && !refs.has(s)))
      return fallback
    if (
      typeof data.summary !== 'string' ||
      !data.summary.trim() ||
      data.summary.length > 2000 ||
      !Array.isArray(data.evidence) ||
      !data.evidence.length ||
      !data.evidence.every(
        (e: { ref: string; quote: string }) =>
          typeof e.quote === 'string' &&
          e.quote.trim() &&
          (e.ref === 'Q'
            ? question
            : refs.get(e.ref)?.answerId || refs.get(e.ref)?.memoryId
              ? undefined
              : refs.get(e.ref)?.text
          )?.includes(e.quote)
      )
    )
      return fallback
    return {
      answer: data.answer,
      summary: data.summary,
      open: typeof data.open === 'string' ? data.open.slice(0, 2000) : '',
      cited: data.citations.flatMap((s: string) => refs.get(s)?.sourceIds ?? []),
    }
  } catch {
    return fallback
  }
}
