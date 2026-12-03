import { UNITS } from './data/units';
import { cloneState, pushLog } from './draft';
import { ageNests, runFaunaTurn, spawnFauna } from './fauna';
import { runProduction } from './economy';
import { growCities } from './city';
import { runQueues } from './queue';
import { runTurrets } from './combat';
import { autoPlayBattles, joinReinforcements, resetBattleRounds } from './battle/engage';
import type { GameState } from './types';

/**
 * Pure end-of-turn transition:
 * 1. battles auto-play the rounds they have left this turn (AI on both sides, battle id order)
 * 2. production per logistic network (economy.ts): output, processing, unit upkeep, pops eat;
 *    then production queues work (queue.ts) and cities grow (city.ts, border claims on level-up)
 * 3. fauna packs act (move, open battles against armies, raid cities), then turrets fire
 * 4. nests age (level up), then spawn fauna up to their capacity (respawn timers)
 * 5. reinforcements: armies on a battle's hexes join its queues; battles get their rounds back
 * 6. player units refresh movement and attacks
 * 7. turn counter advances
 */
export function endTurn(state: GameState): GameState {
  const draft = cloneState(state);

  autoPlayBattles(draft);

  const production = runProduction(draft);
  for (const { network, turn } of production) {
    if (turn.shortfall.food > 0) {
      const names = network.map((id) => draft.cities.find((c) => c.id === id)?.name ?? id);
      pushLog(draft, `Food shortage in ${names.join(', ')}! Stores are empty.`);
    }
  }
  runQueues(draft);
  growCities(draft, production);

  runFaunaTurn(draft);
  runTurrets(draft);
  ageNests(draft);
  spawnFauna(draft);
  joinReinforcements(draft);
  resetBattleRounds(draft);

  for (const u of Object.values(draft.units)) {
    if (u.owner !== 'player') continue;
    u.movesLeft = UNITS[u.type].moves;
    u.hasAttacked = false;
  }

  draft.turn += 1;
  return draft;
}
