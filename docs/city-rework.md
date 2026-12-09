# City and district rework (plan)

Goal: a city is a 7-hex settlement that grows with its population and builds through a
Civ-like production queue; every district is a smaller version of the same idea with its own
queue. Building slots and upgrade slots disappear: districts and cities grow organically with
their level and with what was built there, and almost everything built is visible on the model.
Everything looks far-future sci-fi, the first level included.

## What changes (summary)

| Now                                                       | After                                                                    |
| --------------------------------------------------------- | ------------------------------------------------------------------------ |
| City = 1 tile with a placeholder hex prism                | City = 7 hexes (center + neighbors), dense procedural city model         |
| Territory = owned tiles + neighbors, grows with districts | Territory = city border: 1 ring at start, a few cells claimed per level  |
| District anywhere next to territory                       | District only inside the city's border                                   |
| District stands on a round plate                          | No plates: buildings sit on the terrain, ground blends into the planet   |
| No population                                             | `City.pop`, grows from food surplus; city level from pop                 |
| Build / train / upgrade = instant command, paid at once   | Every site (city, district) has a queue; items take work over turns      |
| District: 3 building slots + 1 upgrade slot per level     | District: a set of built buildings, no slots; level gates what can stand |
| `upgradeDistrict` instant                                 | Level-up is a queue item of the district                                 |
| Buildings and upgrades are separate things                | One `BuildingDef` with optional effects (output, defense, turret, boost) |
| Models: plate + 3 pads, level 1 is a scrapyard            | Lot-based generator: density grows by level, every building on a lot     |

## 1. Sim: cities

- **Footprint.** A city as an entity covers 7 hexes: its center and all its neighbors
  (`cityCells(map, city)`, 6 on a hexagon, 5 on a pentagon). Every footprint cell has
  `Tile.ownerCityId` and `Tile.cityPart: true`; it can't hold a district, own units can stand
  and pass there, and the whole footprint belongs to the city in rules (raids hit the city when
  fauna enters any footprint cell, a battle on any footprint cell is a battle for the city).
  Start placement (`mapgen.ts`) requires every neighbor of the start to be buildable land
  (plains/forest/sand/hills), so the first city always has 7 full hexes.
