/**
 * Helpers for mutating a *draft*: a private deep copy of GameState owned by the caller
 * (applyCommand / endTurn clone the input first). Never call these on a state you were given.
 */
import { BALANCE } from '../data/balance';
import type { GameState } from './types';

export function cloneState(state: GameState): GameState {
  return structuredClone(state);
}

export function allocId(draft: GameState, prefix: string): string {
  const id = `${prefix}-${draft.nextId}`;
  draft.nextId += 1;
  return id;
}

export function pushLog(draft: GameState, text: string): void {
  draft.log.push({ turn: draft.turn, text });
  if (draft.log.length > BALANCE.logLimit) draft.log.splice(0, draft.log.length - BALANCE.logLimit);
}
