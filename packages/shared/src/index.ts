import { z } from 'zod';
import { MODES, type Mode, type Point } from './geo.ts';
import type { PlannedLeg, PlannedStop } from './schedule.ts';
import type { Vehicle } from './money.ts';
import { isTimeZone, localDate } from './time.ts';

export const ROLES = ['viewer', 'editor', 'owner'] as const;
export type Role = (typeof ROLES)[number];
export const roleAtLeast = (have: Role, need: Role) => ROLES.indexOf(have) >= ROLES.indexOf(need);

const text = (max: number) => z.string().trim().max(max);
export const passwordSchema = z
  .string()
  .min(12, 'Use at least 12 characters')
  .max(128, 'Use at most 128 characters');

const email = z.string().trim().toLowerCase().max(254).pipe(z.email('Enter a valid email address'));
export const registerSchema = z.object({
  email,
  displayName: text(60).min(1, 'Enter your name'),
  password: passwordSchema,
  inviteCode: text(200).optional(),
  tripInviteToken: text(200).optional(),
  platformInviteToken: text(200).optional(),
});

export const loginSchema = z.object({
  email: text(254).toLowerCase().min(1, 'Enter your email'),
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
export const currencySchema = z.string().trim().toUpperCase().regex(/^[A-Z]{3}$/, 'Use a 3-letter code, like AUD')
  .refine((c) => Intl.supportedValuesOf('currency').includes(c), 'That is not a currency code we know');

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
  /** Emergency contacts, insurance and so on, printed with the itinerary. */
  emergencyInfo: text(5000).optional(),
  /** Version the edit was based on; a mismatch returns 409 instead of overwriting. */
  version: z.number().int().positive(),
});

/** Where the trip sets off from, such as home. The timezone is worked out from the location. */
export const tripStartSchema = z.object({
  start: z.object({
    name: text(160).min(1, 'Give the start a name'),
    address: text(300),
    lat: z.number().min(-90).max(90),
    lng: z.number().min(-180).max(180),
  }).nullable(),
  returnToStart: z.boolean(),
  version: z.number().int().positive(),
});

const shareRole = z.enum(['viewer', 'editor']);
export const memberAddSchema = z.object({ email: text(254).toLowerCase().min(1, 'Enter their email'), role: shareRole });
export const memberUpdateSchema = z.object({
  role: z.enum(ROLES).optional(),
  /** Lets someone who joined with a temporary link stay on the trip. */
  permanent: z.literal(true).optional(),
}).refine((v) => v.role || v.permanent, 'Nothing to change');
export const inviteCreateSchema = z.object({ email, role: shareRole, permanent: z.boolean().default(false) });
export const platformInviteCreateSchema = z.object({ email });
export const inviteAcceptSchema = z.object({ token: text(200).min(1) });
export const participantSchema = z.object({ name: text(60).min(1, 'Enter a name') });

export interface User {
  id: string;
  email: string;
  displayName: string;
  /** Set the site up, and can invite people to it. */
  isAdmin: boolean;
  totpEnabled: boolean;
}
export interface Trip {
  id: string;
  name: string;
  startDate: string;
  currency: string;
  notes: string;
  emergencyInfo: string;
  version: number;
  role: Role;
}
export interface Member {
  userId: string;
  displayName: string;
  role: Role;
  /** When someone who joined with a temporary link loses the trip. */
  expiresAt: number | null;
}
export interface Invite {
  id: string;
  /** The only address the link works for. */
  email: string;
  /** They stay on the trip until someone removes them, not just until it ends. */
  permanent: boolean;
  role: Role;
  createdAt: number;
  expiresAt: number;
}
/** Someone with an account who could be added to a trip. */
export interface Contact { email: string; displayName: string }
export interface PlatformInvite { id: string; email: string; createdAt: number; expiresAt: number }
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
  // Optional so a page opened before this field existed cannot wipe it.
  bookedUnder: text(120).optional(),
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
  /** The name the booking was made in. */
  bookedUnder: string;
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
export interface TripStart extends Point { name: string; address: string; tz: string }
export interface ItineraryStart extends TripStart { returns: boolean; leaveAt: number | null; backAt: number | null }
/** "Day 2 - Tekapo Lodge": the day's own title if it has one, otherwise where that night is spent. */
export function dayName(it: Pick<Itinerary, 'stops'>, day: Pick<Day, 'title' | 'stayId'>, index: number) {
  const name = day.title || it.stops.find((s) => s.id === day.stayId)?.name;
  return `Day ${index + 1}${name ? ` - ${name}` : ''}`;
}
/** Today's date where the travellers are by now, not where the device thinks it is. `index` is -1 outside the trip. */
export function tripToday(it: Itinerary, now: number, deviceTz: string) {
  const tz = it.stops.findLast((s) => s.arriveAt <= now)?.tz ?? it.start?.tz ?? it.stops[0]?.tz ?? deviceTz;
  const date = localDate(now, tz);
  return { date, index: it.days.findIndex((d) => d.date === date) };
}
/** The travel done on one day: all of a leg, or that day's share of a drive split over several. */
export function legsOn(it: Pick<Itinerary, 'legs'>, dayId: string) {
  return it.legs.flatMap((l) => {
    const of = l.splitDays?.length ?? 1;
    const part = l.splitDays ? l.splitDays.indexOf(dayId) + 1 : Number(l.dayId === dayId);
    return part ? [{ leg: l, part, of, arrives: l.dayId === dayId, distanceKm: l.distanceKm / of, durationMin: l.durationMin / of }] : [];
  });
}
export type DayLeg = ReturnType<typeof legsOn>[number];
/** Legs use START_ID as the from or to id for the start. */
export interface Itinerary { start: ItineraryStart | null; days: Day[]; stops: Stop[]; legs: Leg[] }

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

