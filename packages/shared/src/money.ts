/** Money is always whole minor units (cents), so nothing is lost to rounding. */
const digits = new Map<string, number>();
export function minorDigits(currency: string) {
  let d = digits.get(currency);
  if (d === undefined) {
    d = new Intl.NumberFormat('en', { style: 'currency', currency }).resolvedOptions().maximumFractionDigits ?? 2;
    digits.set(currency, d);
  }
  return d;
}

export const formatMoney = (minor: number, currency: string) =>
  new Intl.NumberFormat(undefined, { style: 'currency', currency, currencyDisplay: 'narrowSymbol' }).format(minor / 10 ** minorDigits(currency));

/** "12.50" to 1250. Null if it is not an amount in that currency. */
export function parseMoney(text: string, currency: string): number | null {
  const t = text.trim().replace(/,(?=\d{3}(\D|$))/g, '').replace(',', '.');
  if (!/^\d{1,10}(\.\d{0,3})?$/.test(t)) return null;
  const [whole = '0', part = ''] = t.split('.');
  const d = minorDigits(currency);
  if (part.replace(/0+$/, '').length > d) return null;
  return Number(whole) * 10 ** d + Number(part.slice(0, d).padEnd(d, '0') || 0);
}
export const toDecimal = (minor: number, currency: string) => (minor / 10 ** minorDigits(currency)).toFixed(minorDigits(currency));

export const convert = (minor: number, from: string, to: string, rate: number) =>
  Math.round((minor / 10 ** minorDigits(from)) * rate * 10 ** minorDigits(to));

/** Splits a total by weight. The parts always add up exactly; leftover cents go to the largest remainders. */
export function allocate(total: number, weights: number[]): number[] {
  const sum = weights.reduce((a, b) => a + b, 0);
  if (sum <= 0) return weights.map(() => 0);
  const exact = weights.map((w) => (total * w) / sum);
  const out = exact.map(Math.floor);
  const left = total - out.reduce((a, b) => a + b, 0);
  exact
    .map((x, i) => ({ i, rest: x - Math.floor(x) }))
    .sort((a, b) => b.rest - a.rest || a.i - b.i)
    .slice(0, left)
    .forEach(({ i }) => out[i]!++);
  return out;
}

export interface TallyExpense {
  homeAmount: number;
  paidBy: string;
  category: string;
  estimate: boolean;
  shares: { participantId: string; amount: number }[];
}
export interface TallyPayment { fromId: string; toId: string; amount: number }
export interface Tally {
  total: number;
  estimated: number;
  byCategory: Record<string, number>;
  people: Record<string, { paid: number; share: number; balance: number }>;
  transfers: TallyPayment[];
}

/**
 * Estimates count towards the trip's cost and each person's share of it, but nobody owes anything
 * for them, because nothing has been paid yet.
 */
export function tally(participantIds: string[], expenses: TallyExpense[], payments: TallyPayment[]): Tally {
  const people: Tally['people'] = Object.fromEntries(participantIds.map((id) => [id, { paid: 0, share: 0, balance: 0 }]));
  const byCategory: Record<string, number> = {};
  let [total, estimated] = [0, 0];
  for (const e of expenses) {
    total += e.homeAmount;
    if (e.estimate) estimated += e.homeAmount;
    byCategory[e.category] = (byCategory[e.category] ?? 0) + e.homeAmount;
    const parts = allocate(e.homeAmount, e.shares.map((s) => s.amount));
    e.shares.forEach((s, i) => {
      people[s.participantId]!.share += parts[i]!;
      if (!e.estimate) people[s.participantId]!.balance -= parts[i]!;
    });
    if (!e.estimate) {
      people[e.paidBy]!.paid += e.homeAmount;
      people[e.paidBy]!.balance += e.homeAmount;
    }
  }
  for (const p of payments) {
    people[p.fromId]!.balance += p.amount;
    people[p.toId]!.balance -= p.amount;
  }
  return { total, estimated, byCategory, people, transfers: settle(people) };
}

/** Repeatedly matches whoever owes most with whoever is owed most: at most one payment fewer than people. */
function settle(people: Tally['people']): TallyPayment[] {
  const open = Object.entries(people).map(([id, p]) => ({ id, left: p.balance }));
  const out: TallyPayment[] = [];
  for (;;) {
    open.sort((a, b) => a.left - b.left || a.id.localeCompare(b.id));
    const [from, to] = [open[0], open.at(-1)];
    if (!from || !to || from.left >= 0 || to.left <= 0) return out;
    const amount = Math.min(-from.left, to.left);
    out.push({ fromId: from.id, toId: to.id, amount });
    from.left += amount;
    to.left -= amount;
  }
}

export interface Vehicle {
  kind: 'fuel' | 'ev';
  /** Litres or kWh per 100 km. */
  consumption: number;
  /** Per litre, or per kWh at home, in the trip currency. */
  price: number;
  publicPrice: number;
  /** How much of the charging happens at public chargers, 0 to 100. */
  publicPct: number;
  bufferPct: number;
}
export function estimateFuel(v: Vehicle, routeKm: number, currency: string) {
  const km = routeKm * (1 + v.bufferPct / 100);
  const units = (km * v.consumption) / 100;
  const price = v.kind === 'ev' ? (v.price * (100 - v.publicPct) + v.publicPrice * v.publicPct) / 100 : v.price;
  return { km, units, price, cost: Math.round(units * price * 10 ** minorDigits(currency)) };
}
