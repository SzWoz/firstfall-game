# Tactical combat (design)

Goal: the planet map stays a turn-based 4X, but fights are played out on their own tactical
battlefield, like Age of Wonders: an attack on the map opens a battle, the battle is fought (or
auto-resolved), and the result is written back to the map.

Battles use **simultaneous turns** ("WEGO"): every round, both sides plan their orders while the
game is paused, then the round is executed for everyone at once, in real time, for a few seconds.
The player gets the XCOM-style decisions (cover, flanking, overwatch, positioning) without any
real-time micro, and the battle looks like a film instead of "one figure moves, everyone waits".
The same engine later runs space battles (ships moving and turning at the same time) and
off-field support such as air strikes, which look poor in strict alternating turns.

Why not real time: the game is a deterministic sim plus an action log with an authoritative
server (`replayFromSeed`, CLAUDE.md rules 3–6). A real-time battle needs a continuous input
stream, so either a real-time server or a trusted client. WEGO keeps the model: one round's
orders are one `GameAction`, and the round is resolved by a pure, deterministic function in
`packages/sim`. The server needs no changes, and later multiplayer needs no waiting (both sides
plan at the same time).

## 0. Armies on the map (prerequisite)

The map moves from "one unit per tile" to **armies**: a tile holds at most one army of up to
`BALANCE.armySize` (6) units of one owner.

**As built (slice 0 done):** armies are derived, not stored: the units of one owner on a tile are
its army (`unitsAt`), so there is no `Army` record and no save migration. Commands are
`moveUnits { unitIds, to }` (a subset splits, moving onto a friendly army merges) and
`attack { unitIds, target }`. The planned `Army` state, `splitArmy` / `mergeArmy` and the
migration below are not needed. Nest levels, capacity and the respawn timer are in
`sim/data/fauna.ts` (`NEST_LEVELS`). The battle brood fields of `NEST_LEVELS` come with slice 3.

- State: `Army { id, owner, planetId, pos, unitIds }` in `GameState.armies`; a `Unit` gets
  `armyId` instead of its own `pos`. Plain data (rule 2). This changes the state shape, so it
  needs `CURRENT_SAVE_VERSION` + a `migrateSave` step: every old unit becomes its own army of 1.
- Movement: an army moves as one; its moves left are the minimum over its units, and the move
  cost is the terrain's `moveCost` as now. Units that already spent their moves hold the army.
- Commands: `moveArmy`, `attackWith { armyId, at }`, `splitArmy { armyId, unitIds, to }`
  (to an adjacent free tile or a friendly army with room) and `mergeArmy`. A newly trained unit
  joins the army on the city tile, or forms a new army there; a full city tile blocks training.
- Fauna: Crawlers spawned by one nest form a pack (one army) up to the army size, so fauna fights
  come as groups, not single units.
- Map UI: one marker per army with a unit count; the selection panel lists the units, with
  split and merge.

## 1. Battles on the strategic map

- **Trigger:** an army attacking an adjacent enemy army or nest on the map (today
  `resolveUnitAttack` / `resolveNestAttack`) starts a battle instead of resolving the hit at once.
- **Participants:** the attacking army and the defending army, up to 6 units each. Like Age of
  Wonders, friendly armies on tiles next to the defended tile may join as **reinforcements**
  (attacker's side: armies next to both the attacker and the defended tile; defender's side:
  armies next to the defended tile), each side capped at `BALANCE.battleMaxUnits` (12) units on
  the field; the rest wait in the reinforcement queue (section 1b). A nest on the defended tile
  takes part as a structure. A district on the defended tile, or next to it, takes part with its
  buildings and upgrades (see 3).
- **Fauna attacks** happen inside `endTurn` and open a battle like any other attack; it runs from
  the next turn on (section 1b).
- **Battles last over map turns** (section 1b): engaged armies can't move or attack on the map
  until their battle ends; everything else on the map plays normally, and several battles can run
  at once (`GameState.battles`).
- **Result:** surviving units keep their remaining hp, dead units are removed for good
  (permadeath, no injuries), a nest's hp is
  written back (destroyed nest = `milestones.firstNestDestroyed`, as now). Units stay on their map
  tiles; winning doesn't move the attacker. The attacker's `hasAttacked` and moves are spent.
- **Auto-resolve:** the same round resolver with the AI giving orders to both sides, round after
  round, until the battle ends. Same rules, no rendering, so it is fair and costs nothing extra.
  Used for the "Auto-resolve" button, for queued fauna battles the player skips, and in tests.

## 1b. Battles over several map turns, two ways to fight

A battle is a lasting engagement on the map, not a one-click result. Its length comes from the
simulation itself: two Crawlers against six marines fall in the first round, a siege of a
walled district with a turret can last several map turns. There is no separate "threat level"
formula.

**Time rule: a map turn equals a battle turn.** Each battle gets `BALANCE.battleRoundsPerTurn`
(proposal: 3) rounds per map turn, never more. Time in the world moves only with `endTurn`:

- Playing rounds inside a battle **never** advances the map or any other battle. While you play
  one battle, the others wait, so you can't come out of a battle to find you lost the rest.
- When a battle has used its rounds for this map turn, the battle view says so and you go back to
  the map; it continues next turn.
- At `endTurn`, every battle that didn't get its rounds this turn has them played by the AI for
  both sides (auto mode), in battle id order, before production and fauna. Win and loss checks
  (later: game over) run only after that, at the end of `endTurn`.

**Two modes, one engine.** The only difference is who gives the orders in a battle's rounds:

- **Auto:** you leave the battle and the AI plays its rounds at `endTurn`. You steer it from the
  map: send reinforcements, retreat an army, or later call support.
