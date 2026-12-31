// 日记数据访问。保存更正、派生内容与撤销操作必须在同一写事务中完成。
import { createHash, randomUUID } from 'node:crypto'
import type {
  JournalEntryInput,
  JournalFilter,
  JournalMemory,
  JournalQuestion,
  JournalRecord,
  JournalTarget,
  JournalSession,
} from '../../../shared/types'
import { getDatabase as db } from '../database'
import { dayString, check, type ParsedTurn } from '../../services/journalRecall'

const sql = (s: string) => db().prepare(s)
const write = <T>(fn: () => T) => db().transaction(fn).immediate()
const positive = (n: number) => Number.isSafeInteger(n) && n > 0
function offset(f: JournalFilter) {
  const n = f.offset ?? 0
  check(n === 0 || positive(n))
  return n
}
function conflict(): never {
  throw { code: 'JOURNAL_CONFLICT', message: '记录已变化，请重新打开' }
}
function affected(n: number) {
  if (n !== 1) conflict()
}
const fields = 'id,rev,kind,day,title,allowed,state,session_id sessionId'
function getRecord(id: number): JournalRecord {
  check(positive(id))
  const r = sql('SELECT ' + fields + ',body FROM journal_records WHERE id=?').get(id) as JournalRecord
  if (!r) conflict()
  r.sources = sql('SELECT record_id FROM journal_sources WHERE answer_id=? AND cited=1')
    .pluck()
    .all(id) as number[]
  return r
}
function insert(
  kind: JournalRecord['kind'],
  body: string,
  session: number | null,
  key: string | null,
  state: string,
  title = '',
  day = dayString()
) {
  const now = Date.now()
  const result =
    sql(`INSERT INTO journal_records(kind,body,session_id,turn_key,state,title,day,recorded_day,created_at,updated_at)
    VALUES(?,?,?,?,?,?,?,?,?,?)`).run(kind, body, session, key, state, title, day, dayString(), now, now)
  return Number(result.lastInsertRowid)
}
function memorySources(id: number) {
  return sql('SELECT record_id FROM journal_sources WHERE memory_id=? ORDER BY record_id')
    .pluck()
    .all(id) as number[]
}
function listMemories(f: JournalFilter): JournalMemory[] {
  const rows =
    sql(`SELECT m.id,m.rev,m.kind,m.status,m.body,r.day,r.session_id sessionId FROM journal_memories m
    JOIN journal_records r ON r.id=m.turn_id WHERE (? IS NULL OR r.session_id=?)
    ORDER BY m.id DESC LIMIT 50 OFFSET ?`).all(
      f.sessionId ?? null,
      f.sessionId ?? null,
      offset(f)
    ) as JournalMemory[]
  return rows.map((m) => ({ ...m, sources: memorySources(m.id) }))
}
// 先展开影响集合，避免外键级联后丢失跨会话的依赖关系。
function impact(target: JournalTarget) {
  check(positive(target.id))
  let sources: number[]
  if (target.kind === 'session') {
    check(!!sql('SELECT id FROM journal_sessions WHERE id=?').get(target.id))
    sources = sql("SELECT id FROM journal_records WHERE session_id=? AND kind='user' ORDER BY id")
      .pluck()
      .all(target.id) as number[]
  } else if (target.kind === 'memory') {
    if (!sql('SELECT id FROM journal_memories WHERE id=? AND rev=?').get(target.id, target.rev)) conflict()
    sources = memorySources(target.id)
  } else {
    const r = getRecord(target.id)
    if (target.kind !== 'entry' || r.kind !== 'entry' || r.rev !== target.rev) conflict()
    sources = [r.id]
  }
  const deps = sql(`SELECT s.memory_id,m.rev,s.answer_id,r.id,r.rev sourceRev
    FROM journal_records r LEFT JOIN journal_sources s ON s.record_id=r.id
    LEFT JOIN journal_memories m ON m.id=s.memory_id
    WHERE r.id IN (SELECT value FROM json_each(?)) ORDER BY r.id,s.rowid`).all(JSON.stringify(sources)) as {
    memory_id: number | null
    answer_id: number | null
  }[]
  const token = createHash('sha256')
    .update(JSON.stringify([target.kind, target.id, deps]))
    .digest('hex')
  return {
    token,
    sources,
    memories: new Set(deps.map((d) => d.memory_id).filter(Boolean)).size,
    answers: new Set(deps.map((d) => d.answer_id).filter(Boolean)).size,
  }
}
function invalidate(ids: number[]) {
  const arg = JSON.stringify(ids)
  const match = 'record_id IN (SELECT value FROM json_each(?))'
  sql(
    'DELETE FROM journal_memories WHERE id IN (SELECT memory_id FROM journal_sources WHERE ' + match + ')'
  ).run(arg)
  sql(`UPDATE journal_records SET body='',state='invalid',rev=rev+1 WHERE id IN
      (SELECT answer_id FROM journal_sources WHERE ${match})`).run(arg)
  sql(
    "DELETE FROM journal_sources WHERE answer_id IN (SELECT id FROM journal_records WHERE kind='assistant' AND state='invalid')"
  ).run()
}
export const journalRepo = {
  recover() {
    sql("UPDATE journal_records SET state='interrupted' WHERE state='pending'").run()
  },
  getRecord,
  listMemories,
  impact,
  listEntries(f: JournalFilter) {
    const q = f.search?.trim() ?? ''
    check(q.length <= 200)
    const rows = sql(`SELECT ${fields}, substr(body,1,100) body FROM journal_records
       WHERE ((?=1 AND kind IN ('entry','user') AND allowed=1) OR (?=0 AND kind='entry')) AND (?='' OR day=?) AND (instr(lower(title),lower(?)) OR instr(lower(body),lower(?)))
       ORDER BY day DESC,id DESC LIMIT 50 OFFSET ?`).all(
      +(f.sourcesOnly === true),
      +(f.sourcesOnly === true),
      f.day ?? '',
      f.day ?? '',
      q,
      q,
      offset(f)
    ) as JournalRecord[]
    return rows.map((r) => ({ ...r, sources: [] }))
  },
  saveEntry(p: JournalEntryInput) {
    check(
      /^\d{4}-\d\d-\d\d$/.test(p.day) &&
        Number.isFinite(Date.parse(p.day)) &&
        new Date(p.day).toISOString().slice(0, 10) === p.day
    )
    check(
      typeof p.title === 'string' &&
        p.title.length <= 120 &&
        typeof p.body === 'string' &&
        !!p.body.trim() &&
        p.body.length <= 100000
    )
    return write(() => {
      if (p.id === undefined) return getRecord(insert('entry', p.body, null, null, 'saved', p.title, p.day))
      check(positive(p.id))
      affected(
        sql(
          "UPDATE journal_records SET title=?,body=?,day=?,rev=rev+1,updated_at=? WHERE kind='entry' AND id=? AND rev=?"
        ).run(p.title, p.body, p.day, Date.now(), p.id, p.rev).changes
      )
      invalidate([p.id])
      return getRecord(p.id)
    })
  },
  createSession(): JournalSession {
    const id = Number(
      sql("INSERT INTO journal_sessions(title,created_at) VALUES('',?)").run(Date.now()).lastInsertRowid
    )
    return { id, title: '' }
  },
  listSessions(f: JournalFilter) {
    return sql(`SELECT s.id,coalesce((SELECT substr(body,1,40) FROM journal_records WHERE session_id=s.id AND kind='user' ORDER BY id LIMIT 1),'') title
      FROM journal_sessions s LEFT JOIN journal_records r ON r.session_id=s.id GROUP BY s.id ORDER BY coalesce(max(r.created_at),s.created_at) DESC,s.id DESC LIMIT 50 OFFSET ?`).all(
      offset(f)
    ) as JournalSession[]
  },
  getThread(f: JournalFilter) {
    check(positive(f.sessionId!))
    return (
      sql('SELECT id FROM journal_records WHERE session_id=? ORDER BY id DESC LIMIT 50 OFFSET ?')
        .pluck()
        .all(f.sessionId, offset(f)) as number[]
    )
      .reverse()
      .map(getRecord)
  },
  editMemory(p: { id: number; rev: number; body: string }) {
    check(typeof p.body === 'string' && !!p.body.trim() && p.body.length <= 2000)
    write(() => {
      affected(
        sql(
          "UPDATE journal_memories SET body=?,status='confirmed',rev=rev+1,updated_at=? WHERE id=? AND rev=?"
        ).run(p.body, Date.now(), p.id, p.rev).changes
      )
      // 先收集全部后继，再清除衍生项，避免级联删除截断依赖链。
      const successors = sql(`WITH RECURSIVE used(id) AS (
        SELECT turn_id FROM journal_context WHERE memory_id=?
        UNION
        SELECT c.turn_id FROM used u JOIN journal_records q ON q.id=u.id
        LEFT JOIN journal_memories m ON m.turn_id=u.id
        LEFT JOIN journal_records a ON a.turn_key=q.turn_key AND a.kind='assistant'
        JOIN journal_context c ON c.memory_id=m.id OR c.answer_id=a.id
      ) SELECT id FROM used`)
        .pluck()
        .all(p.id)
      const ids = JSON.stringify(successors)
      sql('DELETE FROM journal_memories WHERE turn_id IN (SELECT value FROM json_each(?))').run(ids)
      sql(`UPDATE journal_records SET body='',state='invalid',rev=rev+1 WHERE kind='assistant'
        AND turn_key IN (SELECT turn_key FROM journal_records WHERE id IN (SELECT value FROM json_each(?)))`).run(
        ids
      )
      sql(
        "DELETE FROM journal_sources WHERE answer_id IN (SELECT id FROM journal_records WHERE state='invalid')"
      ).run()
      sql('DELETE FROM journal_context WHERE turn_id IN (SELECT value FROM json_each(?))').run(ids)
    })
  },
  setAllowed(p: { id: number; rev: number; allowed: boolean }) {
    check(typeof p.allowed === 'boolean')
    write(() => {
      affected(
        sql("UPDATE journal_records SET allowed=?,rev=rev+1 WHERE id=? AND rev=? AND kind!='assistant'").run(
          +p.allowed,
          p.id,
          p.rev
        ).changes
      )
      invalidate([p.id])
    })
  },
  remove(p: JournalTarget & { token: string }) {
    write(() => {
      const plan = impact(p)
      if (plan.token !== p.token) conflict()
      invalidate(plan.sources)
      if (p.kind === 'memory')
        sql(
          'UPDATE journal_records SET allowed=0,rev=rev+1 WHERE id IN (SELECT value FROM json_each(?))'
        ).run(JSON.stringify(plan.sources))
      else if (p.kind === 'entry') sql('DELETE FROM journal_records WHERE id=?').run(p.id)
      else sql('DELETE FROM journal_sessions WHERE id=?').run(p.id)
    })
  },
  recentReplies(session: number) {
    const replies = sql(
      "SELECT id,body,day,rev FROM journal_records WHERE session_id=? AND kind='assistant' AND state!='invalid' ORDER BY id DESC LIMIT 3"
    ).all(session) as JournalRecord[]
    for (const r of replies)
      r.sources = sql('SELECT record_id FROM journal_sources WHERE answer_id=?').pluck().all(r.id) as number[]
    return replies.filter((r) => r.sources.length)
  },
  // 从全部历史要点召回，避免只看最近一页而遗漏更早的更正。
  recallNotes() {
    const rows = sql(`SELECT m.id,m.rev,m.kind,m.status,m.body,r.day,r.session_id sessionId,
      json_group_array(s.record_id) records FROM journal_memories m JOIN journal_records r ON r.id=m.turn_id
      JOIN journal_sources s ON m.id=s.memory_id GROUP BY m.id ORDER BY m.id DESC`).all() as (JournalMemory & {
      records: string
    })[]
    return rows.map((m) => ({ ...m, sources: JSON.parse(m.records) as number[] }))
  },
  *candidates() {
    yield* sql(
      `SELECT ${fields},body FROM journal_records WHERE allowed=1 AND kind!='assistant' ORDER BY id DESC`
    ).iterate() as Iterable<JournalRecord>
  },
  contextRevs(items: { memoryId?: number; answerId?: number }[]) {
    return items.map((s) =>
      s.memoryId
        ? sql('SELECT rev FROM journal_memories WHERE id=?').pluck().get(s.memoryId)
        : s.answerId
          ? getRecord(s.answerId).rev
          : null
    )
  },
  validateQuestion(p: JournalQuestion) {
    check(!!sql('SELECT id FROM journal_sessions WHERE id=?').get(p.sessionId))
    if (p.mode === 'ask') {
      check(!p.turnId)
      return
    }
    const turn = getRecord(p.turnId!)
    check(
      turn.allowed === 1 && turn.sessionId === p.sessionId && turn.kind === 'user' && turn.body === p.text
    )
    check(
      p.mode === 'retry'
        ? turn.state === 'interrupted'
        : p.mode === 'summarize' && turn.state === 'unverified'
    )
  },
  begin(p: JournalQuestion) {
    return write(() => {
      journalRepo.validateQuestion(p)
      if (p.turnId) {
        affected(sql("UPDATE journal_records SET state='pending' WHERE id=?").run(p.turnId).changes)
        return p.turnId
      }
      return insert('user', p.text, p.sessionId, randomUUID(), 'pending')
    })
  },
  interrupt(id: number, summary: boolean) {
    sql("UPDATE journal_records SET state=? WHERE id=? AND state='pending'").run(
      summary ? 'unverified' : 'interrupted',
      id
    )
  },
  commit(
    id: number,
    summaryOnly: boolean,
    result: ParsedTurn,
    ids: number[],
    context: { memoryId?: number; answerId?: number }[]
  ) {
    write(() => {
      const r = getRecord(id)
      if (!r.allowed || r.state !== 'pending') conflict()
      const key = sql('SELECT turn_key FROM journal_records WHERE id=?').pluck().get(id) as string
      for (const item of context) {
        if (item.memoryId || item.answerId)
          sql('INSERT INTO journal_context(turn_id,memory_id,answer_id) VALUES(?,?,?)').run(
            id,
            item.memoryId ?? null,
            item.answerId ?? null
          )
      }
      const link = sql(
        'INSERT INTO journal_sources(record_id,source_rev,memory_id,answer_id,cited) VALUES(?,?,?,?,?)'
      )
      const sources = [...new Set([id, ...ids])].map(getRecord)
      const attach = (memory: number | null, answer: number | null) => {
        for (const source of sources) {
          if (!source.allowed) conflict()
          link.run(
            source.id,
            source.rev,
            memory,
            answer,
            +(result.cited.includes(source.id) || source.id === id)
          )
        }
      }
      if (!summaryOnly)
        attach(
          null,
          insert('assistant', result.answer, r.sessionId, key, result.summary ? 'saved' : 'unverified')
        )
      for (const kind of ['summary', 'open'] as const) {
        if (!result[kind]) continue
        const m = sql('INSERT INTO journal_memories(turn_id,kind,body,updated_at) VALUES(?,?,?,?)').run(
          id,
          kind,
          result[kind],
          Date.now()
        )
        attach(Number(m.lastInsertRowid), null)
      }
      sql('UPDATE journal_records SET state=? WHERE id=?').run(result.summary ? 'saved' : 'unverified', id)
    })
  },
}
