import type { Mode } from '@hp/shared';
import { Car, Footprints, Plane, Ship, TrainFront, type LucideIcon } from 'lucide-react';

export const MODE_INFO: Record<Mode, { label: string; icon: LucideIcon; color: string; dash?: [number, number] }> = {
  drive: { label: 'Drive', icon: Car, color: '#0f766e' },
  fly: { label: 'Fly', icon: Plane, color: '#7c3aed', dash: [2.5, 1.8] },
  train: { label: 'Train or bus', icon: TrainFront, color: '#c2410c', dash: [5, 1.2] },
  ferry: { label: 'Ferry', icon: Ship, color: '#0369a1', dash: [1.2, 1.2] },
  walk: { label: 'Walk', icon: Footprints, color: '#a21caf', dash: [0.6, 1.4] },
};
