import { and, asc, desc, eq, inArray, sql } from 'drizzle-orm';
import type { FastifyInstance, FastifyRequest } from 'fastify';
import { randomUUID } from 'node:crypto';
import { z } from 'zod';
import {
  allocate, convert, currencySchema, dateSchema, expenseCreateSchema, expenseUpdateSchema, paymentSchema, roleAtLeast,
  vehicleSchema, type Expense, type ExpenseInput, type Money, type Role,
} from '@hp/shared';
import type { Db } from '../db/index.ts';
import { expenseShares, expenses, participants, payments, stops, trips, vehicles } from '../db/schema.ts';
import { audit } from '../lib/audit.ts';
import { HttpError, notFound } from '../lib/errors.ts';
import type { Tx } from '../services/itinerary.ts';

const MAX_EXPENSES = 2000;

export function loadMoney(db: Db, tripId: string, role: Role): Money {
  const visible = and(eq(expenses.tripId, tripId), roleAtLeast(role, 'editor') ? undefined : eq(expenses.editorsOnly, false));
  const shares = new Map<string, Expense['shares']>();
  for (const { s } of db.select({ s: expenseShares }).from(expenseShares).innerJoin(expenses, eq(expenses.id, expenseShares.expenseId))
    .where(visible).orderBy(asc(expenseShares.position)).all())
    shares.set(s.expenseId, [...(shares.get(s.expenseId) ?? []), { participantId: s.participantId, amount: s.amount }]);
  const vehicle = db.select().from(vehicles).where(eq(vehicles.tripId, tripId)).get();
  return {
    expenses: db.select().from(expenses).where(visible).orderBy(desc(expenses.date), desc(expenses.createdAt)).all()
      .map(({ tripId: _t, createdBy: _c, ...e }) => ({ ...e, shares: shares.get(e.id) ?? [] })),
    payments: db.select({ id: payments.id, fromId: payments.fromId, toId: payments.toId, amount: payments.amount, date: payments.date })
      .from(payments).where(eq(payments.tripId, tripId)).orderBy(desc(payments.date), desc(payments.createdAt)).all(),
    vehicle: vehicle ? (({ tripId: _t, ...v }) => v)(vehicle) : null,
  };
}