- **Tactical (XCOM-like):** you enter the battle and play this turn's rounds yourself.

You can switch every map turn (auto for the first turns, take command at the decisive moment).
Auto and tactical use the same resolver, so their results are consistent.

**Reinforcements and the queue:** each side has at most `BALANCE.battleMaxUnits` (12) units on
the field. Armies that join (every friendly army next to the battle at the start of a map turn
joins automatically) don't overflow it: their units go into the side's **reinforcement queue**,
in order of arrival (map turn, then army id, then unit id). Whenever a unit of that side dies, the
first queued unit enters at the start of the next round, at the edge of its army's own patch. Queued
units are not on the field yet, so their army is not engaged: you can still move it away on the
map and its units leave the queue. A side whose field units are all dead and whose queue is
empty has lost.

**Leaving and coming back is seamless.** Entering or leaving a battle is only a view change, not
an action: it costs no rounds and changes nothing. You can stop in the middle of this turn's
rounds, go to the map (the battle view keeps its camera and selection), move armies next to the
battle as reinforcements or redirect queued ones, and come back to play the remaining rounds.
The battle view has a "Map" button and a panel listing nearby armies that can reach the battle
this turn; on the map, the battle marker opens it again. Armies moved next to the battle during
the turn join its queue at the start of the next map turn (time moves only with `endTurn`).

**Before `endTurn`** the HUD lists the battles that will be auto-played, with each side's strength
and a warning for battles you are losing or that threaten a city or district. After `endTurn` a
report shows what happened in each.

**On the map** a battle is a marker over the defended tile with both sides' strength bar and
the rounds played, and it opens the battle view on click.

Changes from the single-battle plan: no global lock; `battles: BattleState[]` instead of one
`battle`; a `roundsThisTurn` counter per battle (reset by `endTurn`); the `endTurn` order becomes
"battles auto-play → production per network → fauna act → turrets fire → nests spawn →
reinforcements join the queues → units refresh → `turn++`".

## 2. Time model

A battle is a sequence of **rounds**. A round is:

1. **Planning** (paused): the player gives orders; the AI computes its orders from the state.
2. **Execution**: `ROUND_TICKS` fixed ticks (proposal: 50 ticks at 10 ticks/s = 5 seconds of
   playback). All units act in the same ticks.

Inside the sim everything is integer: tactical cells, movement progress in thousandths of a cell
per tick, timers in ticks. No trig and no floats in rules (rule 4); the client interpolates
positions for display.

Each unit has **action points** per round (proposal: 2, like XCOM). A move costs 1 AP per
`speed` cells (terrain costs extra), a shot costs 1 AP. Orders happen in the order given, so
"move, then shoot" fires at the tick the move ends, and "shoot, then move" fires early and then
runs. A shot takes `aimTicks` from start to impact, so faster weapons fire first.

**Conflicts**, all resolved deterministically:

- Two units entering the same cell in the same tick: the one with higher `initiative` takes it,
  ties by unit id; the other stops on its previous cell and loses the rest of its move.
- A unit moving into a cell another unit is still leaving waits a tick (no swaps through each
  other, a swap stops both).
- A shot whose target died or left line of sight before it fires is not spent: the unit falls back
  to its stance (below), so plans never waste a whole round on a dead target.

**Stances** (one per unit, part of the orders) decide what a unit does with AP it didn't spend
and what it does when the situation changes mid-round:

- `overwatch`: reaction fire at the first enemy that moves inside its line of sight and range,
  with an aim penalty. This is the core counter to "run across the open".
- `hold`: shoots any enemy in range when its own orders are done, doesn't move.
- `advance`: may fire while moving, with a larger aim penalty.
- `retreat`: if hit this round, abandons the rest of its orders and moves to the nearest cover
  away from the shooter.

## 3. The ground battlefield

A battle is a **separate instance**: when it opens, the sim builds a fresh battlefield
(`generateBattleField(state, at)`) from what stands on the map around the fight, and stores it in
`BattleState.field`. Nothing on the field is read from the rendered globe; it is built only from
tile data (terrain, elevation, river, feature, district, buildings, upgrades, nest) of the 7 map
hexes and the battle seed, so the same battle always gets the same field. The client shows it in
its own scene (section 7), not on the globe.

What a map hex brings onto its patch is listed in one data table, `sim/data/battlefield.ts`
(`PATCH_RULES`, like `STAT_RULES` for tile stats): per terrain, river, feature, district,
building and upgrade, which obstacles, cover, elevation and battle structures it places, and any
side bonus (for example a wall's defense or a turret). A new terrain, building or upgrade gets a
row there, so battle bonuses stay data, not special cases in the resolver.

- **Grid:** a flat hex grid in axial coordinates (`sim/battle/hexgrid.ts`), not the spherical
  planet grid. The field is generated from the defended map tile and its neighbors (7 map hexes):
  each map hex becomes a patch of tactical cells (proposal: a hex of radius 4, so about 61 cells,
  and about 25 x 25 cells for the whole field). Attackers deploy on the side they came from.
- **Terrain** comes from each patch's `TerrainId`, scattered by a battle seed:
  - plains open;
  - forest with tree clusters (half cover, blocks sight through 2+ cells);
  - hills with raised cells (high ground: + aim, + sight);
  - mountains with impassable rock (full cover);
  - swamp slow;
  - water and deep water impassable;
  - a river crossing a patch as slow cells;
  - a feature as a prop (ore deposit rocks, vents).
- **Cover:** a cell next to a half or full obstacle gives cover against shots that cross that
  obstacle's side. Half cover −20 aim, full cover −40 (XCOM-like numbers, to tune). Flanked (no
  cover facing the shooter) means no cover bonus.
