import { EventEmitter } from 'node:events';

/** Tells open pages that a trip changed. Carries no data: pages refetch with their own permissions. */
export class TripEvents {
  private readonly bus = new EventEmitter().setMaxListeners(0);
  changed = (tripId: string) => void this.bus.emit(tripId);
  subscribe(tripId: string, fn: () => void) {
    this.bus.on(tripId, fn);
    return () => void this.bus.off(tripId, fn);
  }
}
