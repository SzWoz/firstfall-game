import { UNITS } from '../data/units';
import { cloneState, pushLog } from './draft';
import { runFaunaTurn, spawnFauna } from './fauna';
import { addResources, computeIncome } from './queries';
import type { GameState } from './types';

/**
 * Pure end-of-turn transition:
 * 1. collect income (districts, city centers, minus unit upkeep)
 * 2. fauna act (move/attack/raid)
 * 3. nests spawn fauna
 * 4. player units refresh movement and attacks
 * 5. turn counter advances
 */
export function endTurn(state: GameState): GameState {
  const draft = cloneState(state);

  draft.resources = addResources(draft.resources, computeIncome(draft));
  if (draft.resources.food < 0) {
    draft.resources.food = 0;
    pushLog(draft, 'Food shortage! Stores are empty.');
  }
  draft.resources.materials = Math.max(0, draft.resources.materials);
  draft.resources.energy = Math.max(0, draft.resources.energy);

  runFaunaTurn(draft);
  spawnFauna(draft);

  for (const u of Object.values(draft.units)) {
    if (u.owner !== 'player') continue;
    u.movesLeft = UNITS[u.type].moves;
    u.hasAttacked = false;
  }

  draft.turn += 1;
  return draft;
}