- **Line of sight:** a cube hex line between cell centers, blocked by full obstacles and by
  forests beyond the first cell. Fog of war: an enemy is shown only while some friendly unit sees
  it. The plan preview uses only what the player sees.
- **Districts** on the defended tile or next to it: the district's buildings stand on its patch
  as large full-cover blocks around the district center. Its upgrades matter here, and they help
  the district's owner whether that side attacks or defends:
  - `perimeterWall`: wall segments with gates at the patch edge;
  - `defenseTurret`: not a unit on the field, but a **hex trait** and a **side ability** (see
    "Upgrades: two roles" below);
  - boost upgrades: props only;
  - `cropDrones`, `autoHaulers`: may later become abilities, not in the first slice.
- **Upgrades: two roles.** A district upgrade has a map effect and a separate battle effect,
  both data on `UpgradeDef` (`battle` block) read through `PATCH_RULES`:
  - **Map:** as now. The turret fires at fauna on or next to its tile every `endTurn`
    (`runTurrets`), and the wall adds defense to units on the tile.
  - **Battle:** an upgrade gives its patch **hex traits** (cell properties that work by
    themselves) and its owner's side **special abilities** (used like a unit order, with a
    cooldown in rounds). Defense turret:
    - trait "turret coverage": enemies that move inside the covered cells take automatic
      reaction fire (`turretAttack`, one shot per round);
    - ability "suppressing fire": target a cell area, enemies there get an aim penalty and
      lose 1 AP next round (cooldown 2 rounds).
  - Perimeter wall: full-cover wall cells with gates (trait), plus the ability "seal gates":
    the gates become impassable for 1 round.
  - Boost upgrades get light battle roles later (crop drones: spotting, which reveals fog in an
    area; auto haulers: a supply drop that restores AP). Not in the first slice.
  - **No double counting:** while a district's patch is part of an ongoing battle, its turret
    doesn't fire on the map; it fights only through its battle traits and abilities.
- **Nests and swarms: the "brood" trait.** A battle against a nest or a swarm (a fauna army)
  gives the fauna side a **brood** trait: every few rounds new fauna units spawn on the field.
  What spawns depends on the **level** of the nest (a swarm takes the level of the nest it came
  from):
  - nests get `Nest.level` on the map (1–3):
    - **at map generation** each nest's level is rolled (seeded) with weights in
      `PLANETGEN.nestLevelWeights`, proposal 80% / 15% / 5% for levels 1 / 2 / 3; the nest
      closest to the start city is always level 1, so the opening stays fair;
    - **with age** a nest gains a level every `BALANCE.nestLevelUpTurns` turns (proposal 25),
      counted from its last level-up (`Nest.leveledAt`), up to level 3. The map shows the level
      on the nest, so an old nest left alone is a growing threat;
    - damage never resets a nest's age: a nest that survives a battle keeps counting.
  - **On the map** a nest's level also sets its fauna, replacing today's fixed
    `maxFaunaPerNest` / `nestSpawnInterval`:
    - **capacity:** the most fauna of this nest alive on the map at once, growing with the level
      (`NEST_LEVELS.capacity`), so fauna can't flood the map after a few turns;
    - **respawn timer:** while the nest is below capacity it counts down `respawnTurns` and then
      spawns one unit (a tier the level allows), then starts again if still below capacity.
      While full, no timer runs: the timer starts only when one of its units dies (or the level
      rises and adds capacity). A new nest starts empty and fills up this way.
  - fauna unit types get a `tier` (`UnitDef.tier`; the Crawler is tier 1, tier 2 and 3 fauna are
    new content to design later);
  - one data table, `NEST_LEVELS` in `sim/data/fauna.ts`, says per level how often it spawns,
    which tiers it may spawn, its map capacity and respawn time, and its battle brood. Starting
    proposal:

    | Nest level | Tiers | Map capacity | Map respawn | Battle brood every | Units per brood |
    | ---------- | ----- | ------------ | ----------- | ------------------ | --------------- |
    | 1          | 1     | 2            | 4 turns     | 3 rounds           | 1–2             |
    | 2          | 1–2   | 4            | 3 turns     | 3 rounds           | 1–3             |
    | 3          | 1–3   | 6            | 3 turns     | 2 rounds           | 2–4             |

  - count and types are rolled with the battle RNG (deterministic). New units respect the
    per-side cap.
  - **Where they appear:** at a nest, from the nest structure in the middle of its patch, and the
    brood stops when the nest is destroyed; in a swarm battle, from the fauna's edge of the field
    (burrowing in).
  - **The swarm brood has a budget:** a swarm has a spawn pool (proposal: its starting unit count)
    and stops when the pool is used up, so a swarm battle always ends. A nest's brood has no pool:
    destroy the nest or it keeps coming.
  - **After the battle, brood units stay up to the nest's capacity.** All living fauna of the
    nest (from before the battle and spawned in it) are counted; if they exceed the nest's map
    capacity, the first ones in a deterministic order stay (highest tier, then most hp, then id)
    and the rest burrow back into the nest (removed). Below capacity, the respawn timer runs as
    usual. In a swarm battle, spawned units join the swarm's army up to the army size; the
    overflow burrows back into the swarm's nest under the same capacity rule. So a nest you
    attack but don't destroy is full afterwards: finish it, or don't start.
  - In auto mode the brood works the same, so a high-level nest left on auto is a real,
    turns-long siege.

## 4. Combat rules

