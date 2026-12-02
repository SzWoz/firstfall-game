import type { BuildingDef } from '@firstfall/sim/data/buildings';
import type { StatYield } from '@firstfall/sim/data/districts';
import { RESOURCE_IDS } from '@firstfall/sim/data/resources';
import { TILE_STATS } from '@firstfall/sim/data/tileStats';
import type { Resources, ResourceType } from '@firstfall/sim/types';

export const RESOURCE_ORDER: ResourceType[] = RESOURCE_IDS;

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

/** "8 materials, 2 energy" for a cost (or `empty` when free). */
export function costText(r: Partial<Resources>, empty = 'free'): string {
  const parts = RESOURCE_ORDER.filter((k) => r[k]).map((k) => `${r[k]} ${k}`);
  return parts.length ? parts.join(', ') : empty;
}

/** "+2 ore" for a producer, "2 ore, 1 energy -> +1 alloys" for a processor. */
export function recipeText(b: BuildingDef): string {
  const out = resourcesText(b.output, 'nothing');
  if (!RESOURCE_ORDER.some((k) => b.input[k])) return out;
  return `${costText(b.input)} → ${out}`;
}
