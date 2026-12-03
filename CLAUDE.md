# Firstfall — guide for working in this repo

A browser turn-based 4X with a light city builder. The player starts as one colony city on a
hostile planet, conquers it, and later expands to other planets. Combat is turn-based on a hex grid laid over a spherical planet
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
`@firstfall/sim/grid`, `@firstfall/sim/data/units`, and so on. The `exports` map is `"./*": "./src/*.ts"`.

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
   `fauna.ts`, `battle/engage.ts`) must only ever receive such a clone. `resolveRound` clones
   the battle it gets.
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
9. **Spherical grid:** a planet map is a geodesic (Goldberg) grid on the unit sphere: the vertices
   of an icosahedron subdivided `frequency` times are cell centers, `10 * f^2 + 2` cells, all
   hexagons except exactly 12 pentagons (5 neighbors). A cell is a dense integer `CellId`;
   `PlanetMap.tiles[cellId]`. All grid math (neighbors in ring order, step distance, cells in
   range, corners, direction -> cell) is in `sim/grid.ts`, built from `frequency` with exactly
   rounded arithmetic only (no trig), cached per module and never stored in state. Use
   `neighborsOf(map, cell)` / `gridOf(map)` from `queries.ts` in rules. +y is the north pole.
   Planets differ in size (`map.frequency`, see Game rules), never hard-code a frequency or
   cell count; cells keep the same world size on every planet.
10. **The planet is a globe; the grid is only an overlay.** There are two map views (plus the
    battle view, built the same way: a continuous displaced ground from the field's patches with
    the same texture sets and terrain shader in flat mode, the hex grid draped as lines, clicks
    raycast the ground and map the hit to the nearest hex; the field is built in field units, hex
    circumradius 1, and drawn in one group scaled by `BATTLE_HEX_SIZE` (2) world units, under an
    OrbitControls camera from a close-up of one squad to the whole field):
    - `SystemView`: the 3D solar system (sun and clickable planets on orbits). Orbit position =
      `orbitPhase + orbitSpeed * turn`, plus a visual-only drift.
    - `PlanetView`: one planet as a continuous, displaced, vertex-colored globe (plus ocean,
      rivers, atmosphere) with the cell grid, territory and highlights draped over it. Custom camera
      rig (`render/planet/cameraController.ts`, no OrbitControls): left drag pans the globe under
      the cursor, right drag turns the heading and tilt around the focus, the wheel zooms (no
      automatic tilt); a quaternion frame at the focus, so no pole or up-vector flips. It orbits
      the ground under the focus and keeps clear of the ground under the camera; the closest zoom
      is about half a cell spacing (a squad fills the view), the farthest 3 planet radii. Clicks raycast the globe and
      map the hit direction to a cell. Only planets with `playable: true` have a `map`.
      The globe radius is `planetRadius(map)` (40 world units at frequency 16, growing linearly
      with the frequency, so hexes keep their on-screen size) and the ground mesh has
      `8 * frequency` subdivisions; both live on the `PlanetSurface` (`surface.radius`,
      `surface.meshFrequency`). Use them, not constants, for anything in world units. The
      look was tuned at radius 20: every other world-unit length of the planet view (relief
      `LAND_SCALE` / `SEA_SCALE`, rivers, water, shader detail, lifts) is a tuned value times
      `WORLD_SCALE` (2, `render/planet/surface.ts`); models scale with `modelScale(cellSpacing)`.
      The globe is derived only from tile data (`terrain`, `elevation`) and the river polylines in
      `map.rivers`, plus visual detail noise seeded by `map.detailSeed` (`render/planet/surface.ts`), so editing tiles edits the
      planet. Gameplay never reads the rendered surface.