- **Hit chance** = unit `aim` − cover − distance penalty (beyond half range) + high ground +
  flanking bonus, clamped to 5..95%. One roll per shot from the battle's RNG.
- **Damage** reuses `baseDamage(attack, defense)` from `combat.ts`, so map and battle balance stay
  one formula. Terrain defense from the map doesn't apply in battle; cover replaces it.
- **Melee** (Crawlers): an attack on an adjacent cell, no hit roll, the target's cover doesn't
  apply. It ends the attacker's move.
- **End of battle:** one side has no units left, one side retreated (all its units left the field
  through its deployment edge, or the player pressed "Retreat": the survivors leave), or
  `MAX_ROUNDS` (proposal: 12) passed, and then the attacker withdraws.
- **RNG:** the battle gets its own RNG state, seeded from `GameState.rngState` when the battle
  opens, and the game RNG advances once. A battle's rolls don't depend on what the strategic map
  does around it.

New `UnitDef` fields, a `tactical` block per unit type: `ap`, `speed` (cells per AP), `range`,
`aim`, `aimTicks`, `initiative`, `sight`, `melee`. Marine: ranged rifle. Crawler: fast melee
swarm.

## 5. State, actions and determinism

```ts
interface BattleState {
  id: string;
  planetId: string;
  at: CellId; // the defended map tile
  round: number;
  rngState: number;
  field: BattleField; // cells: terrain, obstacle, cover, elevation (plain data)
  units: BattleUnit[]; // refers to map unit ids; position, hp, AP, stance, side
  structures: BattleStructure[]; // nests, walls
  traits: CellTrait[]; // turret coverage, gates, … (cell + effect + owner)
  abilities: SideAbility[]; // per side: id, source, cooldown left
  attacker: Owner;
}
// GameState: battles?: BattleState[]  (+ roundsThisTurn per battle)
```

All of it is plain JSON (rule 2). `battles` is optional, so old saves keep
loading; the rule change bumps `SIM_VERSION`.

Commands (protocol schemas follow, rule 7):

- `battleOrders { battleId, orders: UnitOrder[] }`: the player's orders for this round (rejected
  once the battle used its rounds for this map turn). The sim
  computes the AI's orders, validates both and **resolves the round in the same action**. So a
  round is one action, and replay works unchanged.
- `battleAutoResolve { battleId }`: plays the rest of this turn's rounds with AI orders for both
  sides (the battle continues at the next turn).
- `battleRetreat { battleId }`.

**Playback:** `resolveRound(battle, orders)` returns the new battle state **and a timeline of
events** (per tick: step, shot, hit, miss, death, spawn). The timeline is never stored. The client
gets it by running the same resolver on the state before the round (it already has it, as its
prediction), so the server keeps returning only `{ seq, state }`. The client then plays the
timeline in the battle view: interpolated moves, tracers, hits, deaths, with replay and speed
controls.

The AI's orders are computed in the sim from the full state, so in single player the client
knows them; that's fine for PvE. A future PvP mode sends sealed orders per side and resolves when
both are in (server side), which this design already allows.

## 6. AI

- **Crawlers:** charge the nearest visible enemy along the cheapest path, spread so they don't
  queue in one line, and flank units in cover when a free side is reachable in this round. Hungry,
  not clever: they never use stances.
- **Player units on auto-resolve:** move to the nearest cover with line of sight to an enemy,
  shoot the target with the best hit chance times damage, overwatch when no target is visible.
- All of it is deterministic: iterate units by id, ties broken by cell id.

## 7. Battle view (web)

- `render/battle/BattleView.tsx`: a third view next to `SystemView` and `PlanetView`. The field is
  a flat patch textured with the same terrain looks (`render/terrain/looks.ts`), with obstacles,
  the district's building and upgrade models (`render/models/`) placed on it, and the animated
  unit squads (`render/units/`, rule 11).
- Transition: the camera flies into the defended hex on the globe (`flyTo`), then cross-fades into
  the battle view; back out the same way when the battle ends.
- **Planning UI:**
  - click a unit, then a cell for a move (ghost path, AP cost);
  - click an enemy for a shot (hit chance and damage preview);
  - a stance switch per unit;
  - enemy threat ranges and overwatch cones drawn on the field;
  - "Execute round", "Auto-resolve" and "Retreat" buttons.
- **Execution:** playback of the timeline, then back to planning. "Replay round" plays it again.
- The UI only reads state and sends actions (rule 8). Hit chance, paths, LOS and threat ranges
  come from read-only sim functions (`battleHitChance`, `battlePath`, `battleVisibleCells`, …).

## 8. Later: air support and space

- **Air support:** an off-field asset (from a future district or building) gives an ability
  `callStrike { cell }` with a delay: it lands at a set tick of the **next** round. The target
  area is shown to both sides during planning, so enemies can move out of it. Playback shows the
  aircraft passing over. Under WEGO this is a real decision, not a free hit.
- **Space:** the same round/tick engine with a different field type: continuous integer 2D
  positions with heading, speed and turn rate instead of hex cells; orders are maneuvers (waypoint
  with arrival heading, facing, burn) and weapon arcs instead of cover. Everything above the field
  (rounds, orders as one action, timeline playback, AI, auto-resolve, RNG) is shared.

The engine core (`sim/battle/`) is written so the field is swappable: rounds, ticks, orders,
timeline, RNG and ending are generic; movement, sight and cover live in the field module.

## 9. Slices

0. **Armies on the map** (section 0): army state, save migration, move / attack / split / merge
   commands, Crawler packs, army markers and the army panel. Nest levels (rolled at generation,
   growing with age) and the per-level map capacity and respawn timer (`NEST_LEVELS`). Still with today's instant combat,
   so it can ship on its own. `SIM_VERSION` and `CURRENT_SAVE_VERSION` bump.
