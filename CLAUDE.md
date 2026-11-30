# Firstfall — guide for working in this repo

A browser turn-based 4X with a light city builder. The player starts as one colony city on a
hostile planet, conquers it, and later expands to other planets. Combat is turn-based on a hex map
(and, later, in space).

**Language:** talk to the user in Polish. Code, identifiers, file names and commit messages are in English.

**Scope:** implement only what the user asks for. Don't add game content (new units, resources,
mechanics) unless it was requested.

## Commands

Requires Node `^20.19.0 || >=22.12.0` (see `.nvmrc` / `engines`, required by Vite 8).

```bash
npm run dev        # Vite dev server (http://localhost:5173)
npm run typecheck  # tsc --noEmit (strict)
npm test           # vitest run
npm run lint       # eslint, including the architecture rules below
npm run format     # prettier --write .
npm run build
```

After every change, run `npm run typecheck && npm test && npm run lint`.

In dev builds, the store is exposed as `window.__firstfall` (`getState()`, `endTurn()`,
`clickTile()` …) for browser-console debugging.

## Architecture rules (do not break these)

1. **`src/sim/` is pure TypeScript.** It must never import React, three, @react-three/* or zustand,
   and must never import from `render/`, `ui/` or `store/`. ESLint enforces this
   (`no-restricted-imports`). `src/data/` follows the same rule.
2. **`GameState` is plain JSON-serializable data.** No classes, methods, Map/Set, Dates or functions
   in the state. Derived data (territory, income, unit cap) is computed by functions in
   `sim/queries.ts` and never stored.
3. **A turn is a pure function:** `endTurn(state) => newState`. Player actions are typed commands
   (the `Command` discriminated union in `sim/commands.ts`), applied by
   `applyCommand(state, cmd) => { ok, state, error? }`. Neither function mutates its input: each
   clones the state (`cloneState`) and mutates only that private draft. Helpers that take a
   `draft` (in `draft.ts`, `combat.ts`, `fauna.ts`) must only ever receive such a clone.
4. **Determinism.** All randomness goes through `sim/rng.ts` (mulberry32). Its state lives in
   `GameState.rngState`. `Math.random()` and `Date` are banned in `sim/` and `data/` (enforced by
   ESLint). Iterate in a deterministic order (e.g. units sorted by id). The same seed plus the same
   commands must always produce the same state; tests check this.
5. **`src/render/` and `src/ui/` only read state and send commands** through the store
   (`dispatch`, `endTurn`, `clickTile`). Game rules never live there. If a view needs a rule
   (e.g. "where can I build?"), expose a read-only function from `sim` (such as
   `buildDistrictError`, `reachableTiles`) and call it.
6. **Hex grid:** axial coordinates `(q, r)`, pointy-top. Maps are rectangles stored in "odd-r" offset
   layout and converted with `offsetToAxial`. All hex math is in `sim/hex.ts`, covered by unit
   tests. Tiles are keyed by `hexKey(h)` = `"q,r"`.
7. **Planets are not hex spheres.** There are two views:
   - `SystemView`: the 3D solar system (sun and clickable planets on orbits). Orbit position =
     `orbitPhase + orbitSpeed * turn`, plus a visual-only drift.
   - `PlanetView`: a flat hex map of one planet (instanced hex prisms, `MapControls` camera).
     Only planets with `playable: true` have a `map`.
8. **Saves:** `store/persistence.ts` stores `JSON.stringify(GameState)` in IndexedDB (idb-keyval).
   The game autosaves after every `endTurn` and after a new game starts. `GameState.version` is the
   save format version. If you change the shape of the state, bump `CURRENT_SAVE_VERSION`
   (`sim/newGame.ts`) and add a migration in `loadGame`.
9. **Graphics stay simple:** flat colors and basic geometry. Function first, looks later.

## Folder layout

```
src/
  sim/       pure simulation
    types.ts      GameState and all state types
    hex.ts        axial hex math (+ hex.test.ts)
    rng.ts        seeded RNG (+ rng.test.ts)
    noise.ts      seeded value noise for terrain
    mapgen.ts     star system + planet map generation
    newGame.ts    createNewGame(seed)
    queries.ts    read-only helpers: territory, income, unit cap, lookups, formatYear
    commands.ts   Command union, applyCommand, buildDistrictError (+ commands.test.ts)
    movement.ts   Dijkstra pathing, reachableTiles
    combat.ts     damage formula, unit/nest attacks (+ combat.test.ts)
    fauna.ts      fauna AI and nest spawning
    turn.ts       endTurn (+ turn.test.ts)
    draft.ts      cloneState, allocId, pushLog (draft-only helpers)
    testing.ts    hand-built fixtures for tests (makeTestState, addUnit, setTerrain)
  data/      static, typed definitions (no logic)
    terrain.ts, districts.ts, units.ts, balance.ts (all tuning numbers)
  store/     zustand store wrapping GameState (gameStore.ts) + IndexedDB (persistence.ts)
  render/    R3F scenes: SystemView, PlanetView, TerrainLayer, Structures, UnitMesh, HexHighlight, TextSprite
  ui/        React HUD: TopBar/ResourceBar, SelectionPanel, DistrictPicker, LogPanel, MainMenu, HUD
```

## Game rules (current slice)

- Resources: food, materials and energy. Income per turn = city center (`BALANCE.cityCenterIncome`)
  - district income − unit food upkeep. Shown in the HUD as `(+n)`.
- Territory = every tile the city owns (center and districts) plus their neighbors. A district can
  be built on any undeveloped tile inside the territory or directly next to it. It costs materials
  and must stand on allowed terrain.
- Units: one per tile. Water and nests are impassable. Moving costs the terrain's `moveCost`. A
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

1. Add its id to `DistrictId` in `src/sim/types.ts`.
2. Add a `DistrictDef` entry to `DISTRICTS` in `src/data/districts.ts` (cost, income,
   allowedTerrain, unitCap, enablesUnits, color). TypeScript will flag the missing record key until
   you do.
3. If it only produces resources, unit capacity or unit training, you're done: income, cap,
   training checks, the build UI and the picker all read `DISTRICTS`.
4. If it needs new behavior, add it as a rule in `sim/` (e.g. a query in `queries.ts` or a step in
   `turn.ts`), driven by a field on `DistrictDef`. Never check `district === 'x'` in render or UI
   code, except for purely visual choices such as `structureHeight` in `render/layout.ts`.
5. Add or extend tests in `src/sim/*.test.ts`. If the state shape changed, bump the save version.

## How to add a new unit type

1. Add its id to `UnitTypeId` in `src/sim/types.ts`.
2. Add a `UnitDef` to `UNITS` in `src/data/units.ts` (owner, stats, moves, cost, upkeep, sight).
3. Player units: list the id in some district's `enablesUnits`. `trainUnit` and the UI pick that up.
   Make the Train button generic if more than one trainable unit exists (it is hard-wired to Marine
   right now).
   Fauna units: spawn them from `fauna.ts` (e.g. a per-nest spawn table in `data/`).
4. Give it a look in `render/UnitMesh.tsx`. Use basic geometry.
5. Add tests for any new rules (combat, movement, AI).

## Testing conventions

- Sim tests use the small hand-built maps from `sim/testing.ts`. Don't depend on procedural
  generation, except in the generation and determinism tests themselves.
- For anything random, assert ranges and determinism (same seed → same result), not exact values.
