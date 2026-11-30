import { replayFromSeed } from '@firstfall/sim/actions';
import { cellNeighbors, getGrid } from '@firstfall/sim/grid';
import type { GameState } from '@firstfall/sim/types';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { loadActionLog } from '../src/games/service';
import { createTestApp, resetDb, signUp, type TestContext } from './helpers';

let ctx: TestContext;
let cookie: string;

beforeAll(async () => {
  ctx = await createTestApp();
});
afterAll(async () => {
  await ctx.app.close();
  await ctx.handle.close();
});
beforeEach(async () => {
  await resetDb(ctx.handle);
  cookie = await signUp(ctx.app, 'player@example.com');
});

async function createGame(seed = 'test-seed', who = cookie) {
  const res = await ctx.app.inject({
    method: 'POST',
    url: '/api/games',
    headers: { cookie: who },
    payload: { seed, name: 'My colony' },
  });
  expect(res.statusCode).toBe(201);
  return res.json() as {
    game: { id: string; seq: number; turn: number; seed: string };
    state: GameState;
  };
}

function postActions(id: string, body: unknown, who = cookie) {
  return ctx.app.inject({
    method: 'POST',
    url: `/api/games/${id}/actions`,
    headers: { cookie: who },
    payload: body as object,
  });
}

function firstBarracksAction(state: GameState) {
  const city = state.cities[0];
  if (!city) throw new Error('no city');
  const map = state.system.planets.find((p) => p.id === state.startPlanetId)?.map;
  const at = map
    ? cellNeighbors(getGrid(map.frequency), city.pos).find(
        (n) => map.tiles[n]?.terrain === 'plains',
      )
    : undefined;
  if (at === undefined) throw new Error('no plains next to city');
  return {
    type: 'buildDistrict' as const,
    planetId: state.startPlanetId,
    at,
    district: 'barracks' as const,
  };
}

