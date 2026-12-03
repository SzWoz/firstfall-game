import { BUILDINGS, buildingsFor } from '@firstfall/sim/data/buildings';
import { DISTRICTS, maxDistrictLevel } from '@firstfall/sim/data/districts';
import { UPGRADES, upgradesFor } from '@firstfall/sim/data/upgrades';
import {
  buildBuildingError,
  buildUpgradeError,
  upgradeDistrictError,
} from '@firstfall/sim/commands';
import { networkForecast } from '@firstfall/sim/economy';
import { districtLevel, districtSlots, districtUpgrades, getMap } from '@firstfall/sim/queries';
import { districtYield } from '@firstfall/sim/tileStats';
import type { BuildingId, UpgradeId } from '@firstfall/sim/types';
import { useState } from 'react';
import { useGameStore } from '../store/gameStore';
import { slotOffset } from '../render/planet/placement';
import { Icon } from './icons';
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

/** "+25% food", "+2 defense", "turret (attack 6)", "+1 unit cap". */
function upgradeInfo(id: UpgradeId): string {
  const u = UPGRADES[id];
  const parts = Object.entries(u.boost)
    .filter(([, v]) => v)
    .map(([k, v]) => `+${v}% ${k}`);
  if (u.defense) parts.push(`+${u.defense} defense for units here`);
  if (u.turretAttack) parts.push(`shoots nearby fauna (attack ${u.turretAttack})`);
  if (u.unitCap) parts.push(`+${u.unitCap} unit cap`);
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
  const [upSlot, setUpSlot] = useState<number | null>(null);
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
  const level = districtLevel(tile);
  const maxLevel = maxDistrictLevel(district);
  const levelCost = district.levelCosts[level - 1];
  const levelError = upgradeDistrictError(game, { planetId, at: tile.cell });
  const upgrades = districtUpgrades(tile);
  const pickedUp = upSlot !== null && upSlot < upgrades.length ? upSlot : null;
  const inUpSlot = pickedUp !== null ? upgrades[pickedUp] : undefined;

  return (
    <div className="panel side-panel district-view">
      <div className="panel-header">
        <span className="swatch" style={{ background: district.color, color: district.color }} />
        {district.name}
        <span className="spacer" />
        <button className="ghost" onClick={closeDistrict} title="Back to the planet (Esc)">
          <Icon id="back" size={15} /> Back
        </button>
      </div>
      <div className="panel-sub district-summary">
        <span className="chip">
          Slots <b>{slots.filter(Boolean).length}</b>/{slots.length}
        </span>
        <span className="chip">{resourcesText(districtYield(map, tile.cell, tile.district))}</span>
        {idle.length > 0 && <span className="chip idle-text">{idle.length} idle</span>}
      </div>
      <div className="panel-body">
        <SlotMap
          slots={slots}
          idle={idleSlots}
          selected={slot}
          onSelect={(i) => {
            setUpSlot(null);
            selectSlot(slot === i ? null : i);
          }}
        />
        <div className="section-label">
          Level {level}/{maxLevel}
        </div>
        <div className="level-pips" style={{ marginLeft: 0 }}>
          {Array.from({ length: maxLevel }, (_, i) => (
            <span key={i} className={i < level ? 'on' : ''} />
          ))}
        </div>
        {levelCost && (
          <button
            className="building-card"
            disabled={Boolean(levelError)}
            title={levelError ?? 'Adds an upgrade slot.'}
            onClick={() => dispatch({ type: 'upgradeDistrict', planetId, at: tile.cell })}
          >
            <span className="building-card-head">
              <b>Raise to level {level + 1}</b>
              <span className="district-cost">{costText(levelCost)}</span>
            </span>
            <span className="hint">Adds an upgrade slot.</span>
          </button>
        )}
        {upgrades.length > 0 && (
          <div className="upgrade-slots">
            {upgrades.map((u, i) => (
              <button
                key={i}
                className={`upgrade-slot ${u ? 'built' : 'empty'} ${pickedUp === i ? 'selected' : ''}`}
                style={u ? { borderColor: UPGRADES[u].color } : undefined}
                onClick={() => {
                  selectSlot(null);
                  setUpSlot(pickedUp === i ? null : i);
                }}
              >
                {u ? UPGRADES[u].name : `+ Upgrade ${i + 1}`}
              </button>
            ))}
          </div>
        )}
        {pickedUp !== null && inUpSlot && (
          <div className="building-card built">
            <b>{UPGRADES[inUpSlot].name}</b>
            <div className="hint">{UPGRADES[inUpSlot].description}</div>
            <div>{upgradeInfo(inUpSlot)}</div>
          </div>
        )}
        {pickedUp !== null && !inUpSlot && (
          <>
            <div className="section-label">Upgrade slot {pickedUp + 1}</div>
            {upgradesFor(tile.district).map((u) => {
              const error = buildUpgradeError(game, {
                planetId,
                at: tile.cell,
                slot: pickedUp,
                upgrade: u.id,
              });
              return (
                <button
                  key={u.id}
                  className="building-card"
                  disabled={Boolean(error)}
                  title={error ?? u.description}
                  onClick={() =>
                    dispatch({
                      type: 'buildUpgrade',
                      planetId,
                      at: tile.cell,
                      slot: pickedUp,
                      upgrade: u.id,
                    }) && setUpSlot(null)
                  }
                >
                  <span className="building-card-head">
                    <span className="swatch" style={{ background: u.color }} />
                    <b>{u.name}</b>
                    <span className="district-cost">{costText(u.cost)}</span>
                  </span>
                  <span className="hint">{u.description}</span>
                  <span>{upgradeInfo(u.id)}</span>
                </button>
              );
            })}
          </>
        )}
        {slot === null && pickedUp === null && (
          <div className="hint">Pick a slot to build in it.</div>
        )}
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
    </div>
  );
}