1. **Sim core** (`packages/sim/src/battle/`):
   - flat hex grid and field generation from the 7 map hexes via `PATCH_RULES`;
   - battle state, `tactical` unit stats;
   - round resolver with move, shot, melee, cover, LOS, overwatch and conflict rules;
   - Crawler AI and auto-resolve;
   - map attacks (and fauna attacks in `endTurn`) open battles that last over turns, with
     rounds per turn, auto-play at `endTurn` and reinforcements;
   - commands with protocol schemas;
   - tests for determinism, replay, cover, overwatch, conflicts and end conditions;
   - `SIM_VERSION` bump.
2. **Battle view MVP:** a flat field, units, planning UI (move, shoot, stance), timeline playback,
   auto-resolve and retreat buttons, transition from and to the globe.
3. **Districts and nests on the field:** buildings as cover, walls, upgrade hex traits and side
   abilities (turret coverage, suppressing fire, seal gates), nest levels and the brood trait
   (`NEST_LEVELS`, fauna `tier`).
4. **Depth:**
   - fog of war polish;
   - abilities (grenade, sprint);
   - unit facing if needed;
   - injuries instead of plain hp carry-over (to decide);
   - first air strike.
5. **Space battles** on the shared engine.

### As built (slice 1)

Slice 1 is done: `packages/sim/src/battle/` plus `sim/data/battlefield.ts`, map integration,
commands and protocol schemas, tests in `sim/src/battle/*.test.ts`. `SIM_VERSION` is 12. No
web UI yet; the battle view (slice 2) uses the API below.

**Modules**

- `battle/hexgrid.ts`: flat axial hex grid, integer only: `Axial`, `HEX_DIRS` (ring order),
  `hexDistance`, `hexNeighbors`, `hexRotate`, `hexesInRange`, `hexLine` (cube line with a fixed
  integer nudge).
- `battle/field.ts`: `generateBattleField(state, planetId, at, seed)` and the field geometry:
  `cellIdOf` / `axialOf`, `fieldCell`, `fieldNeighbors`, `fieldDistance`, `isOpenCell`,
  `enterCost`, `hasLineOfSight`, `coverAgainst`, `patchCells`, `patchOfMapCell`.
- `data/battlefield.ts`: `OBSTACLES` (tree, boulder, rock, crystal, vent, mound: cover 1 or 2,
  sight `clear` / `thick` / `block`; all impassable), `PATCH_RULES` (`terrain`, `river`,
  `feature`; each rule scatters obstacle clusters, `slow` and `high` cells; water patches are
  `blocked`), `PATCH_CLEAR_RADIUS`.
- `battle/query.ts` (read-only, for the view): `battleUnit`, `targetOf`, `enemyTargets`,
  `occupiedCells`, `searchField` / `fieldPath`, `battlePath(battle, unitId, to)`,
  `battleReachable(battle, unitId, ap?)` (cell → AP cost), `moveApCost`, `stepApCost`,
  `hitChanceFrom(field, type, from, to, mode)`, `battleHitChance(battle, shooterId, targetId,
mode)`, `expectedDamage`, `sightFrom`, `battleVisibleCells(battle, owner)`,
  `battleOrdersError(battle, owner, orders)`, `BATTLE_STANCES`, `MAX_ORDER_STEPS` (6),
  `MAX_PATH_CELLS` (32).
- `battle/resolve.ts`: `resolveRound(battle, playerOrders, aiOrders) => { battle, events }`
  (pure), `moveRate`, `freeCellsInPatch`, `enterReinforcements`, `battleOutcome`, the
  `BattleEvent` type.
- `battle/ai.ts`: `aiOrders(battle, owner)`.
- `battle/engage.ts` (map side): `battlesOf`, `getBattle`, `battleOfUnit`, `isEngaged`,
  `isQueued`, `isTileInBattle`, `openBattle`, `refreshBattle`, `joinReinforcements`,
  `playRound(draft, battleId, orders | 'auto')`, `retreatFromBattle`, `autoPlayBattles`,
  `resetBattleRounds`.

**State** (`types.ts`, all plain JSON): `GameState.battles?: BattleState[]` (in id order; the key
is removed when the last battle ends, so no save version bump). `BattleState { id, planetId, at,
attacker, defender, round, roundsThisTurn, rngState, field, units, structures, queues, result? }`.
`BattleField { patchRadius, span, offset, cells, patches }`: `cells` is a dense axial box, cell id
= `(r + offset) * span + (q + offset)`, `null` outside the field; `patches[0]` is the defended
tile, `patches[i + 1]` its map neighbor i (ring order), each a hex of radius
`BALANCE.battlePatchRadius` (4, 61 cells) centered `hexRotate({ q: 5, r: 4 }, i)` from the
middle. `BattleCell { q, r, patch, terrain, obstacle?, blocked?, slow?, high?, river? }`.
`BattleUnit { id (= map unit id), owner, type, cell, hp, ap, stance }`. `BattleStructure { id,
kind: 'nest', owner, cell, hp, defense }` (id `nest-<mapCell>`). `queues: Record<Owner,
ReinforcementEntry[]>` with `{ unitId, type, hp, patch }`. `BattleResult { winner, reason:
'annihilation' | 'retreat' | 'timeout' }`. Sides are owners (`'player' | 'fauna'`).