- **Border.** A new city's border is one ring around the footprint (every cell within distance
  2 of the center). After that it does not grow by whole rings: each time the city reaches a
  new level it claims a few more cells (`BALANCE.borderClaimsByLevel`, e.g. 4-6 per level).
  The claimed cells are stored, `City.border: CellId[]` (it depends on history, e.g. a cell
  another city took first, so it can't be derived). Which cells: candidates are the cells next
  to the current territory that no other city owns; they are scored deterministically (no RNG)
  by distance to the center (closer first, so the shape stays compact), plus a bonus for land,
  a feature or a good stat yield for some district, minus impassable cells; ties by cell id.
  Later the player may pick or buy cells (like Civ), but not in this rework.
  Territory (`getTerritory`) = every city's footprint + its border cells. Districts no longer
  extend it.
- **Districts only inside the border** (`buildDistrictError`: inside the city's border, not on
  a footprint cell, allowed terrain, free cell). Buildings and districts that already stand
  outside after a change keep working.
- The globe draws the border as today's territory outline, so it visibly grows on a level-up.
- **Population.** `City.pop` (integer, starts at 1) and `City.growth` (food stored toward the
  next pop). Each turn the city's pop eats `BALANCE.popFood` food per pop from the network;
  the food surplus of the city's own production goes into `growth`; at
  `growthThreshold(pop)` (rising) pop +1. Pop is capped by `housing` (from the city level base
  plus housing buildings). An empty food stock shrinks `growth`, then pop by 1. Each pop adds
  work points to the city queue (see 3) and a small base income (tunable, may be 0 at first).
- **City level** is derived from pop, never stored: `cityLevel(city)` via
  `BALANCE.cityLevelPop = [1, 4, 8, 13, 20]` (5 levels). The level gates city buildings
  (`minLevel`) and is the model tier.
- `cityCenterIncome` stays (the center keeps producing a little so a fresh colony works).

## 2. Sim: districts

- No slots. `Tile.buildings: BuildingId[]` is the set of built buildings (each at most once per
  district), order = build order (the model uses it to fill lots).
- `Tile.level` stays (1..3). A building has `minLevel`; there is no count cap, the level and
  the building list are what grows the district.
- Districts still produce their base income and tile stat bonus; buildings add to it.
- A new district itself is built from the **city queue** (an item that targets a cell; the cell
  shows a construction site while it is in progress and is reserved for it). Rules for where
  stay as today (`buildDistrictError`), minus the city footprint.

## 3. Sim: production queues

- One shared shape for every site:

  ```ts
  type QueueItem =
    | { kind: 'building'; building: BuildingId; progress: number }
    | { kind: 'unit'; unit: UnitTypeId; progress: number }
    | { kind: 'district'; district: DistrictId; at: CellId; progress: number } // city only
    | { kind: 'level'; progress: number }; // district only
  ```

  `City.queue: QueueItem[]`, `Tile.queue?: QueueItem[]` (districts).

- **Cost and work.** Each item has a resource `cost` (as today) and `work` (points). The cost is
  paid from the network when the item is enqueued (simple, no stalled queues), and refunded in
  full when it is cancelled. Every turn the site adds its `workRate` to the first item; when
  `progress >= work` the item completes (building added, unit spawned on the city center or the
  district, district created, level raised), the overflow carries to the next item.
- **Work rate.** City: `BALANCE.cityBaseWork + pop * BALANCE.workPerPop` plus building bonuses.
  District: `BALANCE.districtWork[level - 1]` plus building bonuses. Derived, never stored
  (`siteWorkRate`), shown in the UI as "N turns".
- **Units** are trained through the queue (city queue, or the queue of a district that enables
  them, e.g. barracks). `trainUnit` goes away. Unit cap is checked at enqueue and at completion
  (a full army stays queued at 100% until there is room).
- **Commands** (replacing `buildDistrict`, `buildBuilding`, `upgradeDistrict`, `buildUpgrade`,
  `trainUnit`):
  - `enqueue { site, item }`, `site = { city: cityId } | { planetId, at }`
  - `dequeue { site, index }` (refund)
  - `moveQueueItem { site, from, to }` (reorder; Civ has it, cheap to add)

  Each with a read-only `...Error` query for the UI. Protocol schemas follow.

- `endTurn` gets a step **production queues** right after production (cities by id, districts
  by cell), and **city growth** after it.

## 4. Sim: buildings and upgrades merged

- `UpgradeDef` and `Tile.upgrades` go away; every upgrade becomes a building.
  `BuildingDef` gains: `site: 'city' | DistrictId[]`, `minLevel`, `work`, and optional effects
  already implemented for upgrades: `defense`, `turretAttack`, `boost`, `unitCap`, plus
  `housing` and `work` bonus for the new city rules. Existing effect code (`tileDefenseBonus`,
  `runTurrets`, `applyBoost`) reads buildings instead of upgrades.
- Battlefield: `PATCH_RULES.upgrade` becomes `PATCH_RULES.building` (wall ring, turret trait,
  abilities keep working). District patches place one `building` block per built building
  (capped); city footprint cells get an urban patch rule (dense blocks, streets as lanes).
- **Content (to confirm, placeholders, numbers tuned later):**
  - City buildings: Hab Stack (+housing), Fabricator (materials), Power Core (energy),
    Med Bay (+growth), Training Hall (enables marines in the city queue), Shield Pylon
    (defense of city cells). Wall and turret available in the city too.
  - Districts keep their current buildings (housing block, solar array, irrigation,
    hydroponics, ore extractor, smelter, drill yard) and the six current upgrades as buildings.

## 5. Save and versions

- State shape changes: `CURRENT_SAVE_VERSION` 5. Proposal: **no migration** of old local saves
  (they are dev games); `migrateSave` rejects versions < 5 with a clear message. Server games
  already stop on `SIM_VERSION` mismatch (bump to 16).

## 6. Web: UI

- Clicking any city cell selects the city (with units on it, the units first, as today). **City view** (like the district view now): the
  camera flies over the city, a panel shows pop / growth bar / level and the next level's pop,
  the queue (items with progress and turns left, cancel, reorder) and the build list grouped
  as Buildings / Units / Districts (district items then ask for a target cell on the map).
- **District view** loses the slot map: it shows level, built buildings (with what they make),
  the queue and the build list (buildings whose `minLevel` is met, greyed ones with the level
  they need, and "Raise to level N").
- Turn summary: a toast when a queue item completes or a city grows a level.
- The build dock (district picker) becomes the "District" tab of the city view.

## 7. Web: models (the big part)

All existing district plates, building and upgrade models are rewritten. Kit, layers, palette,
animation rules from CLAUDE.md "Models" stay.

- **Lot layout instead of slots.** A site is laid out once, seeded by its cell: a set of lots
  (position, footprint radius, height budget, ring index) packed from the center outward. A city
  gets ~60-90 lots over its 7 hexes, with avenues between hexes kept open (radial boulevards and
  a ring road); a district ~12-20 lots on its hex. The center lot of every hex stays clear for
  units.
- **Landmarks and filler.** Every built building takes the next free lot from its preferred ring
  (big ones inner, production at the edge), in build order, so building something always shows
  up in the same place. All other lots are **filler** whose archetype set depends on the
  level: each level has its own models, not the same ones scaled.
  - City lvl 1 Landfall: landing module, pressurized hab pods, inflatable domes, deployable
    solar sails, comm mast. Clean prefab sci-fi, not a scrapyard.
  - Lvl 2 Colony: modular stacks, glass-roofed walkways, small domes, landing pad.
  - Lvl 3 Town: mid-rise faceted blocks, skybridges, hover traffic.
  - Lvl 4 City: towers, arcology terraces, light rings, drones.
  - Lvl 5 Metropolis: megatowers and a central spire, so dense the lots merge into one mass,
    holograms, air traffic lanes.
    The fill share rises with level (lvl 1 ~25% of lots, lvl 5 100% plus stacked tiers), so the
    city visibly densifies every level.
- **Districts** use the same generator at a smaller scale: level 1 = an outpost core
  (prefab module + landing pad + the district's first machine), level 2/3 add filler of the
  district's own style (farm: greenhouse domes, crop fields with drones; mine: rigs, conveyors,
  ore silos; habitat: hab stacks; barracks: drill yard, hangars), and every building stands on
  its own lot.
- **No plates, seamless with the terrain** (cities and districts alike). The round district
  plates go away for good. Nothing sits on a disc:
  - every lot is placed in the site's tangent frame at the ground height sampled from the
    surface (height lookup), aligned to the local ground normal for small things and upright for
    tall ones, on a low foundation that sinks below the ground, so slopes never show a gap;
  - roads, paths, pads and worked ground (fields, quarry floors, paved yards) are **draped
    overlays** that follow the relief like the grid lines and territory, with soft, noisy edges
    that fade into the planet's ground textures instead of a hard rim; their look comes from the
    same terrain shader / texture sets (a "built ground" set: paving, packed regolith, field
    rows), so they share lighting and scale with the planet;
  - the layout follows the terrain: lots avoid the steepest spots, a mine hugs the slope, a farm
    spreads its fields over the flat part, rivers and coast cut the lot set (no lot in water),
    and the lot set spills a little over the hex edge so districts don't read as hexagons.
    The globe mesh is not flattened or rebuilt when a site grows; overlays and lots are rebuilt
    only when the site's level or building list changes.
- **Cost.** One merged `ModelSpec` per site, cached by (site kind, level, building list, seed,
  palette): a handful of draw calls per city however dense. Filler archetypes are built once per
  level and merged per site. Rebuild only when the level or the building list changes. Lights
  and particles as today; the city adds instanced air traffic (visual only).
- CLAUDE.md "Models" is rewritten for this: tiers by level, lot layout, landmark/filler, level 1
  = early colony prefab.

## Slices

1. **Sim core:** 7-hex city footprint, border by level, districts only inside it, pop / growth / city level, queues with `enqueue` / `dequeue` /
   `moveQueueItem`, units and districts via the queue, buildings without slots, upgrades merged
   into buildings, district levels as queue items, battle patch rules updated. Protocol, tests,
   `SIM_VERSION` 16, save version 5. The web compiles with simple placeholder UI.
2. **UI:** city view and district view with queues, build lists, growth, toasts.
3. **City models:** lot layout, relief placement, 5 levels of filler, city building landmarks,
   roads, traffic.
4. **District models:** the same generator for the four districts, all district buildings
   (including former upgrades) rewritten, 3 tiers each.
5. **Polish:** balance pass, battle patches of city cells, CLAUDE.md update.

## Open questions

1. Population: should pop also need jobs / produce resources directly (worked tiles like Civ),
   or only add work points and housing pressure? Plan: only work points + small base income.
2. Do districts eat population (a district needs N pop of its city to work)? Plan: not now.
3. Starting a game with pop 1 and an empty queue, or with a pre-built landing module? Plan:
   pop 1, center income as now, first item suggested in the UI.
4. Old local saves: drop (plan) or migrate.

## As built (slice 1: sim core)

Done on branch `feature/city-rework`, `SIM_VERSION` 16, save version 5 (older local saves are
rejected, no migration):

- `sim/city.ts` (founding, `growCities`, `borderCandidates` / `claimBorder`), `sim/queue.ts`
  (queues, validation, `runQueues`), buildings merged with upgrades in `data/buildings.ts`,
  `PATCH_RULES.building`, commands `enqueue` / `dequeue` / `moveQueueItem` (`buildDistrict`,
  `buildBuilding`, `upgradeDistrict`, `buildUpgrade`, `trainUnit` are gone).
- Numbers (to tune): start pop 1, base housing 4, growth 6 + 3 * pop, levels at 1/4/8/13/20 pop,
  claims 5/5/6/6, city work 3 + pop, district work 3/4/5, queue max 8.
- City buildings: Hab Stack, Fabricator, Training Hall (level 1), Power Core, Med Bay (level 2),
  Shield Pylon (level 3). Walls and turrets are district-only for now.
- Simplifications: raids still target the city center only; a city's battlefield patches have no
  urban rule yet; one queue order completes its work per turn step, a blocked one holds the queue.
- Web (interim): `ui/SiteView.tsx` replaces the slot view; the build dock queues districts in the
  city; districts still use the old round plates with up to 3 production buildings on the spots
  and the former upgrades around the rim; city buildings stand as stand-in modules on the 6
  outer city cells. Slices 3 and 4 replace all of it.

## As built (slice 3: city models)

- `apps/web/src/render/city/`: `layout.ts`, `filler.ts`, `landmarks.ts`, `cityModel.ts`; the
  city center prism and the stand-in modules on the outer cells are gone from `Structures.tsx`.
- Lots: a jittered lattice (spacing 0.26 model units, about 140 lots on a flat start) inside the
  city's 7 cells, minus the plazas (0.4 at the center, 0.3 at the neighbors), the 6 spokes and
  the 6 outer streets, and steep spots. Ranked by distance from the center with noise.
- Level: the built share of the lots is 28 / 50 / 70 / 88 / 100 %; a lot's class is the city
  level in the core, falling by up to 2 towards the edge (some lots one lower at random), and
  its height grows towards the core. Streets reach as far as the built area; squares appear at
  level 2 (center) and 3 (the others), lit street dashes from 2, lamp posts from 3, air traffic
  rings from 3 (one more per level), drones from 4, a holo emblem over the center from 3.
- Landmarks: the colony lander always stands on the lot nearest the center; city buildings
  follow in build order, each on the free lot closest to its preferred ring (`LANDMARK_RING`),
  clearing the lots around it. Tiers: 1 at level 1, 2 at levels 2-3, 3 at levels 4-5. A shield
  pylon also draws a faint lattice dome over the whole city.
- Every building is upright along the planet's radius at its lot, on a foundation sunk into the
  ground from the lowest to the highest point under it; streets are draped ribbons with skirts.
  Units on city cells stand on the plaza height (`CITY_PLAZA_HEIGHT`). Trees and other decor
  stay off all 7 city cells.

## As built (slice 2 rest and slice 4: district models)

- `ui/TurnReport.tsx`: after a turn, a short list under the top bar of what completed or grew
  (buildings, districts, district levels, trained units, city pop and level, starvation), a
  read-only diff of the two states.
- `apps/web/src/render/district/`: districts use the city's lot generator on their hex
  (`districtLayout`): lots spill a little into free neighbor cells, one access street leads
  towards the city, the middle stays clear for units (no plate, units stand on the ground). The
  district's core takes the lot nearest the middle, buildings follow in build order on their
  preferred ring (one lot each, drawn at 0.85 scale so filler packs in around them), filler of
  the district's style fills 60 / 85 / 100 % of the lots by level, every structure on a sunk
  foundation, no ground discs. Farm, mine and barracks filler and buildings are solid volumes in
  the habitat style (grow halls, vertical farms, processing blocks, silos, conveyor galleries,
  drill towers, barracks blocks, hangars, sentry towers; the auto haulers are a depot with
  hover haulers and a gantry crane).
- Perimeter walls (`render/walls.ts`): a city can build one too (sim, `SIM_VERSION` 17; it
  guards all 7 city cells). Every walled cell joins its walled neighbors: one wall runs along
  the outline of each group, inset a little, with corner towers and gates where a street
  leaves. A walled district keeps its lots inside the wall.
- All 13 district buildings have new models with 3 tiers; `models/districts.ts` and
  `models/upgrades.ts` are gone, `models/buildings.ts` only collects every building's model
  (`BUILDING_MODELS: Record<BuildingId, Landmark>`) for the battle view.
