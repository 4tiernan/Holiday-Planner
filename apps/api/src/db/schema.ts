import { index, integer, primaryKey, real, sqliteTable, text, uniqueIndex } from 'drizzle-orm/sqlite-core';
import type { BookingStatus, Category, Mode, Role, TripStart } from '@hp/shared';

const ms = (name: string) => integer(name); // unix milliseconds, UTC

export const users = sqliteTable('users', {
  id: text('id').primaryKey(),
  email: text('email').notNull().unique(),
  displayName: text('display_name').notNull(),
  /** Whoever set the site up. Can invite people to it. */
  isAdmin: integer('is_admin', { mode: 'boolean' }).notNull().default(false),
  passwordHash: text('password_hash').notNull(),
  totpSecretEnc: text('totp_secret_enc'),
  totpEnabledAt: ms('totp_enabled_at'),
  /** Last accepted TOTP time step, so a code cannot be replayed. */
  totpLastStep: integer('totp_last_step'),
  createdAt: ms('created_at').notNull(),
});

export const sessions = sqliteTable(
  'sessions',
  {
    id: text('id').primaryKey(),
    /** SHA-256 of the cookie token; the token itself is never stored. */
    tokenHash: text('token_hash').notNull().unique(),
    userId: text('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
    ip: text('ip').notNull(),
    userAgent: text('user_agent').notNull(),
    createdAt: ms('created_at').notNull(),
    lastSeenAt: ms('last_seen_at').notNull(),
    expiresAt: ms('expires_at').notNull(),
  },
  (t) => [index('sessions_user').on(t.userId)],
);

export const recoveryCodes = sqliteTable(
  'recovery_codes',
  {
    userId: text('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
    codeHash: text('code_hash').notNull(),
  },
  (t) => [primaryKey({ columns: [t.userId, t.codeHash] })],
);

export interface StartLeg { fromId: string; toId: string; mode: Mode; distanceKm: number | null; durationMin: number | null }

export const trips = sqliteTable('trips', {
  id: text('id').primaryKey(),
  name: text('name').notNull(),
  startDate: text('start_date').notNull(),
  currency: text('currency').notNull(),
  notes: text('notes').notNull(),
  emergencyInfo: text('emergency_info').notNull().default(''),
  start: text('start', { mode: 'json' }).$type<TripStart>(),
  returnToStart: integer('return_to_start', { mode: 'boolean' }).notNull().default(false),
  /** Like `legs`, for travel from and back to the start. One each way; ignored once the stop at the other end changes. */
  startLegs: text('start_legs', { mode: 'json' }).$type<StartLeg[]>().notNull().default([]),
  version: integer('version').notNull().default(1),
  createdAt: ms('created_at').notNull(),
  updatedAt: ms('updated_at').notNull(),
});

export const tripMembers = sqliteTable(
  'trip_members',
  {
    tripId: text('trip_id').notNull().references(() => trips.id, { onDelete: 'cascade' }),
    userId: text('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
    role: text('role').$type<Role>().notNull(),
    createdAt: ms('created_at').notNull(),
    /** Set for people who joined with a temporary link. They lose the trip then, but keep their account. */
    expiresAt: ms('expires_at'),
  },
  (t) => [primaryKey({ columns: [t.tripId, t.userId] }), index('trip_members_user').on(t.userId)],
);

/** Single-use links for creating an account. */
export const platformInvites = sqliteTable('platform_invites', {
  id: text('id').primaryKey(),
  /** The only address the link works for. */
  email: text('email').notNull().default(''),
  tokenHash: text('token_hash').notNull().unique(),
  createdBy: text('created_by').notNull().references(() => users.id, { onDelete: 'cascade' }),
  createdAt: ms('created_at').notNull(),
  expiresAt: ms('expires_at').notNull(),
});

export const tripInvites = sqliteTable(
  'trip_invites',
  {
    id: text('id').primaryKey(),
    tripId: text('trip_id').notNull().references(() => trips.id, { onDelete: 'cascade' }),
    /** The only address the link works for. */
    email: text('email').notNull().default(''),
    tokenHash: text('token_hash').notNull().unique(),
    role: text('role').$type<Role>().notNull(),
    /** Joining lasts until someone removes them, not just until the trip ends. */
    permanent: integer('permanent', { mode: 'boolean' }).notNull().default(false),
    createdBy: text('created_by').references(() => users.id, { onDelete: 'set null' }),
    createdAt: ms('created_at').notNull(),
    expiresAt: ms('expires_at').notNull(),
  },
  (t) => [index('trip_invites_trip').on(t.tripId)],
);

/** People on the trip for cost splitting; may or may not have an account. */
export const participants = sqliteTable(
  'participants',
  {
    id: text('id').primaryKey(),
    tripId: text('trip_id').notNull().references(() => trips.id, { onDelete: 'cascade' }),
    userId: text('user_id').references(() => users.id, { onDelete: 'set null' }),
    name: text('name').notNull(),
    createdAt: ms('created_at').notNull(),
  },
  (t) => [uniqueIndex('participants_trip_user').on(t.tripId, t.userId)],
);

export const days = sqliteTable(
  'days',
  {
    id: text('id').primaryKey(),
    tripId: text('trip_id').notNull().references(() => trips.id, { onDelete: 'cascade' }),
    position: integer('position').notNull(),
    title: text('title').notNull().default(''),
    notes: text('notes').notNull().default(''),
    /** Local time the day gets going, "HH:MM". */
    startTime: text('start_time').notNull().default('09:00'),
    version: integer('version').notNull().default(1),
  },
  (t) => [index('days_trip').on(t.tripId, t.position)],
);

export const stops = sqliteTable(
  'stops',
  {
    id: text('id').primaryKey(),
    tripId: text('trip_id').notNull().references(() => trips.id, { onDelete: 'cascade' }),
    dayId: text('day_id').notNull().references(() => days.id),
    position: integer('position').notNull(),
    kind: text('kind').$type<'stay' | 'visit'>().notNull(),
    name: text('name').notNull(),
    address: text('address').notNull().default(''),
    lat: real('lat'),
    lng: real('lng'),
    tz: text('tz').notNull(),
    nights: integer('nights').notNull().default(1),
    durationMin: integer('duration_min').notNull().default(60),
    /** UTC. Null = flexible, worked out from the stops before it. */
    arriveAt: ms('arrive_at'),
    departAt: ms('depart_at'),
    notes: text('notes').notNull().default(''),
    version: integer('version').notNull().default(1),
    createdAt: ms('created_at').notNull(),
  },
  (t) => [index('stops_day').on(t.dayId, t.position), index('stops_trip').on(t.tripId)],
);

export const bookings = sqliteTable('bookings', {
  stopId: text('stop_id').primaryKey().references(() => stops.id, { onDelete: 'cascade' }),
  status: text('status').$type<BookingStatus>().notNull(),
  reference: text('reference').notNull(),
  bookedUnder: text('booked_under').notNull().default(''),
  url: text('url').notNull(),
  checkIn: text('check_in').notNull(),
  checkOut: text('check_out').notNull(),
  notes: text('notes').notNull(),
});

/** Only what the user chose. Fetched routes live in api_cache. */
export const legs = sqliteTable(
  'legs',
  {
    tripId: text('trip_id').notNull().references(() => trips.id, { onDelete: 'cascade' }),
    fromId: text('from_id').notNull().references(() => stops.id, { onDelete: 'cascade' }),
    toId: text('to_id').notNull().references(() => stops.id, { onDelete: 'cascade' }),
    mode: text('mode').$type<Mode>().notNull(),
    distanceKm: real('distance_km'),
    durationMin: integer('duration_min'),
  },
  (t) => [primaryKey({ columns: [t.fromId, t.toId] }), index('legs_trip').on(t.tripId)],
);

/** Files on disk are named by id only: images/<id>.webp and images/<id>-thumb.webp */
export const images = sqliteTable(
  'images',
  {
    id: text('id').primaryKey(),
    tripId: text('trip_id').notNull().references(() => trips.id, { onDelete: 'cascade' }),
    stopId: text('stop_id').notNull().references(() => stops.id, { onDelete: 'cascade' }),
    createdAt: ms('created_at').notNull(),
  },
  (t) => [uniqueIndex('images_stop').on(t.stopId), index('images_trip').on(t.tripId)],
);

export const documents = sqliteTable(
  'documents',
  {
    id: text('id').primaryKey(),
    tripId: text('trip_id').notNull().references(() => trips.id, { onDelete: 'cascade' }),
    /** Deleting a stop keeps its documents on the trip. */
    stopId: text('stop_id').references(() => stops.id, { onDelete: 'set null' }),
    name: text('name').notNull(),
    mime: text('mime').notNull(),
    size: integer('size').notNull(),
    editorsOnly: integer('editors_only', { mode: 'boolean' }).notNull(),
    uploadedBy: text('uploaded_by').references(() => users.id, { onDelete: 'set null' }),
    createdAt: ms('created_at').notNull(),
  },
  (t) => [index('documents_trip').on(t.tripId)],
);

export const expenses = sqliteTable(
  'expenses',
  {
    id: text('id').primaryKey(),
    tripId: text('trip_id').notNull().references(() => trips.id, { onDelete: 'cascade' }),
    stopId: text('stop_id').references(() => stops.id, { onDelete: 'set null' }),
    description: text('description').notNull(),
    category: text('category').$type<Category>().notNull(),
    /** Minor units of `currency`. */
    amount: integer('amount').notNull(),
    currency: text('currency').notNull(),
    /** Fixed when saved, so old expenses do not shift with exchange rates. */
    rate: real('rate').notNull(),
    homeAmount: integer('home_amount').notNull(),
    paidBy: text('paid_by').notNull().references(() => participants.id),
    date: text('date').notNull(),
    splitMode: text('split_mode').$type<'even' | 'custom'>().notNull(),
    estimate: integer('estimate', { mode: 'boolean' }).notNull(),
    editorsOnly: integer('editors_only', { mode: 'boolean' }).notNull(),
    createdBy: text('created_by').references(() => users.id, { onDelete: 'set null' }),
    createdAt: ms('created_at').notNull(),
    version: integer('version').notNull().default(1),
  },
  (t) => [index('expenses_trip').on(t.tripId, t.date)],
);

export const expenseShares = sqliteTable(
  'expense_shares',
  {
    expenseId: text('expense_id').notNull().references(() => expenses.id, { onDelete: 'cascade' }),
    participantId: text('participant_id').notNull().references(() => participants.id),
    position: integer('position').notNull(),
    amount: integer('amount').notNull(),
  },
  (t) => [primaryKey({ columns: [t.expenseId, t.participantId] }), index('expense_shares_person').on(t.participantId)],
);

/** Someone paying someone back, in the trip currency. */
export const payments = sqliteTable(
  'payments',
  {
    id: text('id').primaryKey(),
    tripId: text('trip_id').notNull().references(() => trips.id, { onDelete: 'cascade' }),
    fromId: text('from_id').notNull().references(() => participants.id),
    toId: text('to_id').notNull().references(() => participants.id),
    amount: integer('amount').notNull(),
    date: text('date').notNull(),
    createdAt: ms('created_at').notNull(),
  },
  (t) => [index('payments_trip').on(t.tripId)],
);

export const vehicles = sqliteTable('vehicles', {
  tripId: text('trip_id').primaryKey().references(() => trips.id, { onDelete: 'cascade' }),
  kind: text('kind').$type<'fuel' | 'ev'>().notNull(),
  consumption: real('consumption').notNull(),
  price: real('price').notNull(),
  publicPrice: real('public_price').notNull(),
  publicPct: real('public_pct').notNull(),
  bufferPct: real('buffer_pct').notNull(),
});

export const packingItems = sqliteTable(
  'packing_items',
  {
    id: text('id').primaryKey(),
    tripId: text('trip_id').notNull().references(() => trips.id, { onDelete: 'cascade' }),
    name: text('name').notNull(),
    assigneeId: text('assignee_id').references(() => participants.id, { onDelete: 'set null' }),
    /** For the whole group, with the assignee bringing it. Otherwise it is the assignee's own. */
    shared: integer('shared', { mode: 'boolean' }).notNull().default(true),
    done: integer('done', { mode: 'boolean' }).notNull().default(false),
    createdAt: ms('created_at').notNull(),
  },
  (t) => [index('packing_trip').on(t.tripId)],
);

/** Files on disk: photos/<id>.jpg and photos/<id>-thumb.webp */
export const photos = sqliteTable(
  'photos',
  {
    id: text('id').primaryKey(),
    tripId: text('trip_id').notNull().references(() => trips.id, { onDelete: 'cascade' }),
    stopId: text('stop_id').references(() => stops.id, { onDelete: 'set null' }),
    caption: text('caption').notNull().default(''),
    width: integer('width').notNull(),
    height: integer('height').notNull(),
    takenAt: ms('taken_at'),
    uploadedBy: text('uploaded_by').references(() => users.id, { onDelete: 'set null' }),
    createdAt: ms('created_at').notNull(),
  },
  (t) => [index('photos_trip').on(t.tripId), index('photos_stop').on(t.stopId)],
);

export const apiCache = sqliteTable('api_cache', {
  key: text('key').primaryKey(),
  value: text('value', { mode: 'json' }).notNull(),
  expiresAt: ms('expires_at').notNull(),
});

/** Deliberately has no foreign keys: the log outlives what it describes. */
export const auditLog = sqliteTable(
  'audit_log',
  {
    id: integer('id').primaryKey({ autoIncrement: true }),
    at: ms('at').notNull(),
    action: text('action').notNull(),
    userId: text('user_id'),
    tripId: text('trip_id'),
    ip: text('ip').notNull(),
    detail: text('detail', { mode: 'json' }).$type<Record<string, unknown>>(),
  },
  (t) => [index('audit_log_trip').on(t.tripId, t.at)],
);
