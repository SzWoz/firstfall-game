import type { StatYield } from '@firstfall/sim/data/districts';
import { TILE_STATS } from '@firstfall/sim/data/tileStats';
import type { Resources, ResourceType } from '@firstfall/sim/types';

export const RESOURCE_ORDER: ResourceType[] = ['food', 'materials', 'energy'];

export function signed(n: number): string {
  return n >= 0 ? `+${n}` : `${n}`;
}

/** "+3 food, +2 energy" (or `empty` when there is nothing). */
export function resourcesText(r: Partial<Resources>, empty = 'no income'): string {
  const parts = RESOURCE_ORDER.filter((k) => r[k]).map((k) => `${signed(r[k] ?? 0)} ${k}`);
  return parts.length ? parts.join(', ') : empty;
}

/** "+1 food per 2 FER" */
export function statYieldText(y: StatYield): string {
  return `+1 ${y.resource} per ${y.per} ${TILE_STATS[y.stat].short}`;
}
