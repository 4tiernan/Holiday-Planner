import { eq } from 'drizzle-orm';
import { TOTP, Secret } from 'otpauth';
import { describe, expect, it } from 'vitest';
import { loadConfig } from '../src/config.ts';
import { sessions, users } from '../src/db/schema.ts';
import { clientIpResolver, rateKey } from '../src/lib/client-ip.ts';
import { INVITE, ORIGIN, PASSWORD, makeApp } from './helpers.ts';

const account = (name: string, extra = {}) => ({
  email: `${name}@example.com`, displayName: name, password: PASSWORD, ...extra,
});

describe('default deny', () => {
  it('rejects every route without a session, except the public allowlist', async () => {
    const { app, routes } = await makeApp();
    expect(routes.length).toBeGreaterThan(25);
    expect(routes.filter((r) => r.public && r.method !== 'HEAD').map((r) => `${r.method} ${r.url}`).sort()).toEqual([
      'GET /api/health', 'POST /api/auth/login', 'POST /api/auth/register',
    ]);
    for (const r of routes.filter((r) => !r.public)) {
      const res = await app.inject({
        method: r.method as 'GET', url: r.url.replace(/:\w+/g, 'x'), headers: { origin: ORIGIN },
      });
      expect(res.statusCode, `${r.method} ${r.url}`).toBe(401);
    }
    expect((await app.inject('/api/nope')).statusCode).toBe(401);
  });

  it('rejects forged and expired sessions', async () => {
    const { db, user, client } = await makeApp();
    const a = await user('alice');
    const forged = client();
    forged.cookie = '__Host-hp_session=forged';
    expect((await forged.request('GET', '/auth/me')).statusCode).toBe(401);
    db.update(sessions).set({ expiresAt: Date.now() - 1 }).run();
    expect((await a.request('GET', '/auth/me')).statusCode).toBe(401);
  });

  it('sends security headers', async () => {
    const { app } = await makeApp();
    const { headers } = await app.inject('/api/health');
    expect(headers['x-frame-options']).toBe('DENY');
    expect(headers['x-content-type-options']).toBe('nosniff');
    expect(headers['referrer-policy']).toBe('no-referrer');
    expect(headers['content-security-policy']).toContain("default-src 'none'");
    expect(headers['content-security-policy']).not.toContain('unsafe');
    expect(headers['cache-control']).toBe('no-store');
  });
});

describe('CSRF', () => {
  it('blocks state changes from missing or foreign origins', async () => {
    const { user } = await makeApp();
    const a = await user('alice');
    for (const origin of ['https://evil.test', 'null', '', `${ORIGIN}.evil.test`])
      expect((await a.request('POST', '/auth/logout', undefined, { origin })).statusCode, origin).toBe(403);
    expect((await a.request('GET', '/auth/me')).statusCode).toBe(200);
  });
});

