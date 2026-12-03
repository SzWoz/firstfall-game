/**
 * GameAction is everything that can advance a game: player commands plus ending the turn.
 * A game is fully described by its seed and its ordered action log, which is what the server
 * stores and can replay to verify or rebuild state.
 */
import { applyCommand, type Command, type CommandResult } from './commands';
import { createNewGame } from './newGame';
import { endTurn } from './turn';
import type { GameState } from './types';

export type EndTurnAction = { type: 'endTurn' };
export type GameAction = Command | EndTurnAction;

/**
 * Version of the simulation *rules*. Bump it whenever a change in src/ (including data/balance)
 * makes the same seed + actions produce a different state, so stored action logs from older
 * versions are not replayed against new rules by accident.
 */
export const SIM_VERSION = 15;

export function applyAction(state: GameState, action: GameAction): CommandResult {
  if (action.type === 'endTurn') return { ok: true, state: endTurn(state) };
  return applyCommand(state, action);
}

export type ReplayResult =
  { ok: true; state: GameState } | { ok: false; state: GameState; failedAt: number; error: string };

/** Applies actions in order, stopping at the first rejected one (state is the last valid one). */
export function replay(initial: GameState, actions: readonly GameAction[]): ReplayResult {
  let state = initial;
  for (let i = 0; i < actions.length; i++) {
    const result = applyAction(state, actions[i] as GameAction);
    if (!result.ok) return { ok: false, state, failedAt: i, error: result.error };
    state = result.state;
  }
  return { ok: true, state };
}

export function replayFromSeed(seed: string, actions: readonly GameAction[]): ReplayResult {
  return replay(createNewGame(seed), actions);
}
