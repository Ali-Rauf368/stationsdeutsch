import { mkdirSync } from "node:fs";
import { dirname } from "node:path";
import { DatabaseSync } from "node:sqlite";

// Each entry runs once, in order. Never edit a released entry: add a new one.
const MIGRATIONS = [
  `CREATE TABLE users (
     id INTEGER PRIMARY KEY,
     email TEXT NOT NULL UNIQUE COLLATE NOCASE,
     name TEXT NOT NULL,
     password_hash TEXT NOT NULL,
     daily_new INTEGER NOT NULL DEFAULT 10,
     timezone TEXT NOT NULL,
     created_at INTEGER NOT NULL
   ) STRICT;
   CREATE TABLE sessions (
     token_hash TEXT PRIMARY KEY,
     user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
     expires_at INTEGER NOT NULL
   ) STRICT;
   CREATE INDEX sessions_user ON sessions(user_id);
   CREATE TABLE cards (
     user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
     word_id INTEGER NOT NULL,
     ease REAL NOT NULL,
     interval_days INTEGER NOT NULL,
     reps INTEGER NOT NULL,
     lapses INTEGER NOT NULL,
     due_at INTEGER NOT NULL,
     introduced_on TEXT NOT NULL,
     PRIMARY KEY (user_id, word_id)
   ) STRICT, WITHOUT ROWID;
   CREATE INDEX cards_due ON cards(user_id, due_at);
   CREATE TABLE reviews (
     user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
     id TEXT NOT NULL,
     word_id INTEGER NOT NULL,
     rating TEXT NOT NULL CHECK (rating IN ('again','hard','good','easy')),
     reviewed_at INTEGER NOT NULL,
     local_date TEXT NOT NULL,
     PRIMARY KEY (user_id, id)
   ) STRICT, WITHOUT ROWID;
   CREATE INDEX reviews_date ON reviews(user_id, local_date);
   CREATE TABLE quizzes (
     id TEXT PRIMARY KEY,
     user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
     mode TEXT NOT NULL,
     created_at INTEGER NOT NULL
   ) STRICT;
   CREATE INDEX quizzes_user ON quizzes(user_id, created_at);
   CREATE TABLE quiz_questions (
     quiz_id TEXT NOT NULL REFERENCES quizzes(id) ON DELETE CASCADE,
     position INTEGER NOT NULL,
     word_id INTEGER NOT NULL,
     correct INTEGER,
     PRIMARY KEY (quiz_id, position)
   ) STRICT, WITHOUT ROWID;`,
  // Offline reviews can arrive late, so each card remembers its newest one.
  `ALTER TABLE cards ADD COLUMN last_reviewed_at INTEGER NOT NULL DEFAULT 0;
   UPDATE cards SET last_reviewed_at = COALESCE(
     (SELECT MAX(r.reviewed_at) FROM reviews r WHERE r.user_id = cards.user_id AND r.word_id = cards.word_id), 0);
   CREATE TABLE classes (
     id INTEGER PRIMARY KEY,
     owner_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
     name TEXT NOT NULL,
     code TEXT NOT NULL UNIQUE,
     created_at INTEGER NOT NULL
   ) STRICT;
   CREATE INDEX classes_owner ON classes(owner_id);
   CREATE TABLE class_members (
     class_id INTEGER NOT NULL REFERENCES classes(id) ON DELETE CASCADE,
     user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
     joined_at INTEGER NOT NULL,
     PRIMARY KEY (class_id, user_id)
   ) STRICT, WITHOUT ROWID;
   CREATE INDEX class_members_user ON class_members(user_id);
   CREATE TABLE assignments (
     id INTEGER PRIMARY KEY,
     class_id INTEGER NOT NULL REFERENCES classes(id) ON DELETE CASCADE,
     category TEXT NOT NULL,
     due_on TEXT NOT NULL,
     UNIQUE (class_id, category)
   ) STRICT;`,
];

export function openDatabase(path: string): DatabaseSync {
  if (path !== ":memory:") mkdirSync(dirname(path), { recursive: true });
  const db = new DatabaseSync(path);
  db.exec("PRAGMA busy_timeout = 5000; PRAGMA journal_mode = WAL; PRAGMA synchronous = FULL; PRAGMA foreign_keys = ON;");
  transaction(db, () => {
    const { user_version: version } = db.prepare("PRAGMA user_version").get() as { user_version: number };
    if (version > MIGRATIONS.length) throw new Error("The database was created by a newer version of this app");
    for (const sql of MIGRATIONS.slice(version)) db.exec(sql);
    db.exec(`PRAGMA user_version = ${MIGRATIONS.length}`);
  });
  return db;
}

/** Runs synchronous work atomically. */
export function transaction<T>(db: DatabaseSync, work: () => T): T {
  db.exec("BEGIN IMMEDIATE");
  try {
    const result = work();
    db.exec("COMMIT");
    return result;
  } catch (error) {
    if (db.isTransaction) db.exec("ROLLBACK");
    throw error;
  }
}