**Orders** (`UnitOrder`, validated by `battleOrdersError` and `UnitOrderSchema`):
`{ unitId, stance: 'overwatch' | 'hold' | 'advance' | 'retreat', steps: BattleStep[] }`, steps in
order: `{ kind: 'move', path: BattleCellId[] }` (adjacent open cells, starting next to where the
unit is at that point), `{ kind: 'shoot', target }` (ranged units), `{ kind: 'melee', target }`
(melee units); `target` is a unit id or structure id. A move costs `ceil(points / speed)` AP
(slow cells 2 points), a shot or strike 1 AP; the total must fit the unit's AP. Units without
orders keep their stance and have no steps.

**Events** (`BattleEvent`, every one has `tick`, 0..`battleRoundTicks`): `move { unitId, from,
to }`, `stop { unitId, at }`, `aim { unitId, target, mode }` (a shot or strike starts; reactions
land in the same tick), `cancel { unitId, target }` (target gone, AP refunded), `hit { unitId,
target, damage, chance, mode }`, `miss { unitId, target, chance, mode }`, `death { id, by }` (unit
or structure), `enter { unitId, owner, cell }` (reinforcement, at the end of a round),
`end { result }`. `mode` is `aimed`, `overwatch`, `advance` or `melee`. The client gets the
timeline by running `resolveRound` on the state before the round with the same orders, or by
calling `playRound` on a clone.

**Commands**: `attack { unitIds, target }` now opens a battle; `battleOrders { battleId, orders }`
(the fauna's orders come from `aiOrders`, the round is resolved in the same action; rejected
after `battleRoundsPerTurn` rounds this turn), `battleAutoResolve { battleId }` (rest of this
turn's rounds, AI for both sides), `battleRetreat { battleId }`. Schemas: `BattleStepSchema`,
`UnitOrderSchema` and the three actions in `GameActionSchema` (Exact check passes).

**Numbers** (`BALANCE`): `battleRoundTicks` 50, `battleAp` 2, `battleRoundsPerTurn` 3,
`battleMaxUnits` 12, `battleMaxRounds` 12, `battlePatchRadius` 4, half / full cover 20 / 40,
`battleRangePenalty` 5 per cell beyond half range, `battleHighGround` +15, overwatch / advance
penalties 15 / 25, hit chance clamped 5..95, `battleWaitTicks` 3. `UnitDef.tactical`: marine
ap 2, speed 4, range 7, aim 70, aimTicks 8, initiative 5, sight 8; crawler ap 2, speed 6, range 1
(melee), aimTicks 4, initiative 7, sight 7.

**Simplifications and deviations**

- Battle units' hp are written to the map after **every round**, and units killed in a round are
  removed from the map at once (not only when the battle ends), so the map, upkeep and the HUD
  always agree with the battle. A nest destroyed mid-battle becomes plains at once.
- Reinforcements: every non-engaged army of a side standing on one of the battle's 7 map hexes
  (the defended tile included) joins that side's queue at the start of each map turn (end of
  `endTurn`), not only armies "next to both the attacker and the defended tile". Queued units
  enter whenever their side has fewer than 12 on the field: right after joining, and at the end
  of every round (so at the cap, one enters per death). They enter at the free cell nearest their
  patch's center, not at the patch edge. A queued unit that moves off the 7 hexes, dies or gets
  engaged elsewhere leaves the queue (`refreshBattle`, before every round).
- A tile already fought over (or holding engaged units) can't be attacked again; armies join as
  reinforcements instead. Fauna packs skip prey on such tiles and don't strike from them.
- Turrets don't fire on the map at fauna engaged in a battle (they have no battle role yet).
  Nests keep spawning on the map during a battle; the spawned units join as reinforcements.
- No fauna brood, no districts, buildings, upgrades, traits or side abilities on the field yet
  (slice 3). `PATCH_RULES` has rows only for terrain, river and feature.
- Line of sight ignores obstacles right next to the shooter or the target (leaning out of
  cover; adjacent cover counts as cover instead). Cover is the best obstacle next to the target
  that is closer to the shooter than the target. No flanking bonus beyond losing cover. No fog
  of war in the resolver: shots need range and line of sight only; `battleVisibleCells` is for
  the view and the AI.
- Cell conflicts are resolved against the occupancy at the start of the tick: a mover waits for
  an occupied cell (giving up after `battleWaitTicks`), two movers into one free cell go by
  initiative then id, a swap stops both. The loser stops but keeps its later steps.
- Overwatch reacts only while the unit has no steps left and AP to spend (one reaction per AP),
  firing at once with the overwatch penalty. `advance` fires one snap shot per round while
  moving, only with AP not needed by its remaining steps. `retreat` reacts to the first hit
  (1 AP, best cover against the shooter within one AP of movement). Leaving the field by the
  deployment edge is not implemented; retreat is the `battleRetreat` command only.
- Crawler AI charges the nearest visible enemy unit (or, seeing none, any enemy), each to a
  different free cell next to it; no flanking logic. Player auto AI compares two shots from its
  cell with one shot from a cell within 1 AP plus a cover bonus (`COVER_WEIGHT`), else advances
  1 AP towards the nearest enemy on overwatch.
- Both sides wiped out at once: the defender wins. After `battleMaxRounds` rounds the defender
  wins (`timeout`).
- PvE only: sides are owners, and `battleRetreat` always retreats the player's side.

**Left for later slices:** the battle view (2); districts, walls, turret traits, abilities and the
nest brood with `NEST_LEVELS` battle fields (3); leaving by the deployment edge, fog of war in
the resolver, flanking bonus (4).

### As built (slice 2)

The battle view MVP is done, web only (no sim changes, `SIM_VERSION` stays 12).

