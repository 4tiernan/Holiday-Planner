import { z } from 'zod';
import { MODES, type Mode, type Point } from './geo.ts';
import type { PlannedLeg, PlannedStop } from './schedule.ts';
import { isTimeZone } from './time.ts';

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
  days: z.coerce.number().int().min(1, 'At least 1 day').max(120, 'At most 120 days').default(1),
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

// ---------------------------------------------------------------- itinerary
export * from './geo.ts';
export * from './schedule.ts';
export * from './time.ts';

const localDateTime = z.string().regex(/^\d{4}-\d\d-\d\dT\d\d:\d\d$/, 'Enter a date and time')
  .refine((s) => !Number.isNaN(Date.parse(`${s}:00Z`)), 'Enter a valid date and time');
const clock = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, 'Enter a time');
const version = z.number().int().positive();

export const stopFields = z.object({
  kind: z.enum(['stay', 'visit']),
  name: text(160).min(1, 'Give the stop a name'),
  address: text(300),
  lat: z.number().min(-90).max(90).nullable(),
  lng: z.number().min(-180).max(180).nullable(),
  nights: z.number().int().min(1).max(60),
  durationMin: z.number().int().min(0).max(2880),
  /** Local wall time at the stop. A value locks the time; null makes it flexible. */
  arriveLocal: localDateTime.nullable(),
  departLocal: localDateTime.nullable(),
  notes: text(5000),
});
const bothCoords = (s: { lat?: number | null; lng?: number | null }) => (s.lat == null) === (s.lng == null);
const coordsMessage = { message: 'Latitude and longitude go together', path: ['lat'] };
export const stopCreateSchema = stopFields
  .partial()
  .required({ kind: true, name: true })
  .extend({
    dayId: z.uuid(),
    index: z.number().int().min(0).optional(),
    /** Used only when the stop and trip have no location to work the timezone out from. */
    fallbackTz: z.string().max(64).refine(isTimeZone, 'Unknown timezone').optional(),
  })
  .refine(bothCoords, coordsMessage);
export const stopUpdateSchema = stopFields.partial().extend({ version }).refine(bothCoords, coordsMessage);
export const stopMoveSchema = z.object({ dayId: z.uuid(), index: z.number().int().min(0) });

export const dayInsertSchema = z.object({ position: z.number().int().min(0) });
export const dayUpdateSchema = z.object({ title: text(120).optional(), notes: text(5000).optional(), startTime: clock.optional(), version });

export const legUpdateSchema = z.object({
  mode: z.enum(MODES),
  distanceKm: z.number().min(0).max(45_000).nullable(),
  durationMin: z.number().int().min(0).max(20_160).nullable(),
});

export const BOOKING_STATUSES = ['not_booked', 'booked', 'not_needed'] as const;
export type BookingStatus = (typeof BOOKING_STATUSES)[number];
const webUrl = z.string().trim().max(2000).refine((s) => /^https?:\/\//i.test(s) && URL.canParse(s), 'Enter a full web address starting with https://');
export const bookingSchema = z.object({
  status: z.enum(BOOKING_STATUSES),
  reference: text(120),
  url: z.union([z.literal(''), webUrl]),
  checkIn: z.union([z.literal(''), clock]),
  checkOut: z.union([z.literal(''), clock]),
  notes: text(5000),
  version,
});
export const imageUrlSchema = z.object({ url: webUrl });
export const documentUpdateSchema = z.object({
  name: text(160).min(1, 'Enter a name').optional(),
  stopId: z.uuid().nullable().optional(),
  editorsOnly: z.boolean().optional(),
});
export const MAX_DOCUMENT_BYTES = 15 * 1024 * 1024;
export const MAX_IMAGE_UPLOAD_BYTES = 20 * 1024 * 1024;

export interface Booking {
  status: BookingStatus;
  reference: string;
  url: string;
  checkIn: string;
  checkOut: string;
  notes: string;
}
export interface Day {
  id: string;
  date: string;
  title: string;
  notes: string;
  startTime: string;
  stayId: string | null;
  version: number;
}
export interface Stop {
  id: string;
  dayId: string;
  number: number;
  kind: 'stay' | 'visit';
  name: string;
  address: string;
  lat: number | null;
  lng: number | null;
  tz: string;
  nights: number;
  durationMin: number;
  arriveAt: number;
  departAt: number;
  arriveLocked: boolean;
  departLocked: boolean;
  tzShift: PlannedStop['tzShift'];
  warnings: string[];
  notes: string;
  version: number;
  booking: Booking;
  coverId: string | null;
  documentCount: number;
}
export interface Leg extends PlannedLeg {
  mode: Mode;
  distanceKm: number;
  durationMin: number;
  /** pending: a route is being fetched. none: no road route exists. */
  source: 'route' | 'pending' | 'none' | 'estimate' | 'manual' | 'schedule';
  manualDistanceKm: number | null;
  manualDurationMin: number | null;
  /** Encoded polyline for driving routes. */
  polyline: string | null;
}
export interface Itinerary { days: Day[]; stops: Stop[]; legs: Leg[] }

export type WeatherKind = 'clear' | 'cloud' | 'fog' | 'rain' | 'snow' | 'storm';
export interface Weather { source: 'forecast' | 'average'; kind: WeatherKind; min: number; max: number; rainChance: number | null }
export interface Place extends Point { name: string; detail: string }
export interface TripDocument {
  id: string;
  stopId: string | null;
  name: string;
  mime: string;
  size: number;
  editorsOnly: boolean;
  createdAt: number;
}