export async function moneyRoutes(app: FastifyInstance) {
  const { db } = app;
  const viewer = { config: { tripRole: 'viewer' } } as const;
  const editor = { config: { tripRole: 'editor' } } as const;
  const current = (req: FastifyRequest) => loadMoney(db, req.trip.id, req.trip.role);

  function assertPeople(tx: Tx, tripId: string, ids: string[]) {
    const unique = [...new Set(ids)];
    const found = tx.select({ id: participants.id }).from(participants)
      .where(and(eq(participants.tripId, tripId), inArray(participants.id, unique))).all();
    if (found.length !== unique.length) throw new HttpError(400, 'unknown_person', 'Someone in this split is no longer on the trip');
  }

  /** Checks everything belongs to this trip, and does the sums here rather than trusting the browser's. */
  function prepare(tx: Tx, tripId: string, e: Omit<ExpenseInput, 'id'>) {
    assertPeople(tx, tripId, [e.paidBy, ...e.shares.map((s) => s.participantId)]);
    if (e.stopId && !tx.select().from(stops).where(and(eq(stops.id, e.stopId), eq(stops.tripId, tripId))).get())
      throw new HttpError(400, 'unknown_stop', 'That stop is no longer on the trip');
    const home = tx.select().from(trips).where(eq(trips.id, tripId)).get()!.currency;
    const { shares, ...fields } = e;
    const rate = e.currency === home ? 1 : e.rate;
    const homeAmount = convert(e.amount, e.currency, home, rate);
    if (!Number.isSafeInteger(homeAmount) || homeAmount > 1e13) throw new HttpError(400, 'amount_too_large', 'That amount is too large');
    const amounts = e.splitMode === 'even' ? allocate(e.amount, shares.map(() => 1)) : shares.map((s) => s.amount);
    return {
      row: { ...fields, rate, homeAmount },
      shares: shares.map((s, position) => ({ participantId: s.participantId, position, amount: amounts[position]! })),
    };
  }

  app.get('/trips/:tripId/expenses', viewer, async (req) => current(req));

  app.post('/trips/:tripId/expenses', editor, async (req, reply) => {
    const { id, ...body } = expenseCreateSchema.parse(req.body);
    const added = db.transaction((tx) => {
      const existing = tx.select().from(expenses).where(eq(expenses.id, id)).get();
      if (existing) {
        // The first attempt got through but its answer was lost.
        if (existing.tripId === req.trip.id && existing.createdBy === req.userId) return false;
        throw new HttpError(409, 'duplicate', 'Try adding that expense again');
      }
      if (tx.select({ n: sql<number>`count(*)` }).from(expenses).where(eq(expenses.tripId, req.trip.id)).get()!.n >= MAX_EXPENSES)
        throw new HttpError(400, 'too_many_expenses', `A trip can have at most ${MAX_EXPENSES} expenses`);
      const { row, shares } = prepare(tx, req.trip.id, body);
      tx.insert(expenses).values({ id, ...row, tripId: req.trip.id, createdBy: req.userId, createdAt: Date.now() }).run();
      tx.insert(expenseShares).values(shares.map((s) => ({ ...s, expenseId: id }))).run();
      return true;
    });
    if (added) audit(req, 'expense.created', { tripId: req.trip.id, detail: { expense: id } });
    return reply.code(201).send(current(req));
  });

  app.put('/trips/:tripId/expenses/:expenseId', editor, async (req) => {
    const { expenseId } = req.params as { expenseId: string };
    const { version, ...body } = expenseUpdateSchema.parse(req.body);
    db.transaction((tx) => {
      const old = tx.select().from(expenses).where(and(eq(expenses.id, expenseId), eq(expenses.tripId, req.trip.id))).get();
      if (!old) throw notFound();
      if (old.version !== version)
        throw new HttpError(409, 'version_conflict', 'Someone else changed this expense. Close it and open it again to see their version');
      const { row, shares } = prepare(tx, req.trip.id, body);
      tx.update(expenses).set({ ...row, version: version + 1 }).where(eq(expenses.id, expenseId)).run();
      tx.delete(expenseShares).where(eq(expenseShares.expenseId, expenseId)).run();
      tx.insert(expenseShares).values(shares.map((s) => ({ ...s, expenseId }))).run();
    });
    audit(req, 'expense.updated', { tripId: req.trip.id, detail: { expense: expenseId } });
    return current(req);
  });

  app.delete('/trips/:tripId/expenses/:expenseId', editor, async (req) => {
    const { expenseId } = req.params as { expenseId: string };
    if (!db.delete(expenses).where(and(eq(expenses.id, expenseId), eq(expenses.tripId, req.trip.id))).run().changes) throw notFound();
    audit(req, 'expense.deleted', { tripId: req.trip.id, detail: { expense: expenseId } });
    return current(req);
  });

  app.post('/trips/:tripId/payments', editor, async (req, reply) => {
    const body = paymentSchema.parse(req.body);
    const id = randomUUID();
    db.transaction((tx) => {
      assertPeople(tx, req.trip.id, [body.fromId, body.toId]);
      tx.insert(payments).values({ id, tripId: req.trip.id, ...body, createdAt: Date.now() }).run();
    });
    audit(req, 'payment.created', { tripId: req.trip.id, detail: { payment: id } });
    return reply.code(201).send(current(req));
  });

  app.delete('/trips/:tripId/payments/:paymentId', editor, async (req) => {
    const { paymentId } = req.params as { paymentId: string };
    if (!db.delete(payments).where(and(eq(payments.id, paymentId), eq(payments.tripId, req.trip.id))).run().changes) throw notFound();
    audit(req, 'payment.deleted', { tripId: req.trip.id, detail: { payment: paymentId } });
    return current(req);
  });

  app.put('/trips/:tripId/vehicle', editor, async (req) => {
    const v = vehicleSchema.parse(req.body);
    db.insert(vehicles).values({ tripId: req.trip.id, ...v }).onConflictDoUpdate({ target: vehicles.tripId, set: v }).run();
    audit(req, 'vehicle.updated', { tripId: req.trip.id });
    return current(req);
  });

  app.get('/rates', { config: { rateLimit: { max: 60, timeWindow: '1 minute' } } }, async (req) => {
    const q = z.object({ from: currencySchema, to: currencySchema, date: dateSchema }).parse(req.query);
    return { rate: await app.rates.rate(q.from, q.to, q.date) };
  });
}
