// SQLite 初始化与版本迁移
// 对应设计文档 §5

import Database from 'better-sqlite3'
import path from 'node:path'
import fs from 'node:fs'

let db: Database.Database | null = null

/**
 * 判断表是否已有指定列。
 * SQLite 的 ALTER TABLE ADD COLUMN 不幂等：进程若在「列已提交、user_version 未写入」之间被强杀，
 * 下次启动会重复执行同一迁移并抛 duplicate column name，导致 initDatabase 失败、窗口永不创建。
 * 因此每条 ADD COLUMN 迁移都要先查列、已存在则跳过，让半迁移状态能自愈。
 */
function hasColumn(db: Database.Database, table: string, column: string): boolean {
  const columns = db.pragma(`table_info(${table})`) as Array<{ name: string }>
  return columns.some((c) => c.name === column)
}

const SPACE_SCHEMA_VERSION = 8

const MIGRATIONS: Array<(db: Database.Database) => void> = [
  // v1: 初始建表
  (db) => {
    db.exec(`
      CREATE TABLE IF NOT EXISTS books (
        id             INTEGER PRIMARY KEY AUTOINCREMENT,
        title          TEXT    NOT NULL,
        file_path      TEXT    NOT NULL UNIQUE,
        file_size      INTEGER NOT NULL,
        total_pages    INTEGER NOT NULL DEFAULT 0,
        cover_path     TEXT,
        added_at       INTEGER NOT NULL,
        last_opened_at INTEGER
      );

      CREATE TABLE IF NOT EXISTS reading_progress (
        book_id    INTEGER PRIMARY KEY REFERENCES books(id) ON DELETE CASCADE,
        page       INTEGER NOT NULL,
        mode       TEXT    NOT NULL DEFAULT 'single',
        direction  TEXT    NOT NULL DEFAULT 'rtl',
        zoom_mode  TEXT    NOT NULL DEFAULT 'fitWidth',
        zoom_scale REAL    NOT NULL DEFAULT 1,
        updated_at INTEGER NOT NULL
      );

      CREATE TABLE IF NOT EXISTS settings (
        key   TEXT PRIMARY KEY,
        value TEXT NOT NULL
      );

      CREATE INDEX IF NOT EXISTS idx_books_last_opened ON books(last_opened_at DESC);
    `)
  },

  // v2: 合集（书单归属，books.collectionId 为 NULL 表示未分组）
  (db) => {
    db.exec(`
      CREATE TABLE IF NOT EXISTS collections (
        id         INTEGER PRIMARY KEY AUTOINCREMENT,
        title      TEXT    NOT NULL,
        created_at INTEGER NOT NULL
      );
    `)
    if (!hasColumn(db, 'books', 'collection_id')) {
      db.exec('ALTER TABLE books ADD COLUMN collection_id INTEGER REFERENCES collections(id);')
    }
    db.exec('CREATE INDEX IF NOT EXISTS idx_books_collection ON books(collection_id);')
  },

  // v3: EPUB 阅读进度（CFI 定位 + 百分比；PDF 书两列保持 NULL）
  (db) => {
    if (!hasColumn(db, 'reading_progress', 'cfi')) {
      db.exec('ALTER TABLE reading_progress ADD COLUMN cfi TEXT;')
    }
    if (!hasColumn(db, 'reading_progress', 'percentage')) {
      db.exec('ALTER TABLE reading_progress ADD COLUMN percentage REAL;')
    }
  },

  // v4: 阅读时长统计（日粒度聚合：每本书每天一行，毫秒累加；删书级联清除）
  (db) => {
    db.exec(`
      CREATE TABLE IF NOT EXISTS reading_stats (
        book_id     INTEGER NOT NULL REFERENCES books(id) ON DELETE CASCADE,
        day         TEXT    NOT NULL,
        duration_ms INTEGER NOT NULL DEFAULT 0,
        updated_at  INTEGER NOT NULL,
        PRIMARY KEY (book_id, day)
      );

      CREATE INDEX IF NOT EXISTS idx_reading_stats_day ON reading_stats(day);
    `)
  },

  // v5: 纵向双页行内页序（ltr / rtl；NULL 视为左→右）
  (db) => {
    if (!hasColumn(db, 'reading_progress', 'row_order')) {
      db.exec('ALTER TABLE reading_progress ADD COLUMN row_order TEXT;')
    }
  },

  // v6: AI 框选翻译记录（矩形为相对单页显示盒的 0~1 比例，不随缩放/单双页失效；删书级联清除）
  (db) => {
    db.exec(`
      CREATE TABLE IF NOT EXISTS ai_translations (
        id         INTEGER PRIMARY KEY AUTOINCREMENT,
        book_id    INTEGER NOT NULL REFERENCES books(id) ON DELETE CASCADE,
        page       INTEGER NOT NULL,
        rect_x     REAL    NOT NULL,
        rect_y     REAL    NOT NULL,
        rect_w     REAL    NOT NULL,
        rect_h     REAL    NOT NULL,
        text       TEXT    NOT NULL,
        font_ratio REAL    NOT NULL DEFAULT 0.06,
        collapsed  INTEGER NOT NULL DEFAULT 0,
        created_at INTEGER NOT NULL
      );

      CREATE INDEX IF NOT EXISTS idx_ai_translations_book_page ON ai_translations(book_id, page);
    `)
  },

  // v7: 单本双页封面设置（NULL = 跟随全局设置；0 = 封面与第 1 页并排，1 = 封面单独成页）
  (db) => {
    if (!hasColumn(db, 'reading_progress', 'cover_single_page')) {
      db.exec('ALTER TABLE reading_progress ADD COLUMN cover_single_page INTEGER;')
    }
  },
  // v8: 用户空间与顶层项目归属
  (db) => db.exec(`
    CREATE TABLE spaces (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      title TEXT NOT NULL UNIQUE,
      created_at INTEGER NOT NULL
    );
    ALTER TABLE collections ADD COLUMN space_id INTEGER REFERENCES spaces(id) ON DELETE SET NULL;
    ALTER TABLE books ADD COLUMN space_id INTEGER REFERENCES spaces(id) ON DELETE SET NULL
      CHECK (collection_id IS NULL OR space_id IS NULL);
    CREATE INDEX idx_collections_space_id ON collections(space_id);
    CREATE INDEX idx_books_space_id ON books(space_id);
  `),
  // v9: 个人日记、会话和可撤销的来源
  db => db.exec(`
    CREATE TABLE journal_sessions (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      title TEXT NOT NULL DEFAULT '新对话',
      created_at INTEGER NOT NULL
    );
    CREATE TABLE journal_records (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      stable_id TEXT NOT NULL UNIQUE DEFAULT (lower(hex(randomblob(16)))),
      recorded_day TEXT NOT NULL,
      session_id INTEGER REFERENCES journal_sessions(id) ON DELETE CASCADE,
      kind TEXT NOT NULL CHECK(kind IN ('entry','user','assistant')),
      day TEXT NOT NULL, title TEXT NOT NULL DEFAULT '', body TEXT NOT NULL,
      rev INTEGER NOT NULL DEFAULT 1,
      allowed INTEGER NOT NULL DEFAULT 1 CHECK(allowed IN (0,1)),
      turn_key TEXT, state TEXT NOT NULL DEFAULT 'saved',
      created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL,
      CHECK((kind='entry' AND session_id IS NULL AND turn_key IS NULL)
         OR (kind<>'entry' AND session_id IS NOT NULL AND turn_key IS NOT NULL)),
      UNIQUE(turn_key,kind)
    );
    CREATE INDEX journal_day ON journal_records(kind,day,id);
    CREATE INDEX journal_thread ON journal_records(session_id,id);
    CREATE TABLE journal_memories (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      turn_id INTEGER NOT NULL REFERENCES journal_records(id) ON DELETE CASCADE,
      kind TEXT NOT NULL CHECK(kind IN ('summary','open','fact')),
      body TEXT NOT NULL, status TEXT NOT NULL DEFAULT 'draft',
      rev INTEGER NOT NULL DEFAULT 1, updated_at INTEGER NOT NULL,
      UNIQUE(turn_id,kind)
    );
    CREATE TABLE journal_sources (
      record_id INTEGER NOT NULL REFERENCES journal_records(id) ON DELETE CASCADE,
      source_rev INTEGER NOT NULL,
      memory_id INTEGER REFERENCES journal_memories(id) ON DELETE CASCADE,
      answer_id INTEGER REFERENCES journal_records(id) ON DELETE CASCADE,
      cited INTEGER NOT NULL DEFAULT 0,
      CHECK((memory_id IS NULL) <> (answer_id IS NULL))
    );
    CREATE INDEX journal_origin ON journal_sources(record_id,source_rev);
    CREATE UNIQUE INDEX journal_mem_src ON journal_sources(memory_id,record_id);
    CREATE UNIQUE INDEX journal_ans_src ON journal_sources(answer_id,record_id);
    CREATE TABLE journal_context (
      turn_id INTEGER NOT NULL REFERENCES journal_records(id) ON DELETE CASCADE,
      memory_id INTEGER REFERENCES journal_memories(id) ON DELETE CASCADE,
      answer_id INTEGER REFERENCES journal_records(id) ON DELETE CASCADE,
      CHECK((memory_id IS NULL) <> (answer_id IS NULL))
    );
    CREATE INDEX journal_context_memory ON journal_context(memory_id);
    CREATE INDEX journal_context_answer ON journal_context(answer_id);
  `),
]

