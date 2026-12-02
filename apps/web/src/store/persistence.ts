import { del, get, set } from 'idb-keyval';
import { migrateSave } from '@firstfall/sim/newGame';
import type { GameState } from '@firstfall/sim/types';

const AUTOSAVE_KEY = 'firstfall:autosave';

export async function saveGame(state: GameState): Promise<void> {
  // Store as JSON text: guarantees we only persist plain serializable data.
  await set(AUTOSAVE_KEY, JSON.stringify(state));
}

export async function loadGame(): Promise<GameState | null> {
  const raw = await get<string>(AUTOSAVE_KEY);
  if (typeof raw !== 'string') return null;
  try {
    const parsed: unknown = JSON.parse(raw);
    const state = migrateSave(parsed);
    if (!state) {
      const version = (parsed as { version?: unknown } | null)?.version;
      console.warn(`Ignoring save with unsupported version ${String(version)}`);
    }
    return state;
  } catch (err) {
    console.warn('Corrupt save ignored', err);
    return null;
  }
}

export async function hasSave(): Promise<boolean> {
  return (await loadGame()) !== null;
}

export async function deleteSave(): Promise<void> {
  await del(AUTOSAVE_KEY);
}
