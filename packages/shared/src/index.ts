import { z } from 'zod';

export const ROLES = ['viewer', 'editor', 'owner'] as const;
export type Role = (typeof ROLES)[number];
export const roleAtLeast = (have: Role, need: Role) => ROLES.indexOf(have) >= ROLES.indexOf(need);

const text = (max: number) => z.string().trim().max(max);
export const passwordSchema = z
  .string()
  .min(12, 'Use at least 12 characters')
  .max(128, 'Use at most 128 characters');

export const registerSchema = z.object({
  email: z.string().trim().toLowerCase().max(254).pipe(z.email('Enter a valid email address')),
  username: z
    .string()
    .trim()
    .toLowerCase()
    .regex(/^[a-z0-9_-]{3,32}$/, 'Use 3–32 letters, numbers, - or _'),
  displayName: text(60).min(1, 'Enter your name'),
  password: passwordSchema,
  inviteCode: text(200).optional(),
  tripInviteToken: text(200).optional(),
});

export const loginSchema = z.object({
  identifier: text(254).toLowerCase().min(1, 'Enter your email or username'),
  password: z.string().min(1, 'Enter your password').max(128),
  /** Authenticator code or a recovery code; only needed when 2FA is on. */
  code: text(40).optional(),
});

export const changePasswordSchema = z.object({
  currentPassword: z.string().min(1).max(128),
  newPassword: passwordSchema,
});
export const passwordConfirmSchema = z.object({ password: z.string().min(1).max(128) });
export const totpEnableSchema = z.object({ code: z.string().trim().regex(/^\d{6}$/, 'Enter the 6-digit code') });

export const dateSchema = z.iso.date('Enter a valid date');
export const currencySchema = z.string().trim().toUpperCase().regex(/^[A-Z]{3}$/, 'Use a 3-letter code, like AUD');

export const tripCreateSchema = z.object({
  name: text(120).min(1, 'Give the trip a name'),
  startDate: dateSchema,
  currency: currencySchema.default('AUD'),
  notes: text(10_000).default(''),
});
export const tripUpdateSchema = z.object({
  name: text(120).min(1, 'Give the trip a name').optional(),
  startDate: dateSchema.optional(),
  currency: currencySchema.optional(),
  notes: text(10_000).optional(),
  /** Version the edit was based on; a mismatch returns 409 instead of overwriting. */
  version: z.number().int().positive(),
});

const shareRole = z.enum(['viewer', 'editor']);
export const memberAddSchema = z.object({ identifier: text(254).toLowerCase().min(1), role: shareRole });
export const memberUpdateSchema = z.object({ role: z.enum(ROLES) });
export const inviteCreateSchema = z.object({
  role: shareRole,
  expiresInDays: z.number().int().min(1).max(30).default(7),
});
export const inviteAcceptSchema = z.object({ token: text(200).min(1) });
export const participantSchema = z.object({ name: text(60).min(1, 'Enter a name') });

export interface User {
  id: string;
  email: string;
  username: string;
  displayName: string;
  totpEnabled: boolean;
}
export interface Trip {
  id: string;
  name: string;
  startDate: string;
  currency: string;
  notes: string;
  version: number;
  role: Role;
}
export interface Member {
  userId: string;
  username: string;
  displayName: string;
  role: Role;
}
export interface Invite {
  id: string;
  role: Role;
  createdAt: number;
  expiresAt: number;
}
export interface Participant {
  id: string;
  name: string;
  userId: string | null;
}
export interface SessionInfo {
  id: string;
  current: boolean;
  ip: string;
  userAgent: string;
  createdAt: number;
  lastSeenAt: number;
}
