import { DISTRICT_IDS, DISTRICTS } from '@firstfall/sim/data/districts';
import { TERRAIN } from '@firstfall/sim/data/terrain';
import { networkStock } from '@firstfall/sim/economy';
import { cityForBuild, getMap } from '@firstfall/sim/queries';
import { districtYield } from '@firstfall/sim/tileStats';
import { useGameStore } from '../store/gameStore';
import { useState, type CSSProperties } from 'react';
import { Icon, ResourceIcon } from './icons';
import { resourcesText, statYieldText } from './yieldText';

function DistrictPicker({ open }: { open: boolean }) {
  const buildMode = useGameStore((s) => s.buildMode);
  const setBuildMode = useGameStore((s) => s.setBuildMode);
  const game = useGameStore((s) => s.game);
  const planetId = useGameStore((s) => s.activePlanetId);
  const city = game && planetId ? cityForBuild(game, planetId) : undefined;
  const materials = game && city ? networkStock(game, city.id).materials : 0;
  const selection = useGameStore((s) => s.selection);
  // Before build mode: yields for the selected undeveloped tile. In build mode the globe labels
  // the hovered target instead (HoverRing in render/PlanetView.tsx).
  const map = game && planetId ? getMap(game, planetId) : undefined;
  const selectedTile = map && selection?.kind === 'tile' ? map.tiles[selection.at] : undefined;
  const target = selectedTile && !selectedTile.ownerCityId ? selectedTile : undefined;
  return (
    <div className={`panel district-picker ${open ? 'open' : ''}`} aria-hidden={!open}>
      <div className="panel-header">
        <Icon id="build" size={16} />
        Build district
        <span className="spacer" />
        {buildMode && <small>Click a highlighted tile · Esc to cancel</small>}
      </div>
      <div className="panel-body">
        <div className="district-buttons">
          {DISTRICT_IDS.map((id) => {
            const d = DISTRICTS[id];
            const extra = [resourcesText(d.income)];
            const statText = d.statYield.map(statYieldText);
            const allowed = target ? d.allowedTerrain.includes(target.terrain) : false;
            const here =
              map && target
                ? allowed
                  ? `Here: ${resourcesText(districtYield(map, target.cell, id))}`
                  : `Not on ${TERRAIN[target.terrain].name}`
                : undefined;
            if (d.unitCap) extra.push(`+${d.unitCap} unit cap`);
            if (d.enablesUnits.length) extra.push(`trains ${d.enablesUnits.join(', ')}`);
            return (
              <button
                key={id}
                className={`district-btn ${buildMode === id ? 'active' : ''}`}
                style={{ '--d': d.color } as CSSProperties}
                disabled={materials < d.cost}
                onClick={() => setBuildMode(buildMode === id ? null : id)}
                title={[
                  `Allowed on: ${d.allowedTerrain.map((t) => TERRAIN[t].name).join(', ')}`,
                  ...statText.map((t) => `Bonus: ${t}`),
                ].join('\n')}
              >
                <span className="district-name">{d.name}</span>
                <span className="district-cost res-materials" title={`${d.cost} materials`}>
                  <ResourceIcon id="materials" size={13} />
                  {d.cost}
                </span>
                <span className="district-info">{extra.join(' · ')}</span>
                {statText.length > 0 && (
                  <span className="district-info district-stat-yield">{statText.join(' · ')}</span>
                )}
                {here && (
                  <span className={`district-info district-here ${allowed ? '' : 'not-allowed'}`}>
                    {here}
                  </span>
                )}
              </button>
            );
          })}
        </div>
      </div>
    </div>
  );
}

/**
 * The build button beside the end turn orb; it slides the district picker out to its left.
 * The picker stays out while a district is being placed.
 */
export function BuildDock() {
  const buildMode = useGameStore((s) => s.buildMode);
  const setBuildMode = useGameStore((s) => s.setBuildMode);
  const [open, setOpen] = useState(false);
  const shown = open || buildMode !== null;
  return (
    <div className="build-dock">
      <DistrictPicker open={shown} />
      <button
        className={`dock-btn ${shown ? 'on' : ''}`}
        title={shown ? 'Hide districts' : 'Build district'}
        aria-label="Build district"
        onClick={() => {
          if (shown) setBuildMode(null);
          setOpen(!shown);
        }}
      >
        <Icon id={shown ? 'close' : 'build'} size={22} />
      </button>
    </div>
  );
}
