import Database from "better-sqlite3";
import fs from "node:fs";
import path from "node:path";
import { databasePath } from "./config";

export type Db = Database.Database;

const MIGRATIONS_DIR = path.resolve(/*turbopackIgnore: true*/ process.cwd(), "migrations");

export function openDb(file: string): Db {
  if (file !== ":memory:") fs.mkdirSync(path.dirname(file), { recursive: true });
  const db = new Database(file);
  db.pragma("journal_mode = WAL");
  db.pragma("foreign_keys = ON");
  db.pragma("busy_timeout = 5000");
  return db;
}

export function migrate(db: Db): string[] {
  db.exec("CREATE TABLE IF NOT EXISTS schema_migrations (name TEXT PRIMARY KEY, applied_at TEXT NOT NULL)");
  const applied = new Set(db.prepare("SELECT name FROM schema_migrations").all().map((r) => (r as { name: string }).name));
  const files = fs.readdirSync(MIGRATIONS_DIR).filter((f) => f.endsWith(".sql")).sort();
  const ran: string[] = [];
  for (const f of files) {
    if (applied.has(f)) continue;
    const sql = fs.readFileSync(path.join(MIGRATIONS_DIR, f), "utf8");
    db.transaction(() => {
      db.exec(sql);
      db.prepare("INSERT INTO schema_migrations (name, applied_at) VALUES (?, ?)").run(f, new Date().toISOString());
    })();
    ran.push(f);
  }
  return ran;
}

const g = globalThis as unknown as { __bkDb?: Db };

/** Process-wide connection (Next dev reloads modules, so it is cached on globalThis). */
export function getDb(): Db {
  if (!g.__bkDb) {
    const db = openDb(databasePath());
    migrate(db);
    g.__bkDb = db;
  }
  return g.__bkDb;
}

export function newId(): string {
  return crypto.randomUUID();
}
