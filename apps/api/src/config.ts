import { resolve } from 'node:path';
import { z } from 'zod';

const list = z
  .string()
  .default('')
  .transform((s) => s.split(',').map((v) => v.trim()).filter(Boolean));

const envSchema = z.object({
  NODE_ENV: z.string().default('development'),
  HOST: z.string().default('127.0.0.1'),
  PORT: z.coerce.number().int().default(3000),
  APP_ORIGIN: list,
  APP_SECRET: z.string().default(''),
  DATA_DIR: z.string().default('../../data'),
  WEB_DIR: z.string().default('../web/dist'),
  TRUSTED_PROXY_IPS: list,
  REGISTRATION_INVITE_CODE: z.string().trim().default(''),
  OSRM_URL: z.url().default('https://router.project-osrm.org'),
  PHOTON_URL: z.url().default('https://photon.komoot.io'),
  LOG_LEVEL: z.string().default('info'),
});

export function loadConfig(env: Record<string, string | undefined> = process.env) {
  const e = envSchema.parse(env);
  const production = e.NODE_ENV === 'production';
  const origins = e.APP_ORIGIN.length
    ? e.APP_ORIGIN
    : production
      ? []
      : ['http://localhost:3000', 'http://localhost:5173'];

  if (production) {
    // Refuse to start rather than run insecurely.
    if (!origins.length || origins.some((o) => !o.startsWith('https://') || new URL(o).origin !== o))
      throw new Error('APP_ORIGIN must be your public address, e.g. https://planner.example.com (https, no path or trailing slash)');
    if (e.APP_SECRET.length < 32) throw new Error('APP_SECRET must be at least 32 characters. Generate one with: openssl rand -hex 32');
    if (e.REGISTRATION_INVITE_CODE && e.REGISTRATION_INVITE_CODE.length < 12)
      throw new Error('REGISTRATION_INVITE_CODE must be at least 12 characters, or left empty');
  }
  return {
    production,
    host: e.HOST,
    port: e.PORT,
    origins,
    secureCookies: origins.every((o) => o.startsWith('https://')),
    secret: e.APP_SECRET || 'development-only-secret-do-not-use',
    dataDir: resolve(e.DATA_DIR),
    webDir: resolve(e.WEB_DIR),
    trustedProxies: e.TRUSTED_PROXY_IPS,
    inviteCode: e.REGISTRATION_INVITE_CODE,
    osrmUrl: e.OSRM_URL.replace(/\/$/, ''),
    photonUrl: e.PHOTON_URL.replace(/\/$/, ''),
    logLevel: e.LOG_LEVEL,
  };
}
export type Config = ReturnType<typeof loadConfig>;
