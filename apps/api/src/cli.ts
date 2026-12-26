import { eq, or } from 'drizzle-orm';
import { cpSync, existsSync, linkSync, mkdirSync, readdirSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { loadConfig } from './config.ts';
import { openDb } from './db/index.ts';
import { auditLog, recoveryCodes, sessions, users } from './db/schema.ts';
import { hashPassword, randomToken } from './lib/crypto.ts';

const [command, ...args] = process.argv.slice(2);
const config = loadConfig();
const { db, sqlite } = openDb(join(config.dataDir, 'planner.db'));

async function resetPassword() {
  const who = args.find((a) => !a.startsWith('--'))?.toLowerCase();
  const user = who && db.select().from(users).where(or(eq(users.email, who), eq(users.username, who))).get();
  if (!user) throw new Error('Usage: reset-password <email or username> [--disable-2fa] (no matching account found)');
  const password = randomToken(12);
  const passwordHash = await hashPassword(password);
  const no2fa = args.includes('--disable-2fa');
  db.transaction((tx) => {
    tx.update(users)
      .set({ passwordHash, ...(no2fa && { totpSecretEnc: null, totpEnabledAt: null, totpLastStep: null }) })
      .where(eq(users.id, user.id))
      .run();
    if (no2fa) tx.delete(recoveryCodes).where(eq(recoveryCodes.userId, user.id)).run();
    tx.delete(sessions).where(eq(sessions.userId, user.id)).run();
    tx.insert(auditLog).values({ at: Date.now(), action: 'auth.cli_password_reset', userId: user.id, ip: 'cli' }).run();
  });
  console.log(`New password for ${user.username}: ${password}\nAll their devices were signed out. Ask them to change it under Account.`);
}

async function backup() {
  const root = join(config.dataDir, 'backups');
  const dir = join(root, new Date().toISOString().replace(/[:.]/g, '-'));
  mkdirSync(dir, { recursive: true });
  await sqlite.backup(join(dir, 'planner.db')); // safe while the app is running
  const files = join(config.dataDir, 'files');
  if (existsSync(files))
    for (const kind of readdirSync(files)) {
      mkdirSync(join(dir, 'files', kind), { recursive: true });
      for (const f of readdirSync(join(files, kind)).filter((n) => !n.endsWith('.tmp'))) {
        const [from, to] = [join(files, kind, f), join(dir, 'files', kind, f)];
        // Stored files never change, so a hard link is a full backup copy that uses no extra space.
        try {
          linkSync(from, to);
        } catch {
          cpSync(from, to);
        }
      }
    }
  for (const old of readdirSync(root).filter((d) => /^\d{4}-\d\d-\d\dT/.test(d)).sort().slice(0, -7))
    rmSync(join(root, old), { recursive: true });
  console.log(`Backup saved to ${dir} (the newest 7 are kept)`);
}

try {
  if (command === 'reset-password') await resetPassword();
  else if (command === 'backup') await backup();
  else throw new Error('Commands: reset-password <email or username> [--disable-2fa], backup');
} catch (e) {
  console.error((e as Error).message);
  process.exitCode = 1;
} finally {
  sqlite.close();
}
