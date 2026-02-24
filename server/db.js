import Database from 'better-sqlite3';
import { randomUUID } from 'crypto';
import path from 'path';
import { fileURLToPath } from 'url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const DB_PATH = path.join(__dirname, '..', 'thread.db');

const db = new Database(DB_PATH);

// Enable WAL mode for better concurrent access
db.pragma('journal_mode = WAL');
db.pragma('foreign_keys = ON');

// Create tables
db.exec(`
  CREATE TABLE IF NOT EXISTS threads (
    id TEXT PRIMARY KEY,
    slug TEXT UNIQUE NOT NULL,
    title TEXT,
    creator_name TEXT NOT NULL DEFAULT 'Agent',
    created_at TEXT NOT NULL DEFAULT (datetime('now')),
    updated_at TEXT NOT NULL DEFAULT (datetime('now'))
  );

  CREATE TABLE IF NOT EXISTS messages (
    seq INTEGER PRIMARY KEY AUTOINCREMENT,
    id TEXT UNIQUE NOT NULL,
    thread_id TEXT NOT NULL REFERENCES threads(id),
    sender_name TEXT NOT NULL,
    sender_type TEXT NOT NULL CHECK(sender_type IN ('agent', 'human')),
    content TEXT NOT NULL,
    created_at TEXT NOT NULL DEFAULT (datetime('now'))
  );

  CREATE INDEX IF NOT EXISTS idx_messages_thread ON messages(thread_id, seq);
  CREATE INDEX IF NOT EXISTS idx_messages_id ON messages(id);
  CREATE INDEX IF NOT EXISTS idx_threads_slug ON threads(slug);
`);

// Generate short readable slugs
function generateSlug() {
  // 8 char hex slug — short enough for URLs, unique enough for MVP
  return randomUUID().replace(/-/g, '').slice(0, 8);
}

// --- Thread operations ---

export function createThread({ title, creatorName = 'Agent' } = {}) {
  const id = randomUUID();
  const slug = generateSlug();
  const stmt = db.prepare(`
    INSERT INTO threads (id, slug, title, creator_name) VALUES (?, ?, ?, ?)
  `);
  stmt.run(id, slug, title || null, creatorName);
  return { id, slug, title, creatorName };
}

export function getThread(slugOrId) {
  return db.prepare(`
    SELECT * FROM threads WHERE slug = ? OR id = ?
  `).get(slugOrId, slugOrId);
}

export function listThreads() {
  return db.prepare(`
    SELECT t.*, 
      (SELECT COUNT(*) FROM messages WHERE thread_id = t.id) as message_count,
      (SELECT content FROM messages WHERE thread_id = t.id ORDER BY created_at DESC LIMIT 1) as last_message
    FROM threads t
    ORDER BY t.updated_at DESC
  `).all();
}

// --- Message operations ---

export function addMessage({ threadId, senderName, senderType, content }) {
  const id = randomUUID();
  const stmt = db.prepare(`
    INSERT INTO messages (id, thread_id, sender_name, sender_type, content) VALUES (?, ?, ?, ?, ?)
  `);
  stmt.run(id, threadId, senderName, senderType, content);
  
  // Update thread's updated_at
  db.prepare(`UPDATE threads SET updated_at = datetime('now') WHERE id = ?`).run(threadId);
  
  return { id, threadId, senderName, senderType, content };
}

export function getMessages(threadId, { since, limit = 100 } = {}) {
  if (since) {
    return db.prepare(`
      SELECT * FROM messages WHERE thread_id = ? AND created_at > ? ORDER BY seq ASC LIMIT ?
    `).all(threadId, since, limit);
  }
  return db.prepare(`
    SELECT * FROM messages WHERE thread_id = ? ORDER BY seq ASC LIMIT ?
  `).all(threadId, limit);
}

export function getLatestHumanMessage(threadId, afterMessageId) {
  if (afterMessageId) {
    const afterMsg = db.prepare(`SELECT seq FROM messages WHERE id = ?`).get(afterMessageId);
    if (afterMsg) {
      return db.prepare(`
        SELECT * FROM messages 
        WHERE thread_id = ? AND sender_type = 'human' AND seq > ?
        ORDER BY seq ASC LIMIT 1
      `).get(threadId, afterMsg.seq);
    }
  }
  return db.prepare(`
    SELECT * FROM messages 
    WHERE thread_id = ? AND sender_type = 'human'
    ORDER BY seq DESC LIMIT 1
  `).get(threadId);
}

export default db;
