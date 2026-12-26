import Database from 'better-sqlite3';
import { drizzle } from 'drizzle-orm/better-sqlite3';
import { migrate } from 'drizzle-orm/better-sqlite3/migrator';
import { existsSync, mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import * as schema from './schema.ts';

export function openDb(file: string) {
  if (file !== ':memory:') mkdirSync(dirname(file), { recursive: true });
  const sqlite = new Database(file);
  sqlite.pragma('journal_mode = WAL');
  sqlite.pragma('foreign_keys = ON');
  sqlite.pragma('busy_timeout = 5000');
  const db = drizzle(sqlite, { schema });
  // dist/drizzle when bundled, apps/api/drizzle when running from source
  const bundled = fileURLToPath(new URL('./drizzle', import.meta.url));
  migrate(db, {
    migrationsFolder: existsSync(bundled) ? bundled : fileURLToPath(new URL('../../drizzle', import.meta.url)),
  });
  return { db, sqlite };
}
export type Db = ReturnType<typeof openDb>['db'];
