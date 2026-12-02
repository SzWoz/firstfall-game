# District buildings (plan)

Goal: a district on the planet map is only a frame. The player opens it ("Build" in the selection
panel), the camera zooms into the hex and the district shows its building slots (3 mini hexes).
Each slot holds one building (e.g. a mining district: an ore extractor and a smelter). This makes
a single city denser and gives room for several bases per planet, later linked by roads and trade.

## Slice 1 (this change)

Sim (`packages/sim`):

- `BuildingId` and `Tile.buildings?: (BuildingId | null)[]`, one entry per slot. Missing means
  "all slots empty" (old saves keep working). `DistrictDef.slots` (3 for every district now).
- `data/buildings.ts`: `BuildingDef { id, name, district, cost, income, unitCap, color,
description }`. A building belongs to exactly one district type.
- Command `buildBuilding { planetId, at, slot, building }` + read-only `buildBuildingError`.
  Rules: the tile must be one of your districts, the building must belong to that district type,
  the slot must exist and be empty, and you must afford the cost.
- `computeIncome` and `playerUnitCap` add building income / unit cap. A district keeps its own base
  income and tile stat bonus for now (the "frame" still works, so the economy doesn't collapse).
- Placeholder content, 2 buildings per production district, 1 for barracks (to be tuned).
- `SIM_VERSION` bump.

Protocol: `buildBuilding` in `GameActionSchema` (building ids from `BUILDING_IDS`).

Web:

- Store: `districtView: CellId | null`, `openDistrict(at)`, `closeDistrict()` (Esc, view change).
- Selection panel: "Build" button on your district tiles.
- `ui/DistrictView.tsx`: replaces the selection panel and district picker while open; 3 mini hexes,
  click a slot to see the buildings for this district with cost / income, build.
- Camera: `GlobeCameraController.flyTo(direction, distance)`; zooms into the district and back.
- 3D: a district renders as a base plate with its buildings standing on the 3 slot positions
  inside the hex; empty slots show as faint pads while the district view is open.

## Slice 2: city stocks, networks, production chains (done)

- `GameState.resources` is gone; every city has `City.stock` (state version 4, `migrateSave`
  moves an old pool into the first city).
- Logistic networks (`sim/economy.ts`) are derived from links between cities and share stocks.
  No links exist yet, so each city is its own network. Planned links: roads on a planet, then
  spaceports and freight lanes between planets with a per-turn throughput cap (moving surpluses
  between city stocks, a step of its own in `endTurn`).
- New goods: ore (raw) and alloys (refined). Buildings have `input` / `output`: an Ore Extractor
  mines ore, a Smelter turns 2 ore + 1 energy into 1 alloy; Hydroponics and the Drill Yard cost
  alloys. Buildings lacking inputs are idle that turn (shown in the district view).

## Later slices (open questions)

1. **Energy as a flow**, not a stockpile: only the per-turn balance of the network counts.
2. **Does the bare district produce anything?** Option: move base income / stat bonus from the
   district to its buildings (an ore extractor gets the minerals bonus). Today the district keeps
   them.
3. **Slot count.** Fixed 3, or depending on the district / terrain / an upgrade.
4. **Construction time** (a building takes N turns) and demolish / replace.
5. **Multiple cities** per planet (found a new city with a unit), then **roads** and **trade**
   between them.