11. **Graphics:** the planet aims for a realistic look (smooth relief, biome blending, per-pixel
    rock / snow / micro relief in `render/planet/terrainMaterial.ts`). The ground uses CC0 Poly
    Haven photo textures (`apps/web/public/textures/terrain/`, credits in `CREDITS.md`), grouped
    into at most 8 texture sets in `render/terrain/looks.ts`; each terrain maps to one set
    (`TERRAIN_SET`, so a new terrain id won't compile until you pick its set). Districts and their
    buildings are detailed, animated procedural models (see "Models" below); every unit is an
    animated squad of several procedural figures (see "Unit models and animations" below); the
    UI stays simple. Visual-only code may use `Math.sin`, GLSL noise etc.; it must never feed
    back into the sim.

## Packages in detail

```
packages/sim/src/
  types.ts      GameState and all state types
  grid.ts       geodesic sphere grid: CellId, neighbors, distance, corners (+ grid.test.ts)
  rng.ts        seeded RNG (+ rng.test.ts)
  noise.ts      seeded 3D gradient / fractal / ridged noise (hash-based, also used by render)
  mapgen.ts     star system + planet surface generation (sub-cell sampling, ranges, biomes)
  rivers.ts     river polylines traced on a fine internal lattice (priority flood, flow)
  newGame.ts    createNewGame(seed), CURRENT_SAVE_VERSION, migrateSave (old local saves)
  queries.ts    read-only helpers: territory, income, unit cap, lookups, formatYear
  tileStats.ts  derived tile stats (sources, totals) and district yields (+ tileStats.test.ts)
  commands.ts   Command union, applyCommand (+ commands.test.ts)
  city.ts       new cities, population growth, city levels, border claims (+ city.test.ts)
  queue.ts      production queues of cities and districts: enqueue / dequeue / reorder,
                validation (enqueueError, districtSiteError), work rates, runQueues (+ queue.test.ts)
  actions.ts    GameAction, applyAction, replay, replayFromSeed, SIM_VERSION (+ actions.test.ts)
  economy.ts    city stocks, logistic networks, per-turn production (+ buildings.test.ts)
  movement.ts   Dijkstra pathing, reachableTiles
  combat.ts     damage formula, unit/nest attacks (+ combat.test.ts)
  fauna.ts      fauna AI and nest spawning
  turn.ts       endTurn (+ turn.test.ts)
  draft.ts      cloneState, allocId, pushLog (draft-only helpers)
  battle/       tactical battles (plan and API: docs/tactical-combat.md, "As built (slice 1)"):
                hexgrid.ts (flat axial hex grid), field.ts (generateBattleField, LOS, cover),
                query.ts (read-only: paths, hit chance, visibility, battleOrdersError),
                resolve.ts (resolveRound + event timeline), ai.ts (aiOrders), engage.ts (map
                side: openBattle, reinforcements, playRound, autoPlayBattles) (+ *.test.ts)
  testing.ts    hand-built fixtures for tests (makeTestState, addUnit, setTerrain, line, neighbors)
  data/         static, typed definitions: terrain.ts, districts.ts, units.ts, balance.ts,
                planetgen.ts (all planet generator knobs, incl. the planet sizes and features),
                features.ts (resource features), resources.ts (resource ids and names), tileStats.ts (stat defs, terrain base stats,
                STAT_RULES), buildings.ts (city and district buildings, incl. walls/turrets/boosts),
                battlefield.ts (OBSTACLES, PATCH_RULES and BATTLE_ABILITIES for battlefields)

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
  store/           gameStore.ts (sessions: local guest | remote; sync queue; battle view, drafted
                   orders and playback), battle.ts (round preview on a clone, planned unit state),
                   persistence.ts (IndexedDB)
  render/          R3F scenes: SystemView, PlanetView, Structures, UnitMesh, TextSprite,
                   Forests (instanced trees), Features (instanced feature markers);
                   planet/scatter.ts holds their shared placement helpers
  render/models/   procedural models: kit.ts (ModelBuilder, layers, materials, light/particle
                   shaders), Model.tsx (draws a ModelSpec, ModelClock), palette.ts (faction
                   colors -> tones), buildings.ts (`BUILDING_MODELS`: every building's model,
                   built alone for the battle view)
  render/city/     one merged model per city over its 7 cells: layout.ts (seeded lots on a
                   lattice in the center cell's tangent frame, spokes and outer streets, plazas
                   on the 7 cell centers kept clear for units, all set on the rendered ground),
                   filler.ts (filler blocks, one archetype set per class 1 Landfall .. 5
                   Metropolis), landmarks.ts (the colony lander and one model per city building,
                   tiers by city level), cityModel.ts (streets, sunk foundations, landmarks in
                   build order on their preferred ring, filler share and class growing with the
                   level, skybridges, air traffic, drones, shield dome; cached per city cell,
                   level, buildings and palette)
  render/district/ one merged model per district, the same way on its hex (no plate): filler.ts
                   (solid blocks in each type's style: grow halls, vertical farms, processing
                   blocks, silos, barracks blocks, hangars ...; habitats use the city filler),
                   landmarks.ts (the district buildings incl. the former upgrades, and each
                   type's core), districtModel.ts (access street, core, buildings in build order
                   on one lot each at 0.85 scale, filler share 60/85/100 % by level; a walled
                   district keeps its lots inside the wall and doesn't spill)
  render/walls.ts  perimeter walls: every cell of a walled site (a district, or all 7 city
                   cells) is walled; one wall runs along the outline of each group of
                   neighboring walled cells, inset a little, with corner towers and gates where
                   a street leaves, so neighboring walls join and never overlap
  render/units/    unit squads: rig.ts (RigBuilder: figures as bones, skinned and merged per
                   layer), animations.ts (AnimationId, Pose, clips), marine.ts / crawler.ts (model
                   + clip set), unitModels.ts (UNIT_MODELS, rig cache, squad scales), squad.ts
                   (SquadInstance: state machine, blending, hp figures, particles), UnitSquad.tsx,
                   battleAnim.ts (clip from playback events / cover), dying.ts + DyingUnits.tsx
                   (death clip of units removed from the map), mapUnit.ts (map placement, walks)
  render/planet/   globe: surface.ts (height/color field from tiles), rivers.ts (river courses
                   splined from map.rivers; carves beds and valleys into the surface), geometry.ts
                   (globe, ocean, river ribbons, grid lines, cell overlays, anchors),
                   terrainMaterial.ts (shader detail), waterMaterial.ts (ocean + river water),
                   Globe.tsx, CellOverlay.tsx, placement.ts, cameraController.ts (planet camera)
  render/battle/   BattleView.tsx (third view: tactical field, units, planning overlays, round
                   playback), layout.ts (cell positions on the terrain, timeline sampling),
                   terrain.ts (continuous displaced ground, water, relief-following hex lines,
                   draped overlays, height lookup and raycast; built once per field),
                   decor.ts (instanced trees, rocks, bushes, reeds, crystals), structures.ts
                   (wall, gate, vent, block and nest models), scene.ts (water, sky, fog)
  render/terrain/  looks.ts (ground texture sets and variants), textureArrays.ts (packs the photos
                   into two texture arrays for the triplanar splat)
  render/menu/     MenuScene.tsx: the main menu backdrop (shader planet, clouds, atmosphere,
                   moon, stars, a falling lander), its own small canvas
  ui/              MainMenu (nav: continue / new / load / commander, panes beside it), TopBar/
                   ResourceBar, SelectionPanel, DistrictPicker (BuildDock: drawer beside end turn),
                   SiteView (zoomed-in city or district: level, pop, queue, build list),
                   BattlePanel (battle planning, battles list), LogPanel, EndTurn, HUD (toasts,
                   turn banner, milestone); Logo (SVG emblem + wordmark), Intro (opening, once
                   per browser session), Starfield (intro backdrop), icons.tsx (resource and HUD
                   line icons). Styles: theme.css (tokens, buttons, `.panel` > `.panel-header` +
                   `.panel-body`), menu.css (logo, intro, menu), hud.css (in-game). Fonts are
                   self-hosted via @fontsource (Rajdhani for display, Inter for text).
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

- Resources (`sim/data/resources.ts`): food, materials, energy, ore (raw) and alloys (refined).
  There is no global pool: every city has its own `City.stock`. Cities in one **logistic
  network** share their stocks (`sim/economy.ts`): costs, building inputs and upkeep are drawn
  from the network (the paying city first, then the others in order), output goes into the
  producing city's stock, a raid hits only the raided city. Networks are derived, never stored
  (`logisticNetworks`); with no roads or trade routes yet, every city is its own network. Use
  `canAffordFrom` / `payFrom` / `networkStock` in rules, never touch one city's stock directly.
- Production per network (`produce` in economy.ts, the same code for the turn and for the HUD
  forecast `networkForecast`): (1) city center (`BALANCE.cityCenterIncome`), districts (base
  `income` plus the tile stat bonus, see below) and buildings without inputs produce; (2)
  processing buildings run in (city, cell, slot) order if the network has their `input`, else
  they are idle (`NetworkTurn.idle`); (3) player units eat, paid by their `homeCityId`. The HUD
  shows the stock and `(+n)` of the network of the city on the planet in view.
- Tile stats (`sim/tileStats.ts`, never stored): `fertility`, `sunlight`, `minerals`,
  `geothermal`. A land tile's stats are the sum of its terrain's base stats (`TERRAIN_STATS`), every
  matching situational rule (`STAT_RULES`: river floodplain, desert oasis, coast, forest edge,
  equatorial sun, low polar sun, high altitude, mountain foothills) and its feature, each clamped
  to >= 0. Water and nests have none. `tileStatSources` gives the breakdown the UI shows. A
  district earns +1 `resource` per `per` points of a stat (`DistrictDef.statYield`): farm food per
  2 fertility, mine materials per 2 minerals, habitat energy per 2 sunlight and per 2 geothermal.
  `districtYield(map, cell, district)` is the full income; use it, never re-derive bonuses in UI.
- Features (`Tile.feature`, `sim/data/features.ts`): `oreDeposit` (+3 minerals), `crystalField`
  (+2 sunlight +1 minerals), `geothermalVent` (+4 geothermal), `fertileGrove` (+3 fertility).
  Generated with the map (`placeFeatures` in `mapgen.ts`, knobs in `PLANETGEN.features`): per
  feature, clustered noise plus terrain/river/neighbor biases scores the eligible land cells and
  the top `density` share gets it; one feature per tile, never on nests, water or the start cell.
  At least one feature that helps a buildable district lies in the start city's first border ring
  (never on the city's own 7 cells).
- Cities (`sim/city.ts`, plan and slices in `docs/city-rework.md`): a city covers its center and
  all the center's neighbors (`cityCells`, 7 cells; every one has `Tile.ownerCityId`, no
  district). The start needs buildable land (plains/forest/sand/hills) on all of them. A city has
  `pop` and `growth`: every pop eats `BALANCE.popFood` from the network (production step 4); the
  network's food balance after that, split between its cities, plus buildings' `growth`, fills the
  growth box; at `growthThreshold(pop)` the city gains a pop while `pop < cityHousing` (base,
  `housing` of city buildings, districts and their buildings). A hungry network costs each of its
  cities its box and a pop (min 1). The city level is derived from pop (`cityLevel`,
  `BALANCE.cityLevelPop`, 5 levels).
- Territory and border: territory (`getTerritory`) = every city's 7 cells plus its border
  (`City.border`, stored: it depends on history). A new city's border is the ring around its 7
  cells; on reaching each new level (`City.borderLevel` remembers the highest one claimed) it
  claims `BALANCE.borderClaims[level - 1]` more cells, one at a time: the free cells next to its
  territory, scored by `borderScore` (closest to the center first, then land a district can use,
  features, stat bonus; water and nests last; ties by cell id). Districts don't extend it.
- Production queues (`sim/queue.ts`): every city (`City.queue`) and district (`Tile.queue`) has a
  queue of `QueueItem`s (`QueueOrder` + `progress`): `building`, `unit`, `district` (city only, a
  new district on a border cell, reserved while queued) and `level` (district only). Commands:
  `enqueue { site, order }`, `dequeue { site, index }` (full refund), `moveQueueItem { site, from,
to }`; `site` is `{ cityId }` or `{ planetId, at }`. The cost is paid from the site city's
  network when queued. Each turn (`runQueues`, cities by id, then districts by cell) the site's
  work rate (`siteWorkRate`: city `cityBaseWork + workPerPop * pop`, district
  `BALANCE.districtWork[level - 1]`) goes into the first order; leftover work carries on. Order
  work: `BuildingDef.work`, `UnitDef.work`, `DistrictDef.work`, `DistrictDef.levelWork`. A unit
  waits at full progress while the unit cap or spawn room is missing; a district waits while
  hostiles stand on its cell. Units count toward the cap when queued. Max `BALANCE.queueMax`.
- Buildings (`sim/data/buildings.ts`): one `BuildingDef` per id for cities (`site: 'city'`) and
  districts (`site`: district types); each stands at most once per site, in build order, no slots
  (`City.buildings`, `Tile.buildings`, read the latter with `districtBuildings`). `minLevel` is the
  city or district level it needs. Effects, all optional: `input` / `output` (production,
  processors idle without inputs), `boost` (percent on the district's own output, rounded half up
  by `applyBoost`), `defense` (units on the district's tile, or on any city cell for city
  buildings, `tileDefenseBonus`), `turretAttack` (district: shoots the weakest fauna on or next to
  the tile each turn, `runTurrets`), `unitCap`, `housing`, `growth`, `enablesUnits` (the site's
  queue may train them; districts also use `DistrictDef.enablesUnits`). The former district
  upgrades (perimeter wall, defense turret, fusion cell, crop drones, auto haulers, holo training)
  are buildings of level 2+ districts. A city can build a perimeter wall too (`site` lists
  `'city'`): it guards all 7 city cells. A district keeps its own income and stat bonus.
- District levels: 1 to `maxDistrictLevel(def)` (`levelCosts.length + 1`, 3 now), `Tile.level`
  (missing = 1, `districtLevel`), raised by a `level` queue order paying
  `levelCosts[target - 2]`. In the client, "Manage city / district" in the selection panel opens
  `SiteView`: the camera flies in (`GlobeCameraController.flyTo`, farther for a city); Esc /
  Back leaves it. Districts are placed with the build dock (or the city view): pick a type, click
  a highlighted border cell; that queues it in the city.
- Terrain (`TerrainId`, defined in `sim/data/terrain.ts`): `deepWater` (oceans and seas), `water`
  (shallow: small lakes), `sand` (beaches, deserts), `plains`, `forest`, `hills`,
  `mountains`, `snow` (polar caps and snowy peaks), `swamp`, `alienNest`. Move cost / defense bonus:
  sand and plains 1/+0, swamp 2/+0, forest and hills 2/+1, mountains 3/+2, snow 3/+1. Districts by
  terrain: habitat on plains/forest/sand/hills, farm on plains/forest, mine on hills/mountains,
  barracks on plains/sand.
- Planet size: the playable planet's grid frequency is picked (seeded) from
  `PLANETGEN.sizes.planet`: 16 / 20 / 24 / 28 (2562 to 7842 cells), weights 3 / 3 / 2 / 2, so the
  old size is the minimum and the smaller sizes are a bit more common. Sizes are keyed by body
  kind so moons can get their own range later. The generator knobs are tuned for
  `PLANETGEN.baseFrequency` (16); on a planet of frequency f, s = f / 16 and every noise
  frequency is multiplied by s (continental-scale ones by sqrt(s)), the warp divided by s,
  continent counts / radii scaled per kind, so ranges, biome patches, coasts and rivers keep
  their size in cells and a bigger planet simply has more of them. Bigger planets get
  `round(BALANCE.nestCount * s)` nests (3 to 5); cell distances (nest spacing, distance from the
  city) stay the same. `Planet.radius` (system view) is `PLANETGEN.systemRadius * s`.
- Planet generation (`sim/mapgen.ts`, knobs in `sim/data/planetgen.ts`, seeded): a continuous
  field on the sphere (elevation, ridges, temperature, moisture) is sampled at 13 points inside
  every cell (center plus points part-way to each corner and edge midpoint; 11 for pentagons).
  Each sample is classified on its own, then merged into the cell's single terrain by area share
  (`PLANETGEN.subcell`): water if at least half of it is below sea level, mountains if half its
  land is mountain, hills if half is upland or a fifth is mountain (range flanks), foothills next
  to ranges; the lowland biome is the one covering most of the cell. Elevation = spherical
  continent caps (one main continent, 1–3 secondary, a few islands) on domain-warped fractal
  noise; ~55% of the area is below sea level (`deepWater`). Ridged noise along the warped crests
  forms mountain ranges (chains of `mountains`) with `hills` around them. Temperature falls with
  |latitude| and altitude (polar `snow` caps, snowy peaks). Moisture (noise + distance to water)
  picks forest / plains / swamp / desert, then a majority filter smooths lowland biomes; warm low
  coasts get beaches. Small enclosed water bodies are lakes (`water`). Each tile stores
  `elevation` (sea floor < 0 < land, mountains highest) from its samples, for the globe.
  Rivers (`sim/rivers.ts`) don't follow cells: on a finer internal geodesic lattice (3x the grid
  frequency, never stored) a priority flood over the continuous surface height (plus a low-frequency bias so
  paths curve) gives every land node a downstream neighbor; rain-weighted flow (more rain up high)
  accumulates, the top ~2% of nodes by flow become rivers, extended upstream into their
  headwaters. Small systems and those draining only lowlands (unless a wet plain's big river) are
  dropped, and short, minor or deeply nested tributaries are pruned, so a continent gets a handful
  of major rivers with a few tributaries. The trees become polylines in `map.rivers` (`River`:
  `path`, `width` growing downstream, `elevation` falling downstream), warped by one smooth field
  (large-scale wandering) and given meanders that grow with width (lazy loops downstream, tight
  wiggles upstream) without crossing each other. Tributaries end exactly on a point of the river
  they join, main stems at their first point in a sea or lake cell. Cells a river crosses
  get `tile.hasRiver` but keep their land terrain; rivers have no gameplay effect.
  Thresholds are percentiles, so every seed gets a similar mix. The city starts on plains away
  from the poles, with passable neighbors, forest and hills/mountains nearby, and at least 15% of
  the planet reachable by land. Nests go on reachable plains/forest/swamp far enough away.
- Armies (derived, never stored): the units of one owner on a tile form an army, at most
  `BALANCE.armySize` (6); a tile never holds two owners. `unitsAt` lists them, `unitGroup`
  validates a group, `hasArmyRoom` checks space. `moveUnits { unitIds, to }` moves units of one
  tile together, as far as the slowest; a subset splits the army, a friendly tile merges into it
  (armies pass through friendly tiles, never hostile ones). `attack { unitIds, target }` opens a
  battle (below) against the adjacent tile. Fauna on one tile act as a pack (fauna.ts).
- Units: both water types and nests are impassable. Moving costs the terrain's `moveCost`. A
  newly trained unit can act from the next turn.
- Battles (`sim/battle/`, docs/tactical-combat.md): `attack` opens a battle between the group and
  everything hostile on the target tile (the whole army, a nest as a structure with the nest's
  hp); a fauna pack attacking an army in `endTurn` opens one too (city raids stay instant). It is
  stored in `GameState.battles` with its own RNG (seeded from the game RNG) and its own field:
  the 7 map hexes become 7 hex patches of radius 4 on a flat axial grid, built from tile data by
  `PATCH_RULES` (`sim/data/battlefield.ts`: obstacles with cover / sight, slow and high cells;
  a forest patch is mostly woods, a hill patch mostly high ground, a swamp patch mostly slow
  wetland, and rivers join across neighboring river patches as one course; `connectOpenGround`
  clears the fewest obstacles so no open cell is cut off).
  Units on the field are engaged: they can't move or attack on the map; a tile in a battle can't
  be attacked again. Rounds are WEGO: both sides' `UnitOrder`s (stance + move / shoot / melee
  steps paid with AP, `UnitDef.tactical`) run together over `battleRoundTicks` ticks in
  `resolveRound`, which also returns an event timeline (never stored). Hit chance = aim − cover
  − range penalty + high ground (− overwatch / advance penalty), clamped 5..95, one battle-RNG
  roll; damage is `rollDamage` against the plain unit defense; melee always hits. Commands:
  `battleOrders` (one round, fauna orders from `aiOrders`), `battleAutoResolve` (this turn's
  remaining rounds, AI on both sides), `battleRetreat`. A battle gets `battleRoundsPerTurn` (3)
  rounds per map turn. Each turn, armies on a battle's 7 hexes join its reinforcement queue and
  enter while their side has fewer than `battleMaxUnits` (12) on the field. After every round hp
  go back to the map units, the dead are removed for good, the nest's hp is written back (a
  destroyed nest becomes plains and sets `milestones.firstNestDestroyed`). A battle ends when a
  side has no units, structures or queue left, on retreat, or after `battleMaxRounds` (the
  defender wins).
- Damage (`combat.ts`) = `round(atk² / (atk + def) * damageScale) + rand(-1..1)`, minimum 1. On
  the map (turrets) defense includes the tile bonus (`tileDefenseBonus`); battles use cover
  instead.
- Nests (`sim/data/fauna.ts`, `NEST_LEVELS`): a nest has a level 1–3 (`NestState.level`, rolled
  at generation with `PLANETGEN.nestLevelWeights`, the nest nearest the start is level 1) that
  grows every `BALANCE.nestLevelUpTurns` turns (`ageNests`; damage doesn't reset it). Its level
  sets the fauna tiers it may spawn (`UnitDef.tier`), its capacity (most of its units alive) and
  `respawnTurns`. Below capacity its timer (`respawnIn`) counts down and spawns one unit, joining
  a pack of the same nest next to it when there is room; a full nest's timer stands still.
- Fauna: each nest spawns Crawlers as above.
  A pack hunts player armies within `sight` (opening a battle), otherwise raids a city within
  sight (steals resources), otherwise wanders, leashed to its nest. Engaged fauna don't act on
  the map and turrets don't fire at them.
- Battlefield structures (`sim/battle/`, `PATCH_RULES.district` / `.building`): a district's
  patch has one full-cover `building` block per building (up to `maxBlocks`) around its center; `perimeterWall`
  adds a gated `wall` ring; `defenseTurret` adds a turret trait (`BattleField.traits`): an enemy
  entering the patch takes one auto shot per round per turret, and the map turret stays silent
  while its patch is in a battle. A nest battle broods (`NEST_LEVELS.broodEvery` / `broodCount`):
  new map fauna on the nest tile that enter the field or the fauna queue; after the battle the
  nest's fauna above its capacity burrow back. A battle against a fauna army away from its nest
  is a swarm battle (`BattleState.swarm`): it broods on the swarm's own tile at its home nest's
  level, from a pool of its starting unit count; afterwards surviving brood rejoins the army up
  to 6, the rest returns to the nest within its capacity or burrows away.
- Side abilities (`BATTLE_ABILITIES` in `sim/data/battlefield.ts`, named by
  `PATCH_RULES.building[id].ability`, given by the building's trait to its owner): used with
  `battleOrders { ..., abilities: [{ ability, source: traitId, target? }] }`, validated by
  `battleAbilitiesError`, acting at tick 0 on the units then in their cells, then on cooldown
  (`BattleState.cooldowns`). Defense turret: suppressing fire (area, enemies −25 aim this round
  and −1 AP next round); perimeter wall: seal gates (gates impassable this round); crop drones:
  spotting (+15 aim at enemies in the area this round); auto haulers: supply drop (+1 AP next
  round to own units in the area). Fusion cell and holo training have no battle role. The
  player's auto AI uses ready abilities (`aiAbilities`).
- `endTurn` order: battles auto-play their remaining rounds (AI, battle id order) → production
  per network (pops eat last) → production queues work → cities grow (border claims) → fauna
  packs act → turrets fire → nests age → nests spawn → reinforcements join
  battle queues, battles get their rounds back → player units refresh → `turn++`.
  The year is shown as `FF+<turn>`.

## How to add a new district type

1. Add its id to `DistrictId` in `packages/sim/src/types.ts`.
2. Add a `DistrictDef` entry to `DISTRICTS` in `packages/sim/src/data/districts.ts` (cost, income,
   allowedTerrain, statYield, unitCap, enablesUnits, color). TypeScript will flag the missing record key
   until you do. The protocol schema picks up the new id automatically from `DISTRICT_IDS`.
3. If it only produces resources, unit capacity or unit training, you're done: income, cap,
   training checks, the build UI and the picker all read `DISTRICTS`.
4. If it needs new behavior, add it as a rule in `sim` (e.g. a query in `queries.ts` or a step in
   `turn.ts`), driven by a field on `DistrictDef`. Never check `district === 'x'` in render or UI
   code, except for purely visual choices (its look in `render/district/`).
5. Give it a core in `DISTRICT_CORES` (`render/district/landmarks.ts`, a `Record<DistrictId, …>`,
   so it won't compile without one) and a filler set in `render/district/filler.ts`, following
   "Models" below. Give it `work`, `housing`, `levelCosts` and `levelWork`, and add it to the
   `site` of the buildings that fit it (walls, turrets, plus its own boost building if it
   produces something).
6. Add or extend tests in `packages/sim/src/*.test.ts`. Bump `SIM_VERSION`, because existing logs
   may replay differently.

## Models (districts, buildings and every future structure)

Every city, district and building has a detailed, animated model built **in code** from
primitives with `ModelBuilder` (`render/models/kit.ts`). Any new district, building or other
structure gets its model the same way, at the same level of detail:

- **Far future:** the game is set centuries ahead, so every structure looks futuristic:
  faceted and octagonal hulls, glass domes and bands, glowing trim and energy rings, hovering
  and spinning parts, holograms, drones. Nothing should look like a present-day building.
  The same holds for units, poor ones included (see "Unit models and animations").
- **Sites are laid out on lots, never on plates** (`render/city/layout.ts`): a city or district
  gets a seeded lattice of lots in its center cell's tangent frame, set on the rendered ground,
  with streets and the units' standing spots (every city cell's center, a district's middle)
  kept clear. Each structure stands upright on its own foundation sunk into the ground, so the
  site follows the terrain; streets are draped ribbons. No discs, no plates, no flattening.
- **Landmarks and filler:** every built building is a landmark on the free lot closest to its
  preferred ring (`LANDMARK_RING`, `DISTRICT_RING`), placed in build order, so it always shows
  up in the same place; the other lots get filler whose archetypes depend on the level (city
  classes 1 Landfall .. 5 Metropolis, each district type its own set), filling a larger share of
  the lots with every level. A landmark fits within `LANDMARK_HALF` (city, 0.26) or
  `DISTRICT_LANDMARK_HALF` (0.2), a filler within `LOT_HALF` (0.11), base on y = 0, front +z.
- **Tiers by level** (`LandmarkCtx.tier`: the district level, or `landmarkTier(city level)`):
  level 1 is a clean, landed early-colony outpost (prefab modules, pods, domes, solar sails,
  landing legs; never a scrapyard), level 2 the finished version, level 3 adds extras (a second
  tower, holograms, drones, light rings). Every building model branches on `tier`.
- **Colors come from the palette** (`render/models/palette.ts`): a `ModelPalette` (primary,
  secondary, accent, glow) is turned into `Tones` (`hull`, `frame`, `accent`, `glow`, `worn`,
  …) and every model paints with those, so a faction's colors change every model at once.
  Structures passes one palette (`PALETTE` in `Structures.tsx`, later the faction's). Only
  colors that mean something stay fixed (plants, molten metal, water, red warning beacons, the
  building's / district's / upgrade's own `color` as a small marker). Cache keys include
  `paletteKey`.
- **Everything built is visible:** the former upgrades are buildings with their own models:
  the perimeter wall is a wall along the outline of the walled cells (`render/walls.ts`, joined
  with neighboring walled sites, a city's included), a turret a turret, boosts
  show the machines doing the work (drones, haulers, a fusion core).

- **No downloaded model files** (glTF, OBJ, textures) for structures. Everything is primitives
  (`box`, `cyl`, `cone`, `sphere`, `dome`, `torus`, `disc`, `quad`, `rock`, `strut`, `beam`,
  `windows`, or `add` for any three.js geometry), painted with vertex colors.
- **Layers, not materials:** put each primitive in a layer: `body` (painted surfaces), `metal`
  (machinery, pipes, panels, water), `glass` (translucent glazing), `lights` (self-lit) or `beams`
  (additive light cones). A layer is merged into one geometry and drawn with one shared material,
  so a model costs a handful of draw calls however detailed it is. Never create per-model
  materials or textures; extend the kit if a new kind of surface is needed.
- **Detail:** model the thing as it would really be built: structure (frames, legs, braces,
  ribs, roofs, parapets), equipment (tanks, pipes, fans, cabinets, ladders, antennas), surface
  detail (window grids, trim bands, hazard stripes, panel grids) and ground dressing (pads,
  paths, fences, rocks, plants). Use the building's `color` from `BUILDINGS` as its accent, so
  it reads at a glance from the globe view. Fix shapes that only look right from above: the
  camera tilts down to the horizon.
- **It must live:** every model has at least one animation, chosen from what the thing does:
  - lights (`lights` layer with a `Blink`): lit windows (`windows`, mostly steady, a few
    flickering), red `blink` beacons on anything tall, `pulse` for status LEDs, furnaces,
    grow lights, chasing `phase`s for light rings; `beam` cones under lamps and floodlights;
  - particles (`emit`): `smoke` from chimneys and exhausts, `steam` from vents and cooling,
    `dust` at digging and dumping points, `sparks` at molten metal, `mist` at sprinklers;
  - moving parts (`part` with `spin` / `swing` / `bob`): fans, rotors, flywheels, dishes,
    searchlights, tracking panels, flags, drills, vehicles on a loop. Parts nest (a drone
    bobbing while it circles).
    All animation runs on the shared `MODEL_TIME` clock (GPU for lights and particles, one
    transform per part on the CPU); each instance gets a seed so copies never move in sync.
- **Cheap:** a city or district is one merged `ModelSpec` (`cityModel`, `districtModel`),
  built once per cell, level, building list and palette and cached; a landmark's or filler's
  moving parts and emitters are routed through `onLot` into the site's spec. Never rebuild
  geometry per frame or per render. Keep particle counts small (tens per emitter).
- Visual only: models never read or change game rules (they may read static data such as a
  building's color). Check new models up close in the district view and from the normal globe
  view before finishing.

## Unit models and animations

Every unit is drawn as a **squad of several figures** (a marine unit is 5 soldiers, a crawler
unit a brood of 5 bugs of different sizes), built in code from the same primitives as the
structures (`ModelBuilder`, layers `body` / `metal` / `glass` / `lights` / `beams`, no
downloaded model files). Code lives in `apps/web/src/render/units/`.

- **Space setting, always:** the game is set centuries in the future, among the stars. Every
  unit must read as science fiction at a glance, including the poorest, cheapest ones.
  "Poor" means worn, mass-produced, patched sci-fi gear, never present-day or historical
  equipment. A cheap infantryman still wears a sealed environment suit or a vacuum-rated
  helmet with a lit visor, breathing gear, armor plates over the suit, and carries an energy or
  gauss weapon with glowing parts, cells or emitters, not a rifle that looks like a modern firearm.
  Use the futuristic language of the structures: angular and faceted shapes, glowing trim and
  status lights in the palette's `glow`, and tech details (antennas, sensor pods, drones,
  jump packs, holo-markers). Alien fauna look alien: bioluminescence, strange anatomy, not an
  Earth insect copy. If a model could pass for a soldier or animal of today, it is wrong.

- **One model per unit type:** `UNIT_MODELS: Record<UnitTypeId, UnitModelDef>` in
  `unitModels.ts`, so a new unit type won't compile without one. A `UnitModelDef` has its bone
  roles, `build(tones)` (a `RigBuilder` squad), `base` (pose applied before every clip),
  `clips`, `fx` (particle bursts: `hurt`, `attack`, `death`, optional `walk`), `colors`
  (`faction`: painted from the palette tones like the structures; `fauna`: fixed creature
  colors), `size` and the click target `hit`.
- **Rig:** each figure is a set of bones (body parts: hips / torso / head / arms / legs / weapon
  for soldiers, body / abdomen / head / mandibles / claws / six legs for bugs). Each bone's
  primitives are drawn around its pivot; `RigBuilder` merges the whole squad into one skinned
  geometry per layer (rigid weights), so a squad costs one draw call per layer and animating it
  is one transform per bone per frame. Rigs are built once per type and palette and cached
  (`unitRig`); never rebuild geometry per frame. Figures are authored in meters (a soldier is
  about 1.8 tall, front +z); `MAP_SQUAD_SCALE` / `BATTLE_SQUAD_SCALE` fit them to the views.
- **The full clip set is mandatory:** `ClipSet = Record<AnimationId, Clip>` with
  `idle, walkMap, walkBattle, attackMap, attackBattle, hurt, block, cover, death`
  (`animations.ts`), so a missing clip doesn't compile. A clip is a pure function of time that
  writes a figure's pose (`Pose.rot / off / scale` per bone role); it gets `t` (seconds into the
  clip), `time` (global), a per-figure `seed`, the figure index and the squad size, so figures
  never move in sync. `ONE_SHOT` gives the one-shot lengths (attacks, hurt, block, death);
  after one the squad falls back to its rest state (`idle` or `cover`). Clips cross-fade.
  Fewer figures stand as hp drops (`hpFrac`); fallen figures play `death` and sink away.
- **Look:** marines are stocky, heavy, mass-produced and worn line troopers in two-tone armor (the parts are
  authored slim and reshaped per bone by `shapes()` in `marine.ts`: shorter legs and torso, wider and deeper
  torso and hips, thicker limbs, a slightly smaller helmet): light hull plates
  (palette `hull`, scuffed, some worn replacements) with faction-accent stripes and panels over
  a dark flexible undersuit (`frame`) seen at the joints and waist. A big rounded-angular
  helmet encloses the head: a dark wrap-around visor with a lit HUD line (`glow`), a raised
  accent crest ridge, ear pods and a sensor lens on one side, over a ribbed metal neck seal with
  hoses. Chunky faceted chest and back shells and layered abdomen plates, large rounded
  pauldrons, thick bracers with accent bands and ribbed cuffs, bulky gauntlets with segmented
  fingers, a heavy utility belt (pouches, a console module, a medical pouch with a red cross),
  thigh, knee and shin plates, armored boots, a compact life-support pack with LEDs, and a
  long dark rifle with an integrated scope and a long shroud (one heavy variant with a drum
  cell). Per-figure variety: old faceted helmets, tape, mismatched pauldrons and shins, slung
  kit. The leader has a long blinking antenna, a headlamp and a hovering holo drone. The
  crawler brood is five original aliens of different sizes and color schemes: an eyeless head
  with a split jaw and membrane frills, sensory stalks with lit bulbs, lopsided chitin shells, a
  translucent dorsal sail, a glowing sac and veins, raptorial sickle arms and six many-jointed
  legs. Shooters have a muzzle-flash bone in `lights` (scaled to 0 except while firing), plus
  smoke; hits show sparks or ichor. Extra kit primitives for organic shapes: `loft`
  (superellipse sections along a path), `hose` (spline tube), `plate` (chamfered extruded
  outline), `bbox` (chamfered box) and `group` (a transformed sub-assembly).
- **Motion:** marines plant their feet with two-bone leg IK (`stance`, `stride`), aim with an
  analytic arm solver (`solveAim`) and keep the left hand on the gun (`leftArm`). They move
  like trained soldiers: idle is a combat-ready stance (knees bent, feet staggered, rifle at
  low ready, each figure sweeping its own sector, one on a knee), the battle walk a crouched
  advance with the rifle shouldered and no bob, the map walk a patrol at low ready; they fire
  in controlled bursts from a bladed stance or a knee, kneel and peek from cover, brace behind
  the rifle, stagger when hit and collapse heavily. The squad stands in a loose wedge.
  Crawlers walk an alternating tripod gait with body bob, abdomen lag and stalk bounce, coil
  and lunge with a bite, shudder when hit and flip over to die. Per-figure seeds keep every
  figure out of sync. Walk clips take their step phase from `ClipCtx.dist`, the meters the
  squad has actually moved (measured by `SquadInstance` in world space and divided by the
  squad's and figure's scale), one cycle per stride length, so feet never slide at any speed or
  view scale; a map cell is several squad lengths, so map and battle moves are runs.
- **Driving it** (`UnitSquad` props `state`, `stateKey`, `stateAge`, `duration`, `rest`,
  `hpFrac`, `facing`, `fade`): on the map `UnitMesh` reacts to what it sees change (position →
  `walkMap` while the squad glides to the new tile, `hasAttacked` set → `attackMap`, hp drop →
  `hurt`; a removed unit → `death` via `DyingUnits`). In battle `battleAnim.ts` derives the clip
  from the playback events (move → `walkBattle`, aim / hit / miss by the unit →
  `attackBattle`, hit on it → `hurt`, miss on it → `block`, death → `death`) and, standing still,
  `cover` when the sim's `coverAgainst` gives it cover against the nearest enemy, else `idle`.
  Read rules only through sim helpers; never re-derive them in render code.
- **Visual only:** squads never read or change game rules beyond static data and read-only
  sim queries. In dev builds `window.__squads` (by `unitSeed(id)`) shows each squad's clip and
  history; set `window.__squadForce = { state: 'death', stateKey: Date.now() }` to force a clip
  on every squad (null releases it). Check a new unit up close in the battle view and on the globe, with every clip.

## How to add a tile stat rule or a feature

- A situational stat rule: append a `StatRule` (`applies(ctx)`, `add`, `label`) to `STAT_RULES` in
  `sim/data/tileStats.ts`. Stats, income, the UI breakdown and previews pick it up.
- A new feature: add its id to `FeatureId` (types.ts), a `FeatureDef` to `FEATURES`
  (`sim/data/features.ts`), its placement biases and order in `PLANETGEN.features`, and a look in
  `apps/web/src/render/Features.tsx` (a `Record<FeatureId, …>`, so it won't compile without one).
- A new stat: add it to `TileStatId`, `TILE_STATS` and `emptyStats`, then let some district use it
  in `statYield`.
- All of these change income or maps: add tests and bump `SIM_VERSION`.

## How to add a battle terrain rule

- What a terrain, river or feature puts on its battlefield patch is a row in `PATCH_RULES`
  (`sim/data/battlefield.ts`): obstacle clusters, `slow` and `high` cells, or `blocked`. A new
  obstacle kind gets an id in `BattleObstacleId` (types.ts) and an `ObstacleDef` in `OBSTACLES`
  (cover 1/2, sight clear/thick/block). A new `TerrainId` or `FeatureId` won't compile until it
  has a row.
- Districts and buildings have their own `PATCH_RULES` tables: keep battle
  bonuses as data there, never as special cases in `battle/resolve.ts`.
- New tactical stats for a unit type go in its `UnitDef.tactical` block.
- It changes battles: add tests (`battle/*.test.ts`) and bump `SIM_VERSION`.

## How to add a new building

1. Add its id to `BuildingId` in `packages/sim/src/types.ts`.
2. Add a `BuildingDef` to `BUILDINGS` in `packages/sim/src/data/buildings.ts` (site, minLevel,
   cost, work, effects, color, description). The protocol schema reads ids from `BUILDING_IDS`;
   the site view lists it via `buildingsFor(site)`. A new kind of effect is a rule in `sim`
   driven by a field on `BuildingDef`; a battle role is a row in `PATCH_RULES.building`.
3. Give it a model in `BUILDING_MODELS` in `apps/web/src/render/models/buildings.ts` (a
   `Record<BuildingId, …>`, so it won't compile without one), following "Models" below.
4. Add tests and bump `SIM_VERSION`.

## How to add a new unit type

1. Add its id to `UnitTypeId` in `packages/sim/src/types.ts`.
2. Add a `UnitDef` to `UNITS` in `packages/sim/src/data/units.ts` (owner, stats, moves, cost,
   upkeep, sight, and its battle stats in `tactical`). The protocol schema reads unit ids from `UNITS`.
3. Player units: give it `work` and list the id in some district's or building's `enablesUnits`.
   The queues (`siteUnits`) and the site view pick that up.
   Fauna units: spawn them from `fauna.ts` (e.g. a per-nest spawn table in `data/`).
4. Give it a squad model in `UNIT_MODELS` in `apps/web/src/render/units/unitModels.ts` (a
   `Record<UnitTypeId, …>`, so it won't compile without one) with its full clip set, following
   "Unit models and animations" above. Map and battle views pick it up.
5. Add tests for any new rules (combat, movement, AI), and bump `SIM_VERSION`.

## How to add a new player command

1. Add the variant to `Command` in `sim/commands.ts` and handle it in `applyCommand`. The
   exhaustive `switch` won't compile until you do.
2. Add the matching zod object to `GameActionSchema` in `packages/protocol`. The compile-time
   `Exact` check fails until the schema and the type agree.
3. Send it from the web store with `act(...)` / `dispatch(...)`. The server needs no changes.

## How to change a planet's look or generation

- Generator tuning (planet sizes, water share, mountain/hill shares, ridge shape, biomes, rivers,
  start rules) lives in `sim/data/planetgen.ts`. It changes maps: bump `SIM_VERSION`.
- Everything the globe shows comes from tiles and `map.rivers`: changing a tile's `terrain` or
  `elevation` (by a future command or tool) changes the rendered planet; the globe is rebuilt when
  that signature changes. Biome ground colors are `TERRAIN[id].color`.
- Purely visual tuning (relief exaggeration, detail noise, snow line, rock, lighting, ocean)
  lives in `apps/web/src/render/planet/` and needs no version bump.

## How to change the database

Edit `apps/server/src/db/schema.ts`, run `npm run db:generate`, and commit the generated SQL in
`apps/server/drizzle/`. The server applies pending migrations on start. Tests migrate
`firstfall_test` in `test/globalSetup.ts`.

## Testing conventions

- Sim tests use the small hand-built all-plains sphere from `sim/testing.ts` (frequency 5, 252
  cells, city on a hexagon cell). Address cells by relation (`neighbors(s, c)[i]`,
  `line(s, from, k)[k]` = a cell k steps away), never by hard-coded ids. Don't depend on
  procedural generation, except in the generation, replay and determinism tests themselves.
- For anything random, assert ranges and determinism (same seed → same result), not exact values.
- Server tests are integration tests: they run against real Postgres (`firstfall_test`), use
  `app.inject()`, truncate tables before each test, and run files sequentially.

## How to add a new resource

1. Add its id to `ResourceType` in `packages/sim/src/types.ts` and a `ResourceDef` to `RESOURCES`
   in `sim/data/resources.ts`; extend `emptyResources` and `BALANCE.startingResources` (both are
   full `Resources`, so they won't compile until you do).
2. The HUD needs a color class in `CLASS` in `apps/web/src/ui/ResourceBar.tsx` (+ `hud.css`).
3. Produce or consume it from a building's `output` / `input`. Bump `SIM_VERSION`; a change of
   the state shape also needs `CURRENT_SAVE_VERSION` and a step in `migrateSave`.
