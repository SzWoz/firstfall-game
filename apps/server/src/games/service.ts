import { randomBytes } from 'node:crypto';
import type { GameDetail, GameSummary, PostActionsResponse } from '@firstfall/protocol';
import { SIM_VERSION, applyAction, type GameAction } from '@firstfall/sim/actions';
import { createNewGame } from '@firstfall/sim/newGame';
import { and, desc, eq } from 'drizzle-orm';
import type { Db } from '../db/client';
import { gameActions, games } from '../db/schema';

type GameRow = typeof games.$inferSelect;

function toSummary(row: GameRow): GameSummary {
  return {
    id: row.id,
    name: row.name,
    seed: row.seed,
    turn: row.turn,
    seq: row.seq,
    simVersion: row.simVersion,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  };
}

/** Server-side seeds may use real randomness: the seed itself is stored, so games stay replayable. */
function randomSeed(): string {
  return randomBytes(6).toString('base64url');
}

export async function listGames(db: Db, userId: string): Promise<GameSummary[]> {
  const rows = await db
    .select()
    .from(games)
    .where(eq(games.userId, userId))
    .orderBy(desc(games.updatedAt));
  return rows.map(toSummary);
}

export async function createGame(
  db: Db,
  userId: string,
  input: { name?: string | undefined; seed?: string | undefined },
): Promise<GameDetail> {
  const seed = input.seed ?? randomSeed();
  const state = createNewGame(seed);
  const [row] = await db
    .insert(games)
    .values({
      userId,
      name: input.name ?? `Colony ${seed}`,
      seed,
      simVersion: SIM_VERSION,
      turn: state.turn,
      seq: 0,
      state,
    })
    .returning();
  if (!row) throw new Error('insert returned no row');
  return { game: toSummary(row), state };
}

/** Returns the game only if it belongs to the user (others' games look like they don't exist). */
export async function getGame(db: Db, userId: string, id: string): Promise<GameDetail | null> {
  const [row] = await db
    .select()
    .from(games)
    .where(and(eq(games.id, id), eq(games.userId, userId)));
  return row ? { game: toSummary(row), state: row.state } : null;
}

export async function deleteGame(db: Db, userId: string, id: string): Promise<boolean> {
  const deleted = await db
    .delete(games)
    .where(and(eq(games.id, id), eq(games.userId, userId)))
    .returning({ id: games.id });
  return deleted.length > 0;
}

export type ApplyActionsResult =
  | { kind: 'ok'; value: PostActionsResponse }
  | { kind: 'not_found' }
  | { kind: 'sim_version_mismatch'; simVersion: number }
  | { kind: 'seq_conflict'; seq: number }
  | { kind: 'rejected'; failedAt: number; error: string };

/**
 * Applies a batch of actions authoritatively. All-or-nothing: if any action is rejected, nothing
 * is stored. The row lock serializes concurrent requests for the same game.
 */
export async function applyActions(
  db: Db,
  userId: string,
  id: string,
  expectedSeq: number,
  actions: readonly GameAction[],
): Promise<ApplyActionsResult> {
  return db.transaction(async (tx) => {
    const [row] = await tx
      .select()
      .from(games)
      .where(and(eq(games.id, id), eq(games.userId, userId)))
      .for('update');
    if (!row) return { kind: 'not_found' } as const;
    if (row.simVersion !== SIM_VERSION)
      return { kind: 'sim_version_mismatch', simVersion: row.simVersion } as const;
    if (row.seq !== expectedSeq) return { kind: 'seq_conflict', seq: row.seq } as const;

    let state = row.state;
    const log: (typeof gameActions.$inferInsert)[] = [];
    for (let i = 0; i < actions.length; i++) {
      const action = actions[i] as GameAction;
      const result = applyAction(state, action);
      if (!result.ok) return { kind: 'rejected', failedAt: i, error: result.error } as const;
      log.push({ gameId: id, seq: row.seq + i + 1, turn: state.turn, action });
      state = result.state;
    }

    const seq = row.seq + actions.length;
    await tx.insert(gameActions).values(log);
    await tx.update(games).set({ state, seq, turn: state.turn }).where(eq(games.id, id));
    return { kind: 'ok', value: { seq, state } } as const;
  });
}

export async function loadActionLog(db: Db, gameId: string): Promise<GameAction[]> {
  const rows = await db
    .select({ action: gameActions.action })
    .from(gameActions)
    .where(eq(gameActions.gameId, gameId))
    .orderBy(gameActions.seq);
  return rows.map((r) => r.action);
}