describe('games API', () => {
  it('requires a session', async () => {
    expect((await ctx.app.inject({ method: 'GET', url: '/api/games' })).statusCode).toBe(401);
    expect(
      (await ctx.app.inject({ method: 'POST', url: '/api/games', payload: {} })).statusCode,
    ).toBe(401);
  });

  it('creates a game on the server from the seed, lists and fetches it', async () => {
    const created = await createGame('alpha');
    expect(created.game.seq).toBe(0);
    expect(created.state.seed).toBe('alpha');
    expect(created.state.system.planets.some((p) => p.map)).toBe(true);

    const list = await ctx.app.inject({ method: 'GET', url: '/api/games', headers: { cookie } });
    expect(list.json().games.map((g: { id: string }) => g.id)).toEqual([created.game.id]);

    const one = await ctx.app.inject({
      method: 'GET',
      url: `/api/games/${created.game.id}`,
      headers: { cookie },
    });
    expect(one.statusCode).toBe(200);
    expect(one.json().state).toEqual(created.state);
  });

  it('generates a seed when none is given', async () => {
    const res = await ctx.app.inject({
      method: 'POST',
      url: '/api/games',
      headers: { cookie },
      payload: {},
    });
    expect(res.statusCode).toBe(201);
    expect(res.json().game.seed).toMatch(/^[\w-]{4,}$/);
  });

  it("hides other users' games", async () => {
    const created = await createGame();
    const other = await signUp(ctx.app, 'other@example.com');
    const id = created.game.id;
    expect(
      (await ctx.app.inject({ method: 'GET', url: `/api/games/${id}`, headers: { cookie: other } }))
        .statusCode,
    ).toBe(404);
    expect(
      (await postActions(id, { expectedSeq: 0, actions: [{ type: 'endTurn' }] }, other)).statusCode,
    ).toBe(404);
    expect(
      (
        await ctx.app.inject({
          method: 'DELETE',
          url: `/api/games/${id}`,
          headers: { cookie: other },
        })
      ).statusCode,
    ).toBe(404);
    const list = await ctx.app.inject({
      method: 'GET',
      url: '/api/games',
      headers: { cookie: other },
    });
    expect(list.json().games).toEqual([]);
  });

  it('applies actions authoritatively and stores the log', async () => {
    const { game, state } = await createGame();
    const res = await postActions(game.id, {
      expectedSeq: 0,
      actions: [firstBarracksAction(state), { type: 'endTurn' }, { type: 'endTurn' }],
    });
    expect(res.statusCode).toBe(200);
    const body = res.json() as { seq: number; state: GameState };
    expect(body.seq).toBe(3);
    expect(body.state.turn).toBe(state.turn + 2);

    const log = await loadActionLog(ctx.handle.db, game.id);
    expect(log).toHaveLength(3);
    // The stored state is exactly what replaying the stored log from the seed produces.
    const replayed = replayFromSeed(game.seed, log);
    expect(replayed.ok).toBe(true);
    expect(replayed.state).toEqual(body.state);

    const reloaded = await ctx.app.inject({
      method: 'GET',
      url: `/api/games/${game.id}`,
      headers: { cookie },
    });
    expect(reloaded.json().game.seq).toBe(3);
    expect(reloaded.json().state).toEqual(body.state);
  });

  it('rejects a stale expectedSeq with 409', async () => {
    const { game } = await createGame();
    expect(
      (await postActions(game.id, { expectedSeq: 0, actions: [{ type: 'endTurn' }] })).statusCode,
    ).toBe(200);
    const stale = await postActions(game.id, { expectedSeq: 0, actions: [{ type: 'endTurn' }] });
    expect(stale.statusCode).toBe(409);
    expect(stale.json()).toMatchObject({ code: 'seq_conflict', seq: 1 });
  });

  it('serializes concurrent requests for the same game', async () => {
    const { game } = await createGame();
    const results = await Promise.all(
      [0, 1, 2].map(() => postActions(game.id, { expectedSeq: 0, actions: [{ type: 'endTurn' }] })),
    );
    expect(results.map((r) => r.statusCode).sort()).toEqual([200, 409, 409]);
    expect(await loadActionLog(ctx.handle.db, game.id)).toHaveLength(1);
  });

  it('rejects an invalid action with 422 and stores nothing from the batch', async () => {
    const { game, state } = await createGame();
    const city = state.cities[0];
    if (!city) throw new Error('no city');
    const res = await postActions(game.id, {
      expectedSeq: 0,
      actions: [
        { type: 'endTurn' },
        { type: 'buildDistrict', planetId: state.startPlanetId, at: city.pos, district: 'farm' },
      ],
    });
    expect(res.statusCode).toBe(422);
    expect(res.json()).toMatchObject({ code: 'action_rejected', failedAt: 1 });
    const reloaded = await ctx.app.inject({
      method: 'GET',
      url: `/api/games/${game.id}`,
      headers: { cookie },
    });
    expect(reloaded.json().game.seq).toBe(0);
    expect(reloaded.json().state).toEqual(state);
    expect(await loadActionLog(ctx.handle.db, game.id)).toHaveLength(0);
  });

  it('rejects malformed bodies and ids with 400', async () => {
    const { game } = await createGame();
    expect(
      (await postActions(game.id, { expectedSeq: 0, actions: [{ type: 'nuke' }] })).statusCode,
    ).toBe(400);
    expect((await postActions(game.id, { actions: [{ type: 'endTurn' }] })).statusCode).toBe(400);
    expect(
      (await postActions('not-a-uuid', { expectedSeq: 0, actions: [{ type: 'endTurn' }] }))
        .statusCode,
    ).toBe(400);
  });

  it('deletes a game', async () => {
    const { game } = await createGame();
    const del = await ctx.app.inject({
      method: 'DELETE',
      url: `/api/games/${game.id}`,
      headers: { cookie },
    });
    expect(del.statusCode).toBe(204);
    expect(
      (await ctx.app.inject({ method: 'GET', url: `/api/games/${game.id}`, headers: { cookie } }))
        .statusCode,
    ).toBe(404);
  });
});
