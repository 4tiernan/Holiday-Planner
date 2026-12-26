import type { InjectOptions } from 'fastify';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { buildApp, type AppOptions } from '../src/app.ts';
import { loadConfig } from '../src/config.ts';
import { openDb } from '../src/db/index.ts';

export const ORIGIN = 'https://planner.test';
export const PASSWORD = 'correct horse battery';
export const INVITE = 'family-invite-code';

export async function makeApp(env: Record<string, string> = {}, overrides: Partial<AppOptions> = {}) {
  const config = loadConfig({
    NODE_ENV: 'production',
    APP_ORIGIN: ORIGIN,
    APP_SECRET: 'x'.repeat(32),
    WEB_DIR: 'does-not-exist',
    DATA_DIR: mkdtempSync(join(tmpdir(), 'hp-test-')),
    TRUSTED_PROXY_IPS: '127.0.0.1',
    REGISTRATION_INVITE_CODE: INVITE,
    ...env,
  });
  const { db } = openDb(':memory:');
  const routes: { method: string; url: string; public: boolean }[] = [];
  const app = await buildApp({
    config,
    db,
    setupCode: 'setup-code',
    fetchJson: () => Promise.reject(new Error('no network in tests')),
    ...overrides,
    onRoute: (r) =>
      routes.push(...[r.method].flat().map((method) => ({ method, url: r.url, public: Boolean(r.config?.public) }))),
  });
  await app.ready();

  let ip = 0;
  /** Each client gets its own IP so rate limits do not leak between tests. */
  function client(clientIp = `203.0.113.${++ip}`) {
    let cookie = '';
    const request = async (method: string, url: string, payload?: unknown, headers: Record<string, string> = {}) => {
      const res = await app.inject({
        method: method as InjectOptions['method'],
        url: `/api${url}`,
        ...(payload !== undefined && { payload: payload as object }),
        headers: {
          ...(Buffer.isBuffer(payload) && { 'content-type': 'application/octet-stream' }),
          origin: ORIGIN, 'cf-connecting-ip': clientIp, ...(cookie && { cookie }), ...headers },
      });
      const set = res.cookies[0];
      if (set) cookie = set.value ? `${set.name}=${set.value}` : '';
      return res;
    };
    return { request, get cookie() { return cookie; }, set cookie(c: string) { cookie = c; } };
  }
  async function user(name: string) {
    const c = client();
    const res = await c.request('POST', '/auth/register', {
      email: `${name}@example.com`, username: name, displayName: name, password: PASSWORD, inviteCode: INVITE,
    });
    if (res.statusCode !== 201) throw new Error(res.body);
    return Object.assign(c, { id: res.json().id as string });
  }
  return { app, db, config, routes, client, user };
}
export type Client = Awaited<ReturnType<Awaited<ReturnType<typeof makeApp>>['user']>>;
