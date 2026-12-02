/**
 * Client-side battle helpers for the store and the battle view: the round timeline for playback
 * (computed by running the sim on a clone, see docs/tactical-combat.md "As built (slice 1)") and
 * the planned position of a unit after its drafted steps. Nothing here changes the game state.
 */
import { BALANCE } from '@firstfall/sim/data/balance';
import { aiOrders } from '@firstfall/sim/battle/ai';
import { getBattle, playRound, refreshBattle } from '@firstfall/sim/battle/engage';
import { stepApCost } from '@firstfall/sim/battle/query';
import { battleOutcome, resolveRound, type BattleEvent } from '@firstfall/sim/battle/resolve';
import { cloneState } from '@firstfall/sim/draft';
import type {
  BattleCellId,
  BattleResult,
  BattleState,
  GameState,
  UnitOrder,
} from '@firstfall/sim/types';

/** One played round: the battle before and after it and what happened in between. */
export interface PlaybackRound {
  before: BattleState;
  after: BattleState;
  events: BattleEvent[];
}

export interface BattlePlayback {
  battleId: string;
  rounds: PlaybackRound[];
  /** performance.now() when the playback (re)started. */
  startedAt: number;
  /** Set when the last round ended the battle. */
  result?: BattleResult;
}

/** The orders being drafted for the open battle, per unit, and the selected battle unit. */
export interface BattlePlan {
  battleId: string;
  selected: string | null;
  orders: Record<string, UnitOrder>;
}

/**
 * The timeline of the next round(s) of a battle, exactly as `battleOrders` (`count` 1) or
 * `battleAutoResolve` (`count` = rounds left) will play them: on a clone of the state, the same
 * refresh, the same AI orders and the same resolver as `playRound`.
 */
export function previewRounds(
  game: GameState,
  battleId: string,
  playerOrders: readonly UnitOrder[] | 'auto',
  count: number,
): PlaybackRound[] {
  const work = cloneState(game);
  const rounds: PlaybackRound[] = [];
  for (let i = 0; i < count; i++) {
    const probe = cloneState(work);
    const battle = getBattle(probe, battleId);
    if (!battle) break;
    refreshBattle(probe, battle);
    const before = structuredClone(battle);
    const early = battleOutcome(battle);
    if (early) {
      rounds.push({
        before,
        after: { ...before, result: early },
        events: [{ tick: 0, type: 'end', result: early }],
      });
      break;
    }
    const player = playerOrders === 'auto' ? aiOrders(battle, 'player') : playerOrders;
    const { battle: after, events } = resolveRound(battle, player, aiOrders(battle, 'fauna'));
    rounds.push({ before, after, events });
    if (after.result) break;
    playRound(work, battleId, playerOrders);
  }
  return rounds;
}

/** Rounds the player can still play in this battle this map turn. */
export function roundsLeft(battle: BattleState): number {
  return Math.max(0, BALANCE.battleRoundsPerTurn - battle.roundsThisTurn);
}

/**
 * The battle as the unit would stand after its drafted steps: on its last move's end cell with
 * the AP it has left. Used to plan the next step with the sim's read-only queries.
 */
export function plannedBattle(battle: BattleState, order: UnitOrder | undefined): BattleState {
  if (!order || order.steps.length === 0) return battle;
  const unit = battle.units.find((u) => u.id === order.unitId);
  if (!unit) return battle;
  let cell: BattleCellId = unit.cell;
  let ap = unit.ap;
  for (const step of order.steps) {
    if (step.kind === 'move') cell = step.path[step.path.length - 1] ?? cell;
    ap -= stepApCost(battle.field, unit.type, step);
  }
  return {
    ...battle,
    units: battle.units.map((u) => (u.id === unit.id ? { ...u, cell, ap: Math.max(0, ap) } : u)),
  };
}

/** Short strength label of a battle: units on the field plus queued, per side. */
export function battleLabel(b: BattleState): string {
  const n = (o: 'player' | 'fauna') =>
    b.units.filter((u) => u.owner === o).length + b.queues[o].length;
  return `You ${n('player')} vs ${n('fauna')} fauna`;
}
