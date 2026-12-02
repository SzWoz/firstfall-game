import { UNITS } from './data/units';
import { cloneState, pushLog } from './draft';
import { ageNests, runFaunaTurn, spawnFauna } from './fauna';
import { runProduction } from './economy';
import { runTurrets } from './combat';
import type { GameState } from './types';

/**
 * Pure end-of-turn transition:
 * 1. production per logistic network (economy.ts): output, processing, unit upkeep
 * 2. fauna packs act (move/attack/raid), then district turrets fire
 * 3. nests age (level up), then spawn fauna up to their capacity (respawn timers)
 * 4. player units refresh movement and attacks
 * 5. turn counter advances
 */
export function endTurn(state: GameState): GameState {
  const draft = cloneState(state);

  for (const { network, turn } of runProduction(draft)) {
    if (turn.shortfall.food > 0) {
      const names = network.map((id) => draft.cities.find((c) => c.id === id)?.name ?? id);
      pushLog(draft, `Food shortage in ${names.join(', ')}! Stores are empty.`);
    }
  }

  runFaunaTurn(draft);
  runTurrets(draft);
  ageNests(draft);
  spawnFauna(draft);

  for (const u of Object.values(draft.units)) {
    if (u.owner !== 'player') continue;
    u.movesLeft = UNITS[u.type].moves;
    u.hasAttacked = false;
  }

  draft.turn += 1;
  return draft;
}
