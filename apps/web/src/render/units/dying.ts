/**
 * Units that just disappeared from the map (killed): the map keeps drawing them for a moment so
 * their squad can play its death clip. Purely visual bookkeeping, outside the game store.
 */
import type { Unit } from '@firstfall/sim/types';
import { useSyncExternalStore } from 'react';
import { ONE_SHOT } from './animations';
import type { MapUnitPlacement } from './mapUnit';

export interface DyingUnit {
  unit: Unit;
  /** Identifies the game it belonged to (a newly loaded game shows none of them). */
  gameSeed: string;
  placement: MapUnitPlacement;
  facing: number;
}

const DEATH_MS = ((ONE_SHOT.death ?? 1.8) + 0.2) * 1000;
let dying: readonly DyingUnit[] = [];
const listeners = new Set<() => void>();

function emit() {
  for (const l of listeners) l();
}

/** Called when a drawn map unit is gone from the game state. */
export function reportUnitGone(d: DyingUnit): void {
  if (dying.some((x) => x.unit.id === d.unit.id)) return;
  dying = [...dying, d];
  emit();
  setTimeout(() => {
    dying = dying.filter((x) => x !== d);
    emit();
  }, DEATH_MS);
}

function subscribe(l: () => void) {
  listeners.add(l);
  return () => listeners.delete(l);
}

export function useDyingUnits(): readonly DyingUnit[] {
  return useSyncExternalStore(subscribe, () => dying);
}
