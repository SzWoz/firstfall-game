import { BALANCE } from '@firstfall/sim/data/balance';
import { DISTRICT_IDS, DISTRICTS } from '@firstfall/sim/data/districts';
import { FEATURES } from '@firstfall/sim/data/features';
import { TERRAIN } from '@firstfall/sim/data/terrain';
import { UNITS } from '@firstfall/sim/data/units';
import { buildDistrictError } from '@firstfall/sim/commands';
import {
  districtSlots,
  getCity,
  getMap,
  playerUnitCap,
  playerUnitCount,
} from '@firstfall/sim/queries';
import {
  districtStatBonus,
  districtYield,
  tileStatSources,
  tileStats,
} from '@firstfall/sim/tileStats';
import type { DistrictId, GameState, PlanetMap, Resources } from '@firstfall/sim/types';
import { useGameStore } from '../store/gameStore';
import { StatBars, StatSources, YieldText } from './tileInfo';

function costText(cost: Partial<Resources>): string {
  return Object.entries(cost)
    .map(([k, v]) => `${v} ${k}`)
    .join(', ');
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
                error={buildDistrictError(game, { planetId, at: cell, district: id })}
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
  const dispatch = useGameStore((s) => s.dispatch);
  const openDistrict = useGameStore((s) => s.openDistrict);
  if (!game || !planetId || !selection) return null;
  const map = getMap(game, planetId);
  if (!map) return null;

  if (selection.kind === 'unit') {
    const u = game.units[selection.unitId];
    if (!u) return null;
    const def = UNITS[u.type];
    const tile = map.tiles[u.pos];
    return (
      <div className="selection-panel">
        <div className="panel-title">{def.name}</div>
        <div>{u.owner === 'player' ? 'Your unit' : 'Hostile fauna'}</div>
        <div>
          HP {u.hp}/{def.maxHp} · ATK {def.attack} · DEF {def.defense}
          {tile && TERRAIN[tile.terrain].defenseBonus
            ? ` (+${TERRAIN[tile.terrain].defenseBonus} terrain)`
            : ''}
        </div>
        {u.owner === 'player' && (
          <>
            <div>
              Moves {u.movesLeft}/{def.moves} · {u.hasAttacked ? 'attack used' : 'can attack'}
            </div>
            <div className="hint">Click a blue tile to move, a red tile to attack.</div>
          </>
        )}
      </div>
    );
  }

  const tile = map.tiles[selection.at];
  if (!tile) return null;
  const city = tile.ownerCityId ? getCity(game, tile.ownerCityId) : undefined;
  const isCenter = city && city.pos === tile.cell;
  const canTrain = city && (isCenter || tile.district === 'barracks');
  const hasBarracks = map.tiles.some(
    (t) => t.ownerCityId === city?.id && t.district === 'barracks',
  );
  return (
    <div className="selection-panel">
      <div className="panel-title">
        {isCenter
          ? city.name
          : tile.district
            ? DISTRICTS[tile.district].name
            : TERRAIN[tile.terrain].name}
      </div>
      <div>Terrain: {TERRAIN[tile.terrain].name}</div>
      <TileYields game={game} planetId={planetId} map={map} cell={tile.cell} />
      {tile.district && city && (
        <button className="primary" onClick={() => openDistrict(tile.cell)}>
          Build ({districtSlots(tile).filter(Boolean).length}/{districtSlots(tile).length} slots)
        </button>
      )}
      {tile.nest && (
        <div>
          Nest integrity {tile.nest.hp}/{BALANCE.nestMaxHp}
        </div>
      )}
      {canTrain && (
        <div className="train">
          <div>
            Units {playerUnitCount(game)}/{playerUnitCap(game)}
          </div>
          <button
            disabled={!hasBarracks}
            title={hasBarracks ? '' : 'Build Barracks first'}
            onClick={() => city && dispatch({ type: 'trainUnit', cityId: city.id, unit: 'marine' })}
          >
            Train Marine ({costText(UNITS.marine.cost)})
          </button>
        </div>
      )}
    </div>
  );
}
