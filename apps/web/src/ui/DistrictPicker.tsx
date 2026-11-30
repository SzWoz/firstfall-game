import { DISTRICT_IDS, DISTRICTS } from '@firstfall/sim/data/districts';
import { TERRAIN } from '@firstfall/sim/data/terrain';
import type { Resources } from '@firstfall/sim/types';
import { useGameStore } from '../store/gameStore';

function incomeText(income: Partial<Resources>): string {
  const parts = Object.entries(income).map(([k, v]) => `+${v} ${k}`);
  return parts.length ? parts.join(', ') : 'no income';
}

export function DistrictPicker() {
  const buildMode = useGameStore((s) => s.buildMode);
  const setBuildMode = useGameStore((s) => s.setBuildMode);
  const materials = useGameStore((s) => s.game?.resources.materials ?? 0);
  return (
    <div className="district-picker">
      <div className="panel-title">
        Build district {buildMode && <small>(click a highlighted tile, Esc to cancel)</small>}
      </div>
      <div className="district-buttons">
        {DISTRICT_IDS.map((id) => {
          const d = DISTRICTS[id];
          const extra = [incomeText(d.income)];
          if (d.unitCap) extra.push(`+${d.unitCap} unit cap`);
          if (d.enablesUnits.length) extra.push(`trains ${d.enablesUnits.join(', ')}`);
          return (
            <button
              key={id}
              className={`district-btn ${buildMode === id ? 'active' : ''}`}
              disabled={materials < d.cost}
              onClick={() => setBuildMode(buildMode === id ? null : id)}
              title={`Allowed on: ${d.allowedTerrain.map((t) => TERRAIN[t].name).join(', ')}`}
            >
              <span className="swatch" style={{ background: d.color }} />
              <span className="district-name">{d.name}</span>
              <span className="district-cost">{d.cost} mat</span>
              <span className="district-info">{extra.join(' · ')}</span>
            </button>
          );
        })}
      </div>
    </div>
  );
}
