import { BALANCE } from '@firstfall/sim/data/balance';
import { DISTRICT_IDS, DISTRICTS } from '@firstfall/sim/data/districts';
import { FEATURES } from '@firstfall/sim/data/features';
import { TERRAIN } from '@firstfall/sim/data/terrain';
import { UNITS } from '@firstfall/sim/data/units';
import { districtSiteError } from '@firstfall/sim/queue';
import {
  cityForBuild,
  cityLevel,
  districtBuildings,
  districtLevel,
  getCity,
  getMap,
  playerUnitCap,
  playerUnitCount,
  nestFauna,
  nestLevel,
  unitsAt,
} from '@firstfall/sim/queries';
import { nestLevelDef } from '@firstfall/sim/data/fauna';
import {
  districtStatBonus,
  districtYield,
  tileStatSources,
  tileStats,
} from '@firstfall/sim/tileStats';
import type { DistrictId, GameState, PlanetMap } from '@firstfall/sim/types';
import type { ReactNode } from 'react';
import { useGameStore } from '../store/gameStore';
import { Icon } from './icons';
import { StatBars, StatSources, YieldText } from './tileInfo';

/** A meter for hp-like values, colored by how full it is. */
export function Meter({
  value,
  max,
  fauna = false,
}: {
  value: number;
  max: number;
  fauna?: boolean;
}) {
  const f = max > 0 ? Math.max(0, Math.min(1, value / max)) : 0;
  const tone = fauna ? 'fauna' : f < 0.35 ? 'low' : f < 0.7 ? 'mid' : '';
  return (
    <div className={`meter ${tone}`}>
      <span style={{ width: `${f * 100}%` }} />
    </div>
  );
}

function SidePanel({
  title,
  icon,
  sub,
  children,
}: {
  title: ReactNode;
  icon: Parameters<typeof Icon>[0]['id'];
  sub?: ReactNode;
  children: ReactNode;
}) {
  return (
    <div className="panel side-panel selection-panel">
      <div className="panel-header">
        <Icon id={icon} />
        {title}
      </div>
      {sub && <div className="panel-sub">{sub}</div>}
      <div className="panel-body">{children}</div>
    </div>
  );
}

function DistrictYieldRow({
  map,
  cell,
  district,
  error,
}: {
  map: PlanetMap;
  cell: number;
  district: DistrictId;
  error?: string;
}) {
  const def = DISTRICTS[district];
  return (
    <li className={error ? 'unavailable' : undefined} title={error ?? `Can be built here`}>
      <span className="swatch" style={{ background: def.color }} />
      <span className="yield-name">{def.name}:</span>{' '}
      <YieldText
        base={def.income}
        bonus={districtStatBonus(map, cell, district)}
        total={districtYield(map, cell, district)}
      />
    </li>
  );
}

/** Feature, stats, stat breakdown and district yield (actual or potential) of a land tile. */
function TileYields({
  game,
  planetId,
  map,
  cell,
}: {
  game: GameState;
  planetId: string;
  map: PlanetMap;
  cell: number;
}) {
  const tile = map.tiles[cell];
  if (!tile) return null;
  const feature = tile.feature ? FEATURES[tile.feature] : undefined;
  const sources = tileStatSources(map, cell);
  const potential =
    !tile.ownerCityId && !tile.district
      ? DISTRICT_IDS.filter((id) => DISTRICTS[id].allowedTerrain.includes(tile.terrain))
      : [];
  return (
    <>
      {feature && (
        <div className="feature-row">
          <span className="swatch" style={{ background: feature.color }} />
          <div>
            <b>{feature.name}</b>
            <div className="hint">{feature.description}</div>
          </div>
        </div>
      )}
      {sources.length > 0 && (
        <>
          <StatBars stats={tileStats(map, cell)} />
          <details className="stat-breakdown">
            <summary>Stat sources</summary>
            <StatSources sources={sources} />
          </details>
        </>
      )}
      {tile.district && (
        <ul className="yield-list">
          <DistrictYieldRow map={map} cell={cell} district={tile.district} />
        </ul>
      )}
      {potential.length > 0 && (
        <>
          <div className="section-label">Potential</div>
          <ul className="yield-list">
            {potential.map((id) => (
              <DistrictYieldRow
                key={id}
                map={map}
                cell={cell}
                district={id}
                error={(() => {
                  const city = cityForBuild(game, planetId);
                  return city ? districtSiteError(game, city, id, cell) : 'No city on this planet.';
                })()}
              />
            ))}
          </ul>
        </>
      )}
    </>
  );
}