// ---------------------------------------------------------------- expenses
export * from './money.ts';

export const CATEGORIES = ['stay', 'food', 'transport', 'fuel', 'activities', 'shopping', 'other'] as const;
export type Category = (typeof CATEGORIES)[number];
const minor = z.number().int().min(0).max(1_000_000_000_000);
const rate = z.number().positive().max(1_000_000);

const expenseFields = {
  description: text(160).min(1, 'Say what this was for'),
  category: z.enum(CATEGORIES),
  amount: minor.min(1, 'Enter an amount'),
  currency: currencySchema,
  /** How much one unit is worth in the trip currency. */
  rate,
  paidBy: z.uuid('Choose who paid'),
  date: dateSchema,
  stopId: z.uuid().nullable(),
  splitMode: z.enum(['even', 'custom']),
  /** In the expense's own currency. Amounts are ignored for an even split. */
  shares: z.array(z.object({ participantId: z.uuid(), amount: minor })).min(1, 'Choose who shares this').max(100),
  estimate: z.boolean(),
  editorsOnly: z.boolean(),
};
const sharesAddUp = (e: { splitMode: string; amount: number; shares: { participantId: string; amount: number }[] }) =>
  (e.splitMode === 'even' || e.shares.reduce((t, s) => t + s.amount, 0) === e.amount) &&
  new Set(e.shares.map((s) => s.participantId)).size === e.shares.length;
const sharesMessage = { message: 'The split must add up to the total', path: ['shares'] };
/** The browser picks the id, so sending the same expense twice after a lost connection is harmless. */
export const expenseCreateSchema = z.object({ id: z.uuid(), ...expenseFields }).refine(sharesAddUp, sharesMessage);
export const expenseUpdateSchema = z.object({ ...expenseFields, version }).refine(sharesAddUp, sharesMessage);
export type ExpenseInput = z.infer<typeof expenseCreateSchema>;

export const paymentSchema = z.object({ fromId: z.uuid(), toId: z.uuid(), amount: minor.min(1), date: dateSchema })
  .refine((p) => p.fromId !== p.toId, { message: 'Choose two different people', path: ['toId'] });
export const vehicleSchema = z.object({
  kind: z.enum(['fuel', 'ev']),
  consumption: z.number().positive('Enter how much it uses').max(200),
  price: z.number().min(0).max(100_000),
  publicPrice: z.number().min(0).max(100_000),
  publicPct: z.number().min(0).max(100),
  bufferPct: z.number().min(0).max(200),
});
export interface Expense extends Omit<ExpenseInput, 'category'> {
  category: Category;
  homeAmount: number;
  version: number;
  createdAt: number;
  /** Added offline and not sent yet. */
  pending?: boolean;
}
export interface Payment { id: string; fromId: string; toId: string; amount: number; date: string }
export interface Money { expenses: Expense[]; payments: Payment[]; vehicle: Vehicle | null }

// ---------------------------------------------------------------- packing, photos
export const packingCreateSchema = z.object({ name: text(120).min(1, 'Enter an item'), assigneeId: z.uuid().nullable().default(null), shared: z.boolean().default(true) });
export const packingUpdateSchema = z.object({ name: text(120).min(1).optional(), assigneeId: z.uuid().nullable().optional(), shared: z.boolean().optional(), done: z.boolean().optional() });
/** Shared: for the group, and the assignee (if any) brings it. Otherwise it is the assignee's own. */
export interface PackingItem { id: string; name: string; assigneeId: string | null; shared: boolean; done: boolean }

/** `from` is what the person saw. If someone else changed it since, the change is refused. */
export const bookingStatusSchema = z.object({ status: z.enum(BOOKING_STATUSES), from: z.enum(BOOKING_STATUSES) });

export const MAX_PHOTO_BYTES = 30 * 1024 * 1024;
export const photoUpdateSchema = z.object({ caption: text(500).optional(), stopId: z.uuid().nullable().optional() });
export interface Photo {
  id: string;
  stopId: string | null;
  caption: string;
  width: number;
  height: number;
  takenAt: number | null;
  createdAt: number;
}
