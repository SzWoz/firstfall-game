import { TILE_STAT_IDS, TILE_STATS } from '@firstfall/sim/data/tileStats';
import type { StatSource } from '@firstfall/sim/tileStats';
import type { Resources, TileStats } from '@firstfall/sim/types';
import { RESOURCE_ORDER, resourcesText, signed } from './yieldText';

/** Bar length at which a stat bar is full (purely visual; higher values just cap the bar). */
const STAT_BAR_MAX = 8;

/** The four tile stats as compact colored bars with values. */
export function StatBars({ stats }: { stats: TileStats }) {
  return (
    <div className="stat-bars">
      {TILE_STAT_IDS.map((id) => {
        const def = TILE_STATS[id];
        const v = stats[id];
        return (
          <div key={id} className="stat-row" title={`${def.name}: ${def.description}`}>
            <span className="stat-short" style={{ color: def.color }}>
              {def.short}
            </span>
            <span className="stat-track">
              <span
                className="stat-fill"
                style={{
                  width: `${(Math.min(v, STAT_BAR_MAX) / STAT_BAR_MAX) * 100}%`,
                  background: def.color,
                }}
              />
            </span>
            <span className="stat-value">{v}</span>
          </div>
        );
      })}
    </div>
  );
}

/** Inline "+2 FER +2 SUN" with each stat in its color. */
export function StatDelta({ stats }: { stats: Partial<TileStats> }) {
  const ids = TILE_STAT_IDS.filter((id) => stats[id]);
  if (ids.length === 0) return <span className="hint">no stats</span>;
  return (
    <>
      {ids.map((id) => (
        <span key={id} className="stat-delta" style={{ color: TILE_STATS[id].color }}>
          {signed(stats[id] ?? 0)} {TILE_STATS[id].short}
        </span>
      ))}
    </>
  );
}

/** Every source of the tile's stats, one line each. */
export function StatSources({ sources }: { sources: StatSource[] }) {
  return (
    <ul className="stat-sources">
      {sources.map((s) => (
        <li key={s.id}>
          <span className="stat-source-label">{s.label}:</span> <StatDelta stats={s.stats} />
        </li>
      ))}
    </ul>
  );
}

/** A district's yield on a tile: base income, the stat bonus highlighted, and the total. */
export function YieldText({
  base,
  bonus,
  total,
}: {
  base: Partial<Resources>;
  bonus: Partial<Resources>;
  total: Partial<Resources>;
}) {
  if (!RESOURCE_ORDER.some((k) => bonus[k])) return <span>{resourcesText(total)}</span>;
  return (
    <span>
      {resourcesText(base, 'no base')}
      <span className="yield-bonus"> {resourcesText(bonus)} from stats</span> ={' '}
      <b>{resourcesText(total)}</b>
    </span>
  );
}
