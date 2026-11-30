# Firstfall — guide for working in this repo

A browser turn-based 4X with a light city builder. The player starts as one colony city on a
hostile planet, conquers it, and later expands to other planets. Combat is turn-based on a hex map
(and, later, in space).

**Language:** talk to the user in Polish. Code, identifiers, file names and commit messages are in English.

**Scope:** implement only what the user asks for. Don't add game content (new units, resources,
mechanics) unless it was requested.

## Repo layout (npm workspaces)

```
packages/
  sim/        @firstfall/sim       pure, deterministic game simulation + static data
  protocol/   @firstfall/protocol  wire contract: zod schemas for actions and API bodies, DTO types
apps/
  web/        @firstfall/web       Vite + React + R3F client (runs on the host)
  server/     @firstfall/server    Fastify API + Drizzle (Postgres) + Better Auth (runs in Docker)
docker-compose.yml                 server + db for local development
docker/                            dev Dockerfile, entrypoint, Postgres init (creates firstfall_test)
```

Workspace packages are consumed as TypeScript source (no build step). Import sim modules by path:
`@firstfall/sim/hex`, `@firstfall/sim/data/units`, and so on. The `exports` map is `"./*": "./src/*.ts"`.

## Commands

The host needs Node `^20.19.0 || >=22.12.0` (see `.nvmrc` and `engines`). On an older Node, npm
silently skips rolldown's native binding and Vite and Vitest fail to start. The server container
uses its own Node 24.

```bash
npm run backend:up    # docker compose up -d --build: Postgres + API (migrates on start)
npm run dev           # web client on http://localhost:5173 (proxies /api -> 127.0.0.1:4000)
npm run typecheck     # tsc --noEmit in every workspace
npm test              # sim + protocol tests on the host, then server tests in Docker
npm run test:server   # server tests only (docker compose exec server npm test ...)
npm run lint          # eslint, including the architecture rules below
npm run format        # prettier --write .
npm run db:generate   # after editing apps/server/src/db/schema.ts: generate a SQL migration
npm run backend:logs
npm run backend:down
```

After every change, run `npm run typecheck && npm test && npm run lint`. Server tests need the
containers running (`npm run backend:up`).

Ports: the API runs on **4000**. Host port 3000 is often taken by other local apps. Postgres is
exposed on host port **5433**, user/password/db `firstfall`. The test database is `firstfall_test`.

In dev builds, the web store is exposed as `window.__firstfall` (`getState()`, `act()`, `endTurn()`,
`clickTile()` …) for browser-console debugging.

## Architecture rules (do not break these)

