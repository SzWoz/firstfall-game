import { BUILDINGS, buildingsFor } from '@firstfall/sim/data/buildings';
import { DISTRICTS } from '@firstfall/sim/data/districts';
import { buildBuildingError } from '@firstfall/sim/commands';
import { networkForecast } from '@firstfall/sim/economy';
import { districtSlots, getMap } from '@firstfall/sim/queries';
import { districtYield } from '@firstfall/sim/tileStats';
import type { BuildingId } from '@firstfall/sim/types';
import { useGameStore } from '../store/gameStore';
import { slotOffset } from '../render/planet/placement';
import { costText, recipeText, resourcesText } from './yieldText';

/** Flat-top hexagon of radius r around (cx, cy), as an SVG points list. */
function hexPoints(cx: number, cy: number, r: number): string {
  const pts: string[] = [];
  for (let k = 0; k < 6; k++) {
    const a = (Math.PI / 3) * k;
    pts.push(`${(cx + r * Math.cos(a)).toFixed(1)},${(cy + r * Math.sin(a)).toFixed(1)}`);
  }
  return pts.join(' ');
}

function buildingInfo(id: BuildingId): string {
  const b = BUILDINGS[id];
  const parts = [recipeText(b)];
  if (b.unitCap) parts.push(`+${b.unitCap} unit cap`);
  return parts.join(' · ');
}

/** The slot map: mini hexes laid out like the slots on the district plate (north up). */
function SlotMap({
  slots,
  idle,
  selected,
  onSelect,
}: {
  slots: (BuildingId | null)[];
  idle: ReadonlySet<number>;
  selected: number | null;
  onSelect: (i: number) => void;
}) {
  const size = 200;
  const c = size / 2;
  const scale = 120; // model units -> px (slot ring radius 0.4 -> 48 px)
  const r = 34;
  return (
    <svg className="slot-map" viewBox={`0 0 ${size} ${size}`} width={size} height={size}>
      <polygon points={hexPoints(c, c, 96)} className="slot-map-outline" />
      {slots.map((b, i) => {
        const [x, , z] = slotOffset(i, slots.length);
        const cx = c + x * scale;
        const cy = c + z * scale;
        const def = b ? BUILDINGS[b] : undefined;
        return (
          <g key={i} className="slot" onClick={() => onSelect(i)}>
            <polygon
              points={hexPoints(cx, cy, r)}
              className={`slot-hex ${def ? 'built' : 'empty'} ${idle.has(i) ? 'idle' : ''} ${selected === i ? 'selected' : ''}`}
              style={def ? { fill: def.color } : undefined}
            />
            <text x={cx} y={cy} className={`slot-label ${def ? 'built' : ''}`}>
              {def ? (def.name.length > 10 ? `${def.name.slice(0, 9)}.` : def.name) : '+'}
            </text>
          </g>
        );
      })}
    </svg>
  );
}

/** Zoomed-in district: its building slots and what can be built in them. */
export function DistrictView() {
  const game = useGameStore((s) => s.game);
  const planetId = useGameStore((s) => s.activePlanetId);
  const view = useGameStore((s) => s.districtView);
  const selectSlot = useGameStore((s) => s.selectSlot);
  const closeDistrict = useGameStore((s) => s.closeDistrict);
  const dispatch = useGameStore((s) => s.dispatch);
  if (!game || !planetId || !view) return null;
  const map = getMap(game, planetId);
  const tile = map?.tiles[view.at];
  if (!map || !tile?.district) return null;
  const district = DISTRICTS[tile.district];
  const slots = districtSlots(tile);
  const slot = view.slot;
  const inSlot = slot !== null ? slots[slot] : undefined;
  const idle = tile.ownerCityId
    ? networkForecast(game, tile.ownerCityId).idle.filter((b) => b.cell === tile.cell)
    : [];
  const idleSlots = new Set(idle.map((b) => b.slot));
  const idleIn = slot !== null ? idle.find((b) => b.slot === slot) : undefined;

  return (
    <div className="district-view">
      <div className="panel-title district-view-title">
        <span>
          <span className="swatch" style={{ background: district.color }} /> {district.name}{' '}
          district
        </span>
        <button onClick={closeDistrict} title="Back to the planet (Esc)">
          Back
        </button>
      </div>
      <div className="hint">
        {slots.filter(Boolean).length}/{slots.length} slots built · district{' '}
        {resourcesText(districtYield(map, tile.cell, tile.district))}
        {idle.length > 0 && <span className="idle-text"> · {idle.length} idle</span>}
      </div>
      <SlotMap
        slots={slots}
        idle={idleSlots}
        selected={slot}
        onSelect={(i) => selectSlot(slot === i ? null : i)}
      />
      {slot === null && <div className="hint">Pick a slot to build in it.</div>}
      {slot !== null && inSlot && (
        <div className="building-card built">
          <b>{BUILDINGS[inSlot].name}</b>
          <div className="hint">{BUILDINGS[inSlot].description}</div>
          <div>{buildingInfo(inSlot)}</div>
          {idleIn ? (
            <div className="idle-text">Idle: the network lacks {costText(idleIn.missing)}.</div>
          ) : (
            <div className="working-text">Working</div>
          )}
        </div>
      )}
      {slot !== null && !inSlot && (
        <>
          <div className="section-label">Build in slot {slot + 1}</div>
          {buildingsFor(tile.district).map((b) => {
            const error = buildBuildingError(game, {
              planetId,
              at: tile.cell,
              slot,
              building: b.id,
            });
            return (
              <button
                key={b.id}
                className="building-card"
                disabled={Boolean(error)}
                title={error ?? b.description}
                onClick={() =>
                  dispatch({
                    type: 'buildBuilding',
                    planetId,
                    at: tile.cell,
                    slot,
                    building: b.id,
                  }) && selectSlot(null)
                }
              >
                <span className="building-card-head">
                  <span className="swatch" style={{ background: b.color }} />
                  <b>{b.name}</b>
                  <span className="district-cost">{costText(b.cost)}</span>
                </span>
                <span className="hint">{b.description}</span>
                <span>{buildingInfo(b.id)}</span>
              </button>
            );
          })}
        </>
      )}
    </div>
  );
}