export function SelectionPanel() {
  const game = useGameStore((s) => s.game);
  const planetId = useGameStore((s) => s.activePlanetId);
  const selection = useGameStore((s) => s.selection);
  const openSite = useGameStore((s) => s.openSite);
  const toggleArmyUnit = useGameStore((s) => s.toggleArmyUnit);
  if (!game || !planetId || !selection) return null;
  const map = getMap(game, planetId);
  if (!map) return null;

  if (selection.kind === 'army') {
    const army = unitsAt(game, planetId, selection.at);
    const lead = army[0];
    if (!lead) return null;
    const tile = map.tiles[selection.at];
    const own = lead.owner === 'player';
    const picked = new Set(selection.unitIds);
    const terrainDef = tile ? TERRAIN[tile.terrain].defenseBonus : 0;
    return (
      <SidePanel
        key={`army-${selection.at}`}
        title={
          <>
            {own ? 'Your army' : 'Hostile fauna'}
            <span className="spacer" />
            <small>
              {army.length}/{BALANCE.armySize} units
            </small>
          </>
        }
        icon={own ? 'unit' : 'nest'}
        sub={
          tile ? (
            <span className="terrain-line">
              {TERRAIN[tile.terrain].name}
              {terrainDef > 0 && <span className="chip">+{terrainDef} DEF terrain</span>}
            </span>
          ) : undefined
        }
      >
        <div className="army-list">
          {army.map((u) => {
            const def = UNITS[u.type];
            return (
              <button
                key={u.id}
                className={`army-unit ${own ? '' : 'hostile'} ${picked.has(u.id) || !own ? 'selected' : ''}`}
                disabled={!own}
                title={own ? 'Pick which units act; the others stay behind.' : undefined}
                onClick={() => toggleArmyUnit(u.id)}
              >
                <span className="unit-badge">
                  <Icon id={own ? 'unit' : 'nest'} size={16} />
                </span>
                <span className="unit-head">
                  <b>{def.name}</b>
                  <span className="hint">
                    {u.hp}/{def.maxHp} HP
                  </span>
                </span>
                <Meter value={u.hp} max={def.maxHp} fauna={!own} />
                <span className="unit-stats">
                  <span className="chip">
                    ATK <b>{def.attack}</b>
                  </span>
                  <span className="chip">
                    DEF <b>{def.defense}</b>
                  </span>
                  {own && (
                    <span className="chip">
                      MOV <b>{u.movesLeft}</b>/{def.moves}
                    </span>
                  )}
                  {own && u.hasAttacked && <span className="chip">attack used</span>}
                </span>
              </button>
            );
          })}
        </div>
        {own && (
          <div className="hint">
            {picked.size < army.length
              ? `${picked.size} of ${army.length} selected: moving them splits the army. `
              : ''}
            Click a blue tile to move (onto your army to merge), a red tile to attack.
          </div>
        )}
      </SidePanel>
    );
  }

  const tile = map.tiles[selection.at];
  if (!tile) return null;
  const city = tile.ownerCityId ? getCity(game, tile.ownerCityId) : undefined;
  // Any of the city's 7 cells shows the city.
  const isCenter = city && !tile.district;
  return (
    <SidePanel
      key={`tile-${tile.cell}`}
      title={
        isCenter
          ? city.name
          : tile.district
            ? DISTRICTS[tile.district].name
            : tile.nest
              ? 'Alien nest'
              : TERRAIN[tile.terrain].name
      }
      icon={isCenter ? 'build' : tile.nest ? 'nest' : 'planet'}
      sub={
        <span className="terrain-line">
          <span className="swatch" style={{ background: TERRAIN[tile.terrain].color }} />
          {TERRAIN[tile.terrain].name}
          {city && !isCenter && <span className="chip">{city.name}</span>}
        </span>
      }
    >
      <TileYields game={game} planetId={planetId} map={map} cell={tile.cell} />
      {city && (
        <button className="primary cost-btn" onClick={() => openSite(tile.cell)}>
          <span className="btn-main">
            <Icon id="build" size={16} />
            {isCenter ? 'Manage city' : 'Manage district'}
          </span>
          <small>
            {isCenter
              ? `Level ${cityLevel(city)} · ${city.pop} pop · ${city.queue.length} queued`
              : `Level ${districtLevel(tile)} · ${districtBuildings(tile).length} buildings · ${tile.queue?.length ?? 0} queued`}
          </small>
        </button>
      )}
      {tile.nest && (
        <div className="nest-box">
          <span className="unit-head" style={{ display: 'flex', justifyContent: 'space-between' }}>
            <b>Level {nestLevel(tile.nest)} nest</b>
            <span className="hint">
              {tile.nest.hp}/{BALANCE.nestMaxHp}
            </span>
          </span>
          <Meter value={tile.nest.hp} max={BALANCE.nestMaxHp} fauna />
          <div className="hint">
            {nestFauna(game, planetId, tile.cell).length}/
            {nestLevelDef(nestLevel(tile.nest)).capacity} creatures out
            {tile.nest.respawnIn !== undefined ? ` · next in ${tile.nest.respawnIn} turns` : ''}
          </div>
        </div>
      )}
      {isCenter && (
        <div className="train">
          <div className="section-label">Military</div>
          <div className="cap-line">
            Unit capacity
            <b>
              {playerUnitCount(game)}/{playerUnitCap(game)}
            </b>
          </div>
          <Meter value={playerUnitCount(game)} max={playerUnitCap(game)} />
        </div>
      )}
    </SidePanel>
  );
}