1. **`packages/sim` is pure TypeScript with no dependencies.** It must never import React, three,
   @react-three/*, zustand, zod or any other workspace package. ESLint enforces this
   (`no-restricted-imports`).
2. **`GameState` is plain JSON-serializable data.** No classes, methods, Map/Set, Dates or functions
   in the state. Derived data (territory, income, unit cap) is computed by functions in
   `sim/queries.ts` and never stored.
3. **Everything that advances a game is a `GameAction`** (`sim/actions.ts`): the player `Command`s
   (`sim/commands.ts`) plus `{ type: 'endTurn' }`. `applyAction(state, action) => { ok, state, error? }`
   never mutates its input. Internally `applyCommand` and `endTurn` clone the state (`cloneState`)
   and mutate only that private draft. Helpers that take a `draft` (in `draft.ts`, `combat.ts`,
   `fauna.ts`) must only ever receive such a clone.
4. **Determinism.** All randomness goes through `sim/rng.ts` (mulberry32). Its state lives in
   `GameState.rngState`. `Math.random()` and `Date` are banned in `packages/sim` (enforced by
   ESLint). Iterate in a deterministic order (e.g. units sorted by id). A game is fully defined by
   its seed and its action log: `replayFromSeed(seed, actions)` must reproduce the stored state
   exactly. Tests check this on both the sim and the server.
5. **`SIM_VERSION`** (`sim/actions.ts`) is the rules version. Bump it whenever a change in
   `packages/sim`, including balance numbers in `data/`, makes the same seed plus actions produce a
   different state. The server refuses to continue games whose `sim_version` differs (409
   `sim_version_mismatch`). `GameState.version` / `CURRENT_SAVE_VERSION` (`sim/newGame.ts`) is
   separate: it is the state _shape_ version, used by local saves.
6. **The server is authoritative** for signed-in games. The client applies an action locally
   (prediction) and queues it. The store sends pending actions with
   `POST /api/games/:id/actions { expectedSeq, actions }`. The server applies them in a
   transaction (row lock, all-or-nothing) and returns `{ seq, state }`. The displayed state is
   always `replay(serverState, stillPending)`, so the server wins. On 409/422 the client reloads the
   game. On network or 5xx errors it keeps the queue and retries.
7. **Validation lives at the edge:** request bodies are parsed with schemas from
   `@firstfall/protocol`. `GameActionSchema` has a compile-time check that it matches the sim's
   `GameAction` type exactly, so a new command won't compile until its schema exists.
8. **`apps/web/src/render` and `apps/web/src/ui` only read state and send actions** through the
   store (`dispatch`, `endTurn`, `clickTile`). Game rules never live there. If a view needs a rule
   (e.g. "where can I build?"), expose a read-only function from `sim` (such as
   `buildDistrictError`, `reachableTiles`) and call it.
9. **Hex grid:** axial coordinates `(q, r)`, pointy-top. Maps are rectangles stored in "odd-r"
   offset layout and converted with `offsetToAxial`. All hex math is in `sim/hex.ts`, covered by
   unit tests. Tiles are keyed by `hexKey(h)` = `"q,r"`.
10. **Planets are not hex spheres.** There are two views:
    - `SystemView`: the 3D solar system (sun and clickable planets on orbits). Orbit position =
      `orbitPhase + orbitSpeed * turn`, plus a visual-only drift.
    - `PlanetView`: a flat hex map of one planet (instanced hex prisms, `MapControls` camera).
      Only planets with `playable: true` have a `map`.
11. **Graphics stay simple:** flat colors and basic geometry. Function first, looks later.

## Packages in detail

```
packages/sim/src/
  types.ts      GameState and all state types
  hex.ts        axial hex math (+ hex.test.ts)
  rng.ts        seeded RNG (+ rng.test.ts)
  noise.ts      seeded value noise for terrain
  mapgen.ts     star system + planet map generation
  newGame.ts    createNewGame(seed), CURRENT_SAVE_VERSION
  queries.ts    read-only helpers: territory, income, unit cap, lookups, formatYear
  commands.ts   Command union, applyCommand, buildDistrictError (+ commands.test.ts)
  actions.ts    GameAction, applyAction, replay, replayFromSeed, SIM_VERSION (+ actions.test.ts)
  movement.ts   Dijkstra pathing, reachableTiles
  combat.ts     damage formula, unit/nest attacks (+ combat.test.ts)
  fauna.ts      fauna AI and nest spawning
  turn.ts       endTurn (+ turn.test.ts)
  draft.ts      cloneState, allocId, pushLog (draft-only helpers)
  testing.ts    hand-built fixtures for tests (makeTestState, addUnit, setTerrain)
  data/         static, typed definitions: terrain.ts, districts.ts, units.ts, balance.ts

packages/protocol/src/index.ts   GameActionSchema, CreateGameBodySchema, PostActionsBodySchema,
                                 GameSummary/GameDetail/PostActionsResponse, ApiError codes

apps/server/src/
  env.ts           zod-validated environment
  app.ts           buildApp({ env, db }), used by main.ts and by tests via app.inject()
  db/schema.ts     Drizzle tables: Better Auth (user, session, account, verification), games, game_actions
  db/client.ts     createDb, runMigrations (migrations in apps/server/drizzle/, committed)
  auth/            Better Auth config, /api/auth/* bridge, requireUser preHandler
  games/           service.ts (create/list/get/delete/applyActions), routes.ts
apps/server/test/  integration tests against firstfall_test (helpers.ts: createTestApp, signUp, resetDb)

apps/web/src/
  api/client.ts    typed fetch wrapper for the API (ApiRequestError)
  store/           gameStore.ts (sessions: local guest | remote; sync queue), persistence.ts (IndexedDB)
  render/          R3F scenes: SystemView, PlanetView, TerrainLayer, Structures, UnitMesh, HexHighlight, TextSprite
  ui/              MainMenu (auth, game list, guest), TopBar/ResourceBar, SelectionPanel, DistrictPicker, LogPanel, HUD
```

## API

| Method | Path                     | Notes                                                                                       |
| ------ | ------------------------ | ------------------------------------------------------------------------------------------- |
| \*     | `/api/auth/*`            | Better Auth (email + password); httpOnly session cookie                                     |
| GET    | `/api/me`                | current user or 401                                                                         |
| GET    | `/api/games`             | the user's games, most recently updated first                                               |
| POST   | `/api/games`             | `{ name?, seed? }`: the server generates the world, 201 `GameDetail`                        |
| GET    | `/api/games/:id`         | `GameDetail`; another user's game returns 404                                               |
| POST   | `/api/games/:id/actions` | `{ expectedSeq, actions[] }` → `{ seq, state }`; 409 seq/version, 422 rejected (`failedAt`) |
| DELETE | `/api/games/:id`         | 204                                                                                         |

Every error body has the `ApiError` shape `{ error, code, failedAt?, seq? }`.

## Game rules (current slice)

- Resources: food, materials and energy. Income per turn is the city center
  (`BALANCE.cityCenterIncome`) plus district income, minus unit food upkeep. Shown in the HUD as
  `(+n)`.
- Territory = every tile the city owns (center and districts) plus their neighbors. A district can
  be built on any undeveloped tile inside the territory or directly next to it. It costs materials
  and must stand on allowed terrain.
- Terrain (`TerrainId`, defined in `sim/data/terrain.ts`): `deepWater` (open ocean), `water`
  (shallow coastal water and lakes), `sand` (beaches, deserts), `plains`, `forest`, `hills`,
  `mountains`, `snow` (polar caps and snowy peaks), `swamp`, `alienNest`. Move cost / defense bonus:
  sand and plains 1/+0, swamp 2/+0, forest and hills 2/+1, mountains 3/+2, snow 3/+1. Districts by
  terrain: habitat on plains/forest/sand/hills, farm on plains/forest, mine on hills/mountains,
  barracks on plains/sand.
- Planet generation (`sim/mapgen.ts`, 30x20, seeded): an Earth-like map. Elevation is fractal noise
  plus a domain-warped continent mask (one large main continent, 1–2 smaller ones, 2–4 islands);
  ~40% of tiles are below sea level. Water within one tile of land (and lakes) is shallow `water`,
  the rest `deepWater`. Ridged noise forms mountain ranges with hills around them. Temperature
  falls towards the top/bottom rows and with altitude (polar `snow` caps, snowy peaks). Moisture
  (noise + distance to water) picks forest / plains / swamp / desert sand, then a majority filter
  smooths the lowland biomes into regions; warm low coasts get sandy beaches. Thresholds are
  percentiles, so every seed gets a similar mix. The city starts on plains away from edges and
  poles, with passable neighbors, forest and hills/mountains nearby, and at least 30% of the map
  reachable by land. Nests go on reachable plains/forest/swamp far enough from the city.
- Units: one per tile. Both water types and nests are impassable. Moving costs the terrain's `moveCost`. A
  newly trained unit can act from the next turn. An attack targets an adjacent enemy or nest and
  ends the unit's movement.
- Damage = `round(atk² / (atk + def) * damageScale) + rand(-1..1)`, minimum 1. Defense includes the
  defender's terrain bonus. A defender that survives counterattacks. Nests don't counterattack;
  destroying one sets `milestones.firstNestDestroyed`.
- Fauna: each nest spawns a Crawler every `nestSpawnInterval` turns, up to `maxFaunaPerNest` alive.
  A Crawler hunts player units within `sight`, otherwise raids a city within sight (steals
  resources), otherwise wanders, leashed to its nest.
- `endTurn` order: income → fauna act → nests spawn → player units refresh → `turn++`.
  The year is shown as `FF+<turn>`.

## How to add a new district type

1. Add its id to `DistrictId` in `packages/sim/src/types.ts`.
2. Add a `DistrictDef` entry to `DISTRICTS` in `packages/sim/src/data/districts.ts` (cost, income,
   allowedTerrain, unitCap, enablesUnits, color). TypeScript will flag the missing record key
   until you do. The protocol schema picks up the new id automatically from `DISTRICT_IDS`.
3. If it only produces resources, unit capacity or unit training, you're done: income, cap,
   training checks, the build UI and the picker all read `DISTRICTS`.
4. If it needs new behavior, add it as a rule in `sim` (e.g. a query in `queries.ts` or a step in
   `turn.ts`), driven by a field on `DistrictDef`. Never check `district === 'x'` in render or UI
   code, except for purely visual choices such as `structureHeight` in `render/layout.ts`.
5. Add or extend tests in `packages/sim/src/*.test.ts`. Bump `SIM_VERSION`, because existing logs
   may replay differently.

## How to add a new unit type

1. Add its id to `UnitTypeId` in `packages/sim/src/types.ts`.
2. Add a `UnitDef` to `UNITS` in `packages/sim/src/data/units.ts` (owner, stats, moves, cost,
   upkeep, sight). The protocol schema reads unit ids from `UNITS`.
3. Player units: list the id in some district's `enablesUnits`. `trainUnit` and the UI pick that up.
   Make the Train button generic if more than one trainable unit exists (it is hard-wired to Marine
   right now).
   Fauna units: spawn them from `fauna.ts` (e.g. a per-nest spawn table in `data/`).
4. Give it a look in `apps/web/src/render/UnitMesh.tsx`. Use basic geometry.
5. Add tests for any new rules (combat, movement, AI), and bump `SIM_VERSION`.

## How to add a new player command

1. Add the variant to `Command` in `sim/commands.ts` and handle it in `applyCommand`. The
   exhaustive `switch` won't compile until you do.
2. Add the matching zod object to `GameActionSchema` in `packages/protocol`. The compile-time
   `Exact` check fails until the schema and the type agree.
3. Send it from the web store with `act(...)` / `dispatch(...)`. The server needs no changes.

## How to change the database

Edit `apps/server/src/db/schema.ts`, run `npm run db:generate`, and commit the generated SQL in
`apps/server/drizzle/`. The server applies pending migrations on start. Tests migrate
`firstfall_test` in `test/globalSetup.ts`.

## Testing conventions

- Sim tests use the small hand-built maps from `sim/testing.ts`. Don't depend on procedural
  generation, except in the generation, replay and determinism tests themselves.
- For anything random, assert ranges and determinism (same seed → same result), not exact values.
- Server tests are integration tests: they run against real Postgres (`firstfall_test`), use
  `app.inject()`, truncate tables before each test, and run files sequentially.
