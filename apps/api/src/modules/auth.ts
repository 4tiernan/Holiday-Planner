import { and, count, desc, eq, gt, ne } from 'drizzle-orm';
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { randomUUID } from 'node:crypto';
import { Secret, TOTP } from 'otpauth';
import QRCode from 'qrcode';
import {
  changePasswordSchema,
  loginSchema,
  passwordConfirmSchema,
  registerSchema,
  totpEnableSchema,
  type SessionInfo,
  type User,
} from '@hp/shared';
import { platformInvites, recoveryCodes, sessions, users } from '../db/schema.ts';
import { audit } from '../lib/audit.ts';
import { decrypt, encrypt, hashPassword, randomToken, safeEqual, sha256, verifyPassword } from '../lib/crypto.ts';
import { HttpError, notFound } from '../lib/errors.ts';
import { FailureLimiter } from '../lib/failure-limiter.ts';
import { cookieName } from '../plugins/security.ts';
import { findPlatformInvite } from './platform.ts';
import { findInvite, joinTrip, wrongEmail } from './sharing.ts';

const SESSION_MS = 30 * 24 * 60 * 60_000;
const STEP_MS = 30_000;
type UserRow = typeof users.$inferSelect;

const publicUser = (u: UserRow): User => ({
  id: u.id,
  email: u.email,
  displayName: u.displayName,
  isAdmin: u.isAdmin,
  totpEnabled: u.totpEnabledAt !== null,
});
const normalizeCode = (c: string) => c.toLowerCase().replace(/[^a-z0-9]/g, '');