describe('registration', () => {
  it('needs the setup code first, then stays closed when no invite code is set', async () => {
    const { client } = await makeApp({ REGISTRATION_INVITE_CODE: '' });
    const reg = (name: string, inviteCode?: string) =>
      client().request('POST', '/auth/register', account(name, { inviteCode }));
    expect((await reg('stranger')).statusCode).toBe(403);
    expect((await reg('alice', 'setup-code')).statusCode).toBe(201);
    expect((await reg('stranger', 'setup-code')).statusCode).toBe(403);
    expect((await reg('stranger')).statusCode).toBe(403);
  });

  it('lets only the first account invite people to the site, one email address per link', async () => {
    const { client, user } = await makeApp();
    const [admin, bob] = [await user('alice'), await user('bob')];
    expect((await admin.request('GET', '/auth/me')).json().isAdmin).toBe(true);
    expect((await bob.request('GET', '/auth/me')).json().isAdmin).toBe(false);
    const invite = async (name: string) => (await admin.request('POST', '/platform-invites', { email: `${name}@example.com` })).json();
    const made = await invite('carol');
    for (const [method, path] of [['GET', ''], ['POST', ''], ['DELETE', `/${made.id}`]] as const)
      expect((await bob.request(method, `/platform-invites${path}`)).statusCode, method).toBe(403);
    expect((await admin.request('GET', '/platform-invites')).body).not.toContain(made.token);

    const reg = (name: string, platformInviteToken: string) => client().request('POST', '/auth/register', account(name, { platformInviteToken, isAdmin: true }));
    expect((await reg('dave', made.token)).json()).toMatchObject({ error: 'wrong_email' });
    const carol = await reg('carol', made.token);
    expect(carol.statusCode).toBe(201);
    expect(carol.json().isAdmin).toBe(false);
    expect((await reg('dave', made.token)).statusCode).toBe(403);
    expect((await admin.request('GET', '/platform-invites')).json()).toEqual([]);
    expect((await admin.request('POST', '/platform-invites', { email: 'Carol@example.com' })).statusCode).toBe(409);
    const replaced = await invite('dave');
    const second = await invite('dave');
    expect((await reg('dave', replaced.token)).statusCode).toBe(403);
    expect((await admin.request('DELETE', `/platform-invites/${second.id}`)).statusCode).toBe(204);
    expect((await reg('dave', second.token)).statusCode).toBe(403);
  });

  it('does not reveal existing accounts to people without a code', async () => {
    const { user, client } = await makeApp();
    await user('alice');
    const res = await client().request('POST', '/auth/register', account('alice', { inviteCode: 'wrong' }));
    expect(res.json().error).toBe('registration_closed');
    const dup = await client().request('POST', '/auth/register', account('alice', { inviteCode: INVITE }));
    expect(dup.statusCode).toBe(409);
  });

  it('stores Argon2id hashes and hashed session tokens, and sets a hardened cookie', async () => {
    const { db, client } = await makeApp();
    const res = await client().request('POST', '/auth/register', account('alice', { inviteCode: INVITE }));
    expect(res.body).not.toContain('argon2');
    expect(db.select().from(users).get()!.passwordHash).toMatch(/^\$argon2id\$/);
    const cookie = String(res.headers['set-cookie']);
    for (const part of ['__Host-hp_session=', 'HttpOnly', 'Secure', 'SameSite=Lax', 'Path=/']) expect(cookie).toContain(part);
    expect(cookie).not.toContain(db.select().from(sessions).get()!.tokenHash);
  });
});

describe('login', () => {
  it('works by email and fails identically for unknown users', async () => {
    const { user, client } = await makeApp();
    await user('alice');
    const login = (email: string, password = PASSWORD) => client().request('POST', '/auth/login', { email, password });
    expect((await login('ALICE@example.com')).statusCode).toBe(200);
    expect((await login(' alice@example.com ')).statusCode).toBe(200);
    const wrong = await login('alice@example.com', 'not the password');
    const unknown = await login('nobody@example.com');
    expect(wrong.statusCode).toBe(401);
    expect(unknown.body).toBe(wrong.body);
  });

  it('limits attempts per IP and per account', async () => {
    const { user, client } = await makeApp();
    await user('alice');
    const bad = { email: 'alice@example.com', password: 'wrong' };
    const one = client();
    const codes = [];
    for (let i = 0; i < 11; i++) codes.push((await one.request('POST', '/auth/login', bad)).statusCode);
    expect(codes.slice(0, 10)).toEqual(Array(10).fill(401));
    expect(codes[10]).toBe(429);
    // Different IPs still run into the account limit, even when fired in parallel.
    const spread = await Promise.all(Array.from({ length: 15 }, () => client().request('POST', '/auth/login', bad)));
    expect(spread.filter((r) => r.statusCode === 429)).toHaveLength(5);
  });

  it('revokes sessions on logout, password change and remote sign-out', async () => {
    const { user, client } = await makeApp();
    const a = await user('alice');
    const signIn = async () => {
      const c = client();
      await c.request('POST', '/auth/login', { email: 'alice@example.com', password: PASSWORD });
      return c;
    };
    const [b, c, d] = [await signIn(), await signIn(), await signIn()];

    const stolen = b.cookie;
    await b.request('POST', '/auth/logout');
    b.cookie = stolen;
    expect((await b.request('GET', '/auth/me')).statusCode).toBe(401);

    const cSession = (await c.request('GET', '/auth/sessions')).json().find((s: { current: boolean }) => s.current);
    expect((await a.request('DELETE', `/auth/sessions/${cSession.id}`)).statusCode).toBe(204);
    expect((await c.request('GET', '/auth/me')).statusCode).toBe(401);

    const change = { currentPassword: PASSWORD, newPassword: 'a brand new password' };
    expect((await a.request('POST', '/auth/password', { ...change, currentPassword: 'nope' })).statusCode).toBe(400);
    expect((await a.request('POST', '/auth/password', change)).statusCode).toBe(204);
    expect((await d.request('GET', '/auth/me')).statusCode).toBe(401);
    expect((await a.request('GET', '/auth/me')).statusCode).toBe(200);
  });

  it("cannot revoke someone else's session", async () => {
    const { user } = await makeApp();
    const [a, b] = [await user('alice'), await user('bob')];
    const id = (await b.request('GET', '/auth/sessions')).json()[0].id;
    expect((await a.request('DELETE', `/auth/sessions/${id}`)).statusCode).toBe(404);
    expect((await b.request('GET', '/auth/me')).statusCode).toBe(200);
  });
});