- **Store** (`store/gameStore.ts`, helpers in `store/battle.ts`): view `'battle'` with
  `battleView { battleId }`; `openBattle` / `closeBattle` are pure view changes. `battlePlan
{ battleId, selected, orders }` holds the drafted orders (kept when you leave and come back to
  the same battle); `clickBattleCell` selects an own unit, adds a move step (path from
  `battlePath` on `plannedBattle`, the battle with the unit moved to its planned end cell and
  its AP reduced) or an attack step (`shoot` / `melee` by `tactical.melee`). `setBattleStance`,
  `clearBattleOrders`, `submitBattleOrders` (`battleOrders`), `autoResolveBattle`
  (`battleAutoResolve`), `retreatBattle` (`battleRetreat`), `replayBattleRound`.
- **Playback:** before dispatching, `previewRounds` runs the same steps as `playRound` on a clone
  (`refreshBattle`, early outcome, `aiOrders` for the fauna, `resolveRound`), one round for
  orders or all rounds left for auto-resolve, and keeps `{ before, after, events }` per round in
  `battlePlayback`. Its `after` equals the battle in the new state (checked in the browser). An
  ended battle is gone from the state, so the view shows the last `after` and the result.
- **View** (`render/battle/BattleView.tsx`, `layout.ts`): instanced hex prisms (terrain color,
  water low, high cells raised, rivers blue), obstacles as primitives (cones, dodecahedrons,
  octahedrons, vents, mounds), units as animated squads (`UnitSquad`, `render/units/`) with hp bars, the nest as a dome.
  Planning shows reachable cells (blue), attackable enemies (red), ghost paths and attack lines
  with the hit chance from the planned firing cell. Playback runs at 10 ticks/s: positions are
  interpolated along `move` events, hits and misses are tracer lines, the dead fade out, entering
  reinforcements appear at their tick; rounds of an auto-resolve play one after another.
  Camera: drei `OrbitControls` (drag turns, right drag pans, wheel zooms).
- **Panel** (`ui/BattlePanel.tsx`): round, rounds left this turn, both sides' field and queue
  counts (and nest hp), your units with hp, planned AP, stance buttons, steps (with hit chance)
  and clear; Execute round (disabled with the reason from `battleRoundError` /
  `battleOrdersError`), Auto-resolve, Clear orders, Replay round, Retreat, Map; "Battle over"
  with the result once it ends.
- **Map:** a red ring with crossed bars and a strength label over every battle's defended tile
  (click opens the battle), a red ring under engaged units, a "Battles" list in the HUD, and the
  first End turn click lists the battles that will be auto-played ("End turn anyway" confirms).
  A map attack opens the new battle's view at once.

**Known gaps:** no camera fly-in / cross-fade from the globe, no terrain photo textures or
district models on the field, no threat ranges or overwatch cones, no damage preview (only hit
chance), no fog of war display, the end-turn warning doesn't flag losing battles or threatened
cities, no after-turn battle report, the "nearby armies" panel is missing, and orders drafted
for a unit are not re-validated when the battle changes under them (a stale plan just shows the
validation error until cleared).

### As built (slice 3, partial)

Districts, the turret trait and the nest brood are done in the sim (`SIM_VERSION` 13); the
battle view draws them with simple primitives.

- **Districts on the field** (`addDistrict` in `battle/field.ts`, data in `PATCH_RULES.district`
  / `PATCH_RULES.upgrade`): a district tile's patch (defended tile or neighbor, whichever side
  attacks) gets one `building` obstacle (full cover, blocks sight) per built slot, `buildingRing`
  (2) cells from the center, slot i of n in direction `floor(6i / n)`. `perimeterWall` places
  `wall` obstacles on the ring 3 cells from the center with 3 gates 2 cells wide (river cells
  stay open). Structures are placed before the terrain and feature scatter, so scatter avoids
  them.
- **Turret trait:** `defenseTurret` adds a `BattleTrait { id: 'turret-<mapCell>-<slot>', kind:
'turret', owner: 'player', patch, cell, attack }` to `BattleField.traits` (cities belong to the
  player). In `resolveRound`, an enemy entering a cell of that patch takes one automatic shot
  (always hits, `rollDamage(turretAttack, defense)` with the battle RNG), at most once per round
  per turret, before overwatch reactions. It shows up as a `hit` event with `mode: 'turret'` and
  `unitId` = the trait id. `runTurrets` skips every district whose map cell is a patch of an
  ongoing battle (no double counting).
- **Nest brood** (`brood` in `battle/engage.ts`, `NEST_LEVELS.broodEvery` / `broodCount`): after
  every round with no result while the nest structure stands, if `round % broodEvery === 0`, the
  battle RNG rolls the count and each unit's type (tiers of the nest's level). Each is created at
  once as a map unit on the nest tile (`homeNest` = the nest, full hp) and pushed onto the fauna
  queue at patch 0, then `enterReinforcements` lets it enter next to the nest while the side has
  room (else it waits in the queue). `stepBattle` (resolve, write back, brood) is shared by
  `playRound` and the client's round preview, so playback matches.
- **Burrow back:** when a battle at a nest ends (`finishBattle`) and the nest still stands, its
  living fauna above `NEST_LEVELS.capacity` are removed (keep highest tier, then most hp, then
  lowest id).
- **View:** buildings are octagonal blocks with a glowing band, walls are low hex blocks, cells of
  a turret-covered patch are tinted orange; turret shots draw tracers from the patch center.
- Tests: `battle/structures.test.ts`.

**Left:** see "As built (slice 3, rest)" below.

### As built (slice 3, rest)

