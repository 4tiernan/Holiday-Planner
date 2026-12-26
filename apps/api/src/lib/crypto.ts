import { hash, verify } from '@node-rs/argon2';
import { createCipheriv, createDecipheriv, createHash, hkdfSync, randomBytes, timingSafeEqual } from 'node:crypto';

export const randomToken = (bytes = 32) => randomBytes(bytes).toString('base64url');
export const sha256 = (s: string) => createHash('sha256').update(s).digest('hex');
export const safeEqual = (a: string, b: string) =>
  timingSafeEqual(createHash('sha256').update(a).digest(), createHash('sha256').update(b).digest());

// OWASP-recommended Argon2id parameters or stronger.
const ARGON = { algorithm: 2 /* Argon2id */, memoryCost: 47_104, timeCost: 2, parallelism: 1 };
export const hashPassword = (password: string) => hash(password, ARGON);

const dummy = hashPassword(randomToken());
/** Takes the same time whether or not the account exists. */
export async function verifyPassword(stored: string | undefined, password: string) {
  const ok = await verify(stored ?? (await dummy), password);
  return stored !== undefined && ok;
}

const key = (secret: string) => Buffer.from(hkdfSync('sha256', secret, '', 'holiday-planner/totp', 32));

export function encrypt(secret: string, plain: string) {
  const iv = randomBytes(12);
  const c = createCipheriv('aes-256-gcm', key(secret), iv);
  const body = Buffer.concat([c.update(plain, 'utf8'), c.final()]);
  return Buffer.concat([iv, c.getAuthTag(), body]).toString('base64');
}
export function decrypt(secret: string, value: string) {
  const b = Buffer.from(value, 'base64');
  const d = createDecipheriv('aes-256-gcm', key(secret), b.subarray(0, 12), { authTagLength: 16 });
  d.setAuthTag(b.subarray(12, 28));
  return Buffer.concat([d.update(b.subarray(28)), d.final()]).toString('utf8');
}