describe('two-factor', () => {
  it('requires a code, rejects replays, and accepts each recovery code once', async () => {
    const { db, user, client } = await makeApp();
    const a = await user('alice');
    const { secret } = (await a.request('POST', '/auth/totp/setup', { password: PASSWORD })).json();
    expect(db.select().from(users).where(eq(users.id, a.id)).get()!.totpSecretEnc).not.toContain(secret);
    const totp = new TOTP({ secret: Secret.fromBase32(secret) });
    const code = totp.generate();
    const enabled = await a.request('POST', '/auth/totp/enable', { code });
    const { recoveryCodes } = enabled.json();
    expect(recoveryCodes).toHaveLength(10);

    const login = (c?: string) => client().request('POST', '/auth/login', { email: 'alice@example.com', password: PASSWORD, code: c });
    expect((await login()).json().error).toBe('totp_required');
    expect((await login(code)).statusCode).toBe(401); // already used to enable
    expect((await login(totp.generate({ timestamp: Date.now() + 30_000 }))).statusCode).toBe(200);
    expect((await login(recoveryCodes[0])).statusCode).toBe(200);
    expect((await login(recoveryCodes[0])).statusCode).toBe(401);
    // A wrong password never reveals that 2FA is on.
    const wrong = await client().request('POST', '/auth/login', { email: 'alice@example.com', password: 'wrong' });
    expect(wrong.json().error).toBe('invalid_login');
  });
});

describe('proxy and configuration', () => {
  it('trusts CF-Connecting-IP only from configured proxies', () => {
    const resolve = clientIpResolver(['10.0.0.5', '192.168.1.0/24', 'fd00::/8']);
    expect(resolve('10.0.0.5', '198.51.100.7')).toBe('198.51.100.7');
    expect(resolve('::ffff:192.168.1.9', '2001:db8::1')).toBe('2001:db8::1');
    expect(resolve('fd00::1', '198.51.100.7')).toBe('198.51.100.7');
    expect(resolve('10.0.0.6', '198.51.100.7')).toBe('10.0.0.6');
    expect(resolve('10.0.0.5', 'garbage')).toBe('10.0.0.5');
    expect(clientIpResolver([])('127.0.0.1', '198.51.100.7')).toBe('127.0.0.1');
  });
  it('groups IPv6 clients by /64', () => {
    expect(rateKey('2001:db8:1:2:aaaa::1')).toBe(rateKey('2001:db8:1:2:bbbb:1:2:3'));
    expect(rateKey('2001:db8::1')).not.toBe(rateKey('2001:db8:0:1::1'));
    expect(rateKey('203.0.113.1')).toBe('203.0.113.1');
  });
  it('refuses to start in production with unsafe settings', () => {
    const ok = { NODE_ENV: 'production', APP_ORIGIN: ORIGIN, APP_SECRET: 'x'.repeat(32) };
    expect(() => loadConfig(ok)).not.toThrow();
    for (const bad of [{ APP_ORIGIN: '' }, { APP_ORIGIN: 'http://planner.test' }, { APP_ORIGIN: `${ORIGIN}/` }, { APP_SECRET: 'short' }, { REGISTRATION_INVITE_CODE: 'abc' }])
      expect(() => loadConfig({ ...ok, ...bad }), JSON.stringify(bad)).toThrow();
  });
  it('hides internal errors', async () => {
    const { app, user } = await makeApp();
    const a = await user('alice');
    app.db.select = () => { throw new Error('SECRET internal detail'); };
    const res = await a.request('GET', '/auth/me');
    expect(res.statusCode).toBe(500);
    expect(res.body).not.toContain('SECRET');
  });
});