/** 识别旧版写低版本号后遗留的完整 v8 结构。 */
function hasSpaceSchema(db: Database.Database): boolean {
  const rows = db.prepare(`
    SELECT name, sql FROM sqlite_schema
    WHERE name IN ('spaces', 'books', 'collections', 'idx_books_space_id', 'idx_collections_space_id')
  `).all() as Array<{ name: string; sql: string }>
  const schema = new Map(rows.map(({ name, sql }) => [name, sql.toLowerCase().replace(/\s+/g, ' ')]))
  const spaceReference = 'space_id integer references spaces(id) on delete set null'
  return !!(
    schema.get('spaces')?.includes('id integer primary key autoincrement, title text not null unique, created_at integer not null') &&
    schema.get('books')?.includes(spaceReference + ' check (collection_id is null or space_id is null)') &&
    schema.get('collections')?.includes(spaceReference) &&
    schema.get('idx_books_space_id')?.endsWith(' on books(space_id)') &&
    schema.get('idx_collections_space_id')?.endsWith(' on collections(space_id)')
  )
}

/**
 * 初始化数据库连接，并按 PRAGMA user_version 顺序执行增量迁移。
 * @param userDataDir Electron app.getPath('userData') 返回的目录
 */
export function initDatabase(userDataDir: string): Database.Database {
  if (db) return db

  fs.mkdirSync(userDataDir, { recursive: true })
  const dbPath = path.join(userDataDir, 'library.db')

  const instance = new Database(dbPath)
  try {
    instance.pragma('journal_mode = WAL')
    instance.pragma('foreign_keys = ON')

    // 写锁内读版本，避免同时启动的实例重复迁移。DDL 与版本号随同一事务提交。
    instance.transaction(() => {
      const currentVersion = instance.pragma('user_version', { simple: true }) as number
      if (currentVersion >= MIGRATIONS.length) return

      for (let version = currentVersion + 1; version <= MIGRATIONS.length; version++) {
        // 旧版可能只写低了版本号，已经完整落库的 v8 不必重建。
        if (version === SPACE_SCHEMA_VERSION && hasSpaceSchema(instance)) continue
        MIGRATIONS[version - 1](instance)
      }
      instance.pragma(`user_version = ${MIGRATIONS.length}`)
    }).immediate()
  } catch (error) {
    instance.close()
    throw error
  }

  db = instance
  return db
}

export function getDatabase(): Database.Database {
  if (!db) {
    throw new Error('Database not initialized. Call initDatabase() first.')
  }
  return db
}

export function closeDatabase(): void {
  db?.close()
  db = null
}
