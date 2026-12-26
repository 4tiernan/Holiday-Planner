import { gt, isNull, or } from 'drizzle-orm';
import { tripMembers } from '../db/schema.ts';

/** Leaves out people whose temporary access to the trip has ended. Every membership check needs this. */
export const stillMember = () => or(isNull(tripMembers.expiresAt), gt(tripMembers.expiresAt, Date.now()));