export async function authRoutes(app: FastifyInstance, opts: { setupCode: string }) {
  const { db, cfg } = app;
  // Per account, on top of the per-IP limits, so spreading guesses over many IPs does not help.
  const failures = new FailureLimiter(20, 15 * 60_000);
  const cookieOpts = { httpOnly: true, secure: cfg.secureCookies, sameSite: 'lax', path: '/' } as const;
  const strict = (max: number, timeWindow: string) => ({ rateLimit: { max, timeWindow } });

  const totp = (secretEnc: string, label = '') =>
    new TOTP({ issuer: 'Holiday Planner', label, secret: Secret.fromBase32(decrypt(cfg.secret, secretEnc)) });

  const currentUser = (req: FastifyRequest) => {
    const user = db.select().from(users).where(eq(users.id, req.userId)).get();
    if (!user) throw new HttpError(401, 'unauthenticated', 'Please sign in');
    return user;
  };

  function startSession(req: FastifyRequest, reply: FastifyReply, userId: string) {
    const token = randomToken();
    const now = Date.now();
    db.insert(sessions)
      .values({
        id: randomUUID(),
        tokenHash: sha256(token),
        userId,
        ip: req.clientIp,
        userAgent: (req.headers['user-agent'] ?? '').slice(0, 300),
        createdAt: now,
        lastSeenAt: now,
        expiresAt: now + SESSION_MS,
      })
      .run();
    reply.setCookie(cookieName(cfg.secureCookies), token, { ...cookieOpts, maxAge: SESSION_MS / 1000 });
  }

  /** Accepts a TOTP code once, or consumes a recovery code. */
  function checkSecondFactor(user: UserRow, code: string) {
    if (/^\d{6}$/.test(code.trim())) {
      const delta = totp(user.totpSecretEnc!).validate({ token: code.trim(), window: 1 });
      if (delta === null) return false;
      const step = Math.floor(Date.now() / STEP_MS) + delta;
      if (user.totpLastStep !== null && step <= user.totpLastStep) return false;
      db.update(users).set({ totpLastStep: step }).where(eq(users.id, user.id)).run();
      return true;
    }
    const used = db
      .delete(recoveryCodes)
      .where(and(eq(recoveryCodes.userId, user.id), eq(recoveryCodes.codeHash, sha256(normalizeCode(code)))))
      .run();
    return used.changes === 1;
  }

  async function confirmPassword(req: FastifyRequest, password: string) {
    const user = currentUser(req);
    failures.attempt(user.id);
    if (!(await verifyPassword(user.passwordHash, password)))
      throw new HttpError(400, 'wrong_password', 'That password is not correct');
    failures.clear(user.id);
    return user;
  }

  app.post('/register', { config: { public: true, ...strict(10, '1 hour') } }, async (req, reply) => {
    const body = registerSchema.parse(req.body);

    const invites = () => [
      body.platformInviteToken ? findPlatformInvite(db, body.platformInviteToken) : undefined,
      body.tripInviteToken ? findInvite(db, body.tripInviteToken) : undefined,
    ].filter((i) => i !== undefined);
    const mayRegister = () => {
      const first = db.select({ n: count() }).from(users).get()!.n === 0;
      const code = body.inviteCode ?? '';
      if (cfg.inviteCode && safeEqual(code, cfg.inviteCode)) return true;
      if (first && safeEqual(code, opts.setupCode)) return true;
      return invites().some((i) => i.email === body.email);
    };
    // Checked before anything else so strangers learn nothing about existing accounts.
    if (!mayRegister()) {
      audit(req, 'auth.register_denied');
      // Safe to say: only someone holding a real link gets this far.
      if (invites().length) throw wrongEmail();
      throw new HttpError(403, 'registration_closed', 'You need a valid invite code or invite link to register');
    }

    const passwordHash = await hashPassword(body.password);
    const user = db.transaction((tx) => {
      if (!mayRegister()) throw new HttpError(403, 'registration_closed', 'That invite is no longer valid');
      const taken = tx
        .select({ id: users.id })
        .from(users)
        .where(eq(users.email, body.email))
        .get();
      if (taken) throw new HttpError(409, 'account_exists', 'There is already an account with that email');
      const first = tx.select({ n: count() }).from(users).get()!.n === 0;
      const row = tx
        .insert(users)
        .values({
          id: randomUUID(),
          email: body.email,
          displayName: body.displayName,
          isAdmin: first,
          passwordHash,
          createdAt: Date.now(),
        })
        .returning()
        .get();
      const invite = body.tripInviteToken ? findInvite(tx, body.tripInviteToken) : undefined;
      if (invite?.email === body.email) joinTrip(tx, invite.tripId, row, invite.role, invite.permanent ? null : invite.expiresAt);
      // They have an account now, so an invitation to make one is used up.
      tx.delete(platformInvites).where(eq(platformInvites.email, body.email)).run();
      return row;
    });
    startSession(req, reply, user.id);
    audit(req, 'auth.register', { userId: user.id });
    return reply.code(201).send(publicUser(user));
  });

  app.post('/login', { config: { public: true, ...strict(10, '5 minutes') } }, async (req, reply) => {
    const { email, password, code } = loginSchema.parse(req.body);
    const user = db
      .select()
      .from(users)
      .where(eq(users.email, email))
      .get();
    const limitKey = user?.id ?? email;
    failures.attempt(limitKey);

    const denied = (reason: string) => {
      audit(req, 'auth.login_failed', { userId: user?.id, detail: { reason } });
      return new HttpError(401, 'invalid_login', 'Those sign-in details are not correct');
    };
    if (!(await verifyPassword(user?.passwordHash, password)) || !user) throw denied('password');
    if (user.totpEnabledAt !== null) {
      if (!code) {
        failures.refund(limitKey);
        throw new HttpError(401, 'totp_required', 'Enter the code from your authenticator app');
      }
      // Re-read so a code used while the password was being checked is seen.
      const fresh = db.select().from(users).where(eq(users.id, user.id)).get()!;
      if (!checkSecondFactor(fresh, code)) throw denied('second_factor');
    }
    failures.clear(limitKey);
    startSession(req, reply, user.id);
    audit(req, 'auth.login', { userId: user.id });
    return publicUser(user);
  });

  app.post('/logout', async (req, reply) => {
    db.delete(sessions).where(eq(sessions.id, req.sessionId)).run();
    reply.clearCookie(cookieName(cfg.secureCookies), cookieOpts);
    audit(req, 'auth.logout');
    return reply.code(204).send();
  });

  app.get('/me', async (req) => publicUser(currentUser(req)));

  app.post('/password', { config: strict(10, '15 minutes') }, async (req, reply) => {
    const body = changePasswordSchema.parse(req.body);
    const user = await confirmPassword(req, body.currentPassword);
    const passwordHash = await hashPassword(body.newPassword);
    db.update(users).set({ passwordHash }).where(eq(users.id, user.id)).run();
    db.delete(sessions).where(and(eq(sessions.userId, user.id), ne(sessions.id, req.sessionId))).run();
    audit(req, 'auth.password_changed');
    return reply.code(204).send();
  });

  app.get('/sessions', async (req): Promise<SessionInfo[]> =>
    db
      .select()
      .from(sessions)
      .where(and(eq(sessions.userId, req.userId), gt(sessions.expiresAt, Date.now())))
      .orderBy(desc(sessions.lastSeenAt))
      .all()
      .map(({ id, ip, userAgent, createdAt, lastSeenAt }) => ({
        id, ip, userAgent, createdAt, lastSeenAt, current: id === req.sessionId,
      })),
  );

  app.delete('/sessions/:sessionId', async (req, reply) => {
    const { sessionId } = req.params as { sessionId: string };
    const gone = db.delete(sessions).where(and(eq(sessions.id, sessionId), eq(sessions.userId, req.userId))).run();
    if (!gone.changes) throw notFound();
    audit(req, 'auth.session_revoked');
    return reply.code(204).send();
  });

  app.post('/totp/setup', { config: strict(10, '15 minutes') }, async (req) => {
    const user = await confirmPassword(req, passwordConfirmSchema.parse(req.body).password);
    if (user.totpEnabledAt !== null) throw new HttpError(409, 'totp_enabled', 'Two-factor sign-in is already on');
    const secret = new Secret({ size: 20 }).base32;
    const totpSecretEnc = encrypt(cfg.secret, secret);
    db.update(users).set({ totpSecretEnc }).where(eq(users.id, user.id)).run();
    return { secret, qr: await QRCode.toDataURL(totp(totpSecretEnc, user.email).toString(), { margin: 2, width: 240 }) };
  });

  app.post('/totp/enable', { config: strict(10, '15 minutes') }, async (req) => {
    const { code } = totpEnableSchema.parse(req.body);
    const user = currentUser(req);
    if (user.totpEnabledAt !== null || !user.totpSecretEnc)
      throw new HttpError(409, 'totp_not_pending', 'Start two-factor setup first');
    if (!checkSecondFactor(user, code)) throw new HttpError(400, 'wrong_code', 'That code is not correct');
    const codes = Array.from({ length: 10 }, () => randomRecoveryCode());
    db.transaction((tx) => {
      tx.update(users).set({ totpEnabledAt: Date.now() }).where(eq(users.id, user.id)).run();
      tx.delete(recoveryCodes).where(eq(recoveryCodes.userId, user.id)).run();
      tx.insert(recoveryCodes).values(codes.map((c) => ({ userId: user.id, codeHash: sha256(normalizeCode(c)) }))).run();
      tx.delete(sessions).where(and(eq(sessions.userId, user.id), ne(sessions.id, req.sessionId))).run();
    });
    audit(req, 'auth.totp_enabled');
    return { recoveryCodes: codes };
  });

  app.post('/totp/disable', { config: strict(10, '15 minutes') }, async (req, reply) => {
    const user = await confirmPassword(req, passwordConfirmSchema.parse(req.body).password);
    db.transaction((tx) => {
      tx.update(users)
        .set({ totpSecretEnc: null, totpEnabledAt: null, totpLastStep: null })
        .where(eq(users.id, user.id))
        .run();
      tx.delete(recoveryCodes).where(eq(recoveryCodes.userId, user.id)).run();
    });
    audit(req, 'auth.totp_disabled');
    return reply.code(204).send();
  });
}

/** 80 random bits as xxxxx-xxxxx-xxxxx-xxxxx. */
function randomRecoveryCode() {
  const hex = Buffer.from(randomToken(10), 'base64url').toString('hex');
  return hex.match(/.{5}/g)!.join('-');
}