Side abilities, the battle roles of boost upgrades and the swarm brood are done
(`SIM_VERSION` 14).

- **Traits** (`BattleTrait`, `addDistrict` in `battle/field.ts`): every district upgrade with a
  battle role adds one trait to its patch, owned by the player: `turret-<mapCell>-<slot>`
  (`attack`), `wall-<mapCell>-<slot>` (the ring's `gates`, open cells only) and
  `support-<mapCell>-<slot>` for boost upgrades. `PATCH_RULES.upgrade[id].ability` names the
  side ability the trait gives; `BATTLE_ABILITIES` (`data/battlefield.ts`) holds each
  ability's cooldown, target kind, radius, range, sight rule and effect numbers.
- **Abilities** (all act at tick 0 of the round they are ordered for, on the units standing in
  their cells then; the effect follows the unit, not the cell):

  | Upgrade                    | Ability                           | Target                                                                                                               | Effect                                                                                         | Cooldown |
  | -------------------------- | --------------------------------- | -------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------- | -------- |
  | defense turret             | suppressing fire                  | area r 1, within 9 of the patch center and in its line of sight (the district's own walls and buildings don't block) | enemies: −25 aim this round (a suppressed melee strike rolls, 75%), −1 AP next round           | 2        |
  | perimeter wall             | seal gates                        | the wall's gates                                                                                                     | gate cells stop every mover for the round (like a structure; a unit standing in one may leave) | 3        |
  | crop drones                | spotting                          | area r 2, within 12, no sight needed                                                                                 | this side's shots at enemies there +15 aim this round                                          | 2        |
  | auto haulers               | supply drop                       | area r 1, within 12                                                                                                  | own units there +1 AP next round                                                               | 3        |
  | fusion cell, holo training | none (no battle role, props only) |                                                                                                                      |                                                                                                |          |

  "Next round" AP changes are applied at the AP refill at the end of the round (`ap` stays plain
  battle state); cooldowns are `BattleState.cooldowns` (trait id → first round it is ready).
  Aim changes are clamped like any hit chance; spotting never lowers a melee strike below 100.

- **Orders:** `battleOrders { battleId, orders, abilities? }` with `AbilityUse { ability, source,
target? }` (`AbilityUseSchema`, Exact check). `battleAbilitiesError` validates (own trait
  giving that ability, once each, ready, target in reach); read-only helpers for the view:
  `battleAbilities`, `battleTrait`, `abilityReadyIn`, `abilityReach`, `abilityCells`,
  `abilityTargetError`, `cellsInRadius`. The resolver takes both sides' uses
  (`resolveRound(battle, playerOrders, aiOrders, abilities)`) and emits `ability { owner,
ability, source, target?, cells, units }` events.
- **AI** (`aiAbilities`): the player's auto AI uses every ready ability: area abilities on the
  reachable cell covering the most visible enemy units (supply drop: own units), seal gates
  while a visible enemy unit is within 3 cells of a gate. The fauna has no traits, so no
  abilities.
- **Swarm brood** (`brood` / `swarmRejoin` in `battle/engage.ts`): a battle against a fauna army
  on a tile without a nest stores `BattleState.swarm { at, nest?, pool, spawned }`: the
  swarm's map tile (the attackers' tile when the fauna attacks, the defended tile when it
  defends), its home nest (`homeNest` of its lowest-id unit) and a pool of its starting unit
  count. It broods like a nest, at the home nest's current level (level 1 when it has none
  left), capped by the pool. Brood units are map units on the swarm's tile, so they burrow in
  at the free cell nearest that patch's center (not at the literal field edge). After the
  battle, surviving brood units join the army on the swarm's tile while it has fewer than 6
  (highest tier, then most hp, then id first; none if the tile was lost); the overflow moves to
  the home nest while the nest's fauna stay within its capacity (and the nest tile within 6),
  the rest is removed. During the battle the swarm's tile may hold more than 6 fauna.
- **View:** ability buttons in the battle panel (cooldown shown as "ready in n"); an area
  ability first waits for a target click (its reach is tinted orange); planned and played
  abilities show as colored cell marks (suppression red, spotting green, supply yellow), sealed
  gates as cyan shield cylinders. A hovering turret model over the turret's patch center fires
  orange tracers; brood and reinforcements rise out of the ground as they enter. The battle
  marker on the globe got a larger invisible hit target (clicks through its ring used to select
  the army underneath).
- Tests: `battle/abilities.test.ts`, swarm tests in `battle/structures.test.ts`.

**Left:** turret shots that can miss; ability hit-chance previews in the planning view (the
shown hit chance ignores planned spotting); fog of war (spotting only gives aim for now);
a brood entry at the true field edge.

## Open questions

- **Rounds per map turn** (start: 3), **round length** (start: 5 s, 50 ticks) and **AP**
  (start: 2): tuning knobs in `BALANCE`, settled by playtesting the MVP (slice 2). Goal: small
  fights end in one map turn, big ones take 2–5.

Decided: armies of up to 6 units per tile (section 0); battles last over map turns, auto or
tactical, and only `endTurn` advances time (section 1b); nest levels are rolled at map
generation (80/15/5) and grow with age, never reset by damage; each level has a map fauna
capacity and a respawn timer that runs only while below capacity; after a battle brood units stay up to the
nest's capacity and the rest burrow back (section 3); the battle is a separate instance built
from the surrounding hexes and their bonuses, shown in its own scene (sections 3 and 7); units
die for good; each side has at most 12 units on the field and joining armies wait in a
reinforcement queue, one entering per death; leaving and re-entering a battle is a free view
change, so reinforcements can be redirected mid-turn (section 1b).
