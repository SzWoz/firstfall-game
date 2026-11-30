import { BALANCE } from '@firstfall/sim/data/balance';
import { DISTRICTS } from '@firstfall/sim/data/districts';
import { TERRAIN } from '@firstfall/sim/data/terrain';
import { UNITS } from '@firstfall/sim/data/units';
import { hexEquals, hexKey } from '@firstfall/sim/hex';
import { getCity, getMap, playerUnitCap, playerUnitCount } from '@firstfall/sim/queries';
import type { Resources } from '@firstfall/sim/types';
import { useGameStore } from '../store/gameStore';

function costText(cost: Partial<Resources>): string {
  return Object.entries(cost)
    .map(([k, v]) => `${v} ${k}`)
    .join(', ');
}

export function SelectionPanel() {
  const game = useGameStore((s) => s.game);
  const planetId = useGameStore((s) => s.activePlanetId);
  const selection = useGameStore((s) => s.selection);
  const dispatch = useGameStore((s) => s.dispatch);
  if (!game || !planetId || !selection) return null;
  const map = getMap(game, planetId);
  if (!map) return null;

  if (selection.kind === 'unit') {
    const u = game.units[selection.unitId];
    if (!u) return null;
    const def = UNITS[u.type];
    const tile = map.tiles[hexKey(u.pos)];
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

  const tile = map.tiles[hexKey(selection.at)];
  if (!tile) return null;
  const city = tile.ownerCityId ? getCity(game, tile.ownerCityId) : undefined;
  const isCenter = city && hexEquals(city.pos, tile.coord);
  const canTrain = city && (isCenter || tile.district === 'barracks');
  const hasBarracks = Object.values(map.tiles).some(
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
