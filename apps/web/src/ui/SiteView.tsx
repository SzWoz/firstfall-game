import { BALANCE } from '@firstfall/sim/data/balance';
import { BUILDINGS, buildingsFor, type BuildingDef } from '@firstfall/sim/data/buildings';
import { DISTRICT_IDS, DISTRICTS, maxDistrictLevel } from '@firstfall/sim/data/districts';
import { UNITS } from '@firstfall/sim/data/units';
import { networkForecast } from '@firstfall/sim/economy';
import {
  MAX_CITY_LEVEL,
  cityAt,
  cityHousing,
  districtBuildings,
  getMap,
  growthThreshold,
  playerUnitCap,
  playerUnitCount,
} from '@firstfall/sim/queries';
import {
  enqueueError,
  orderCost,
  orderName,
  orderWork,
  resolveSite,
  siteLevel,
  siteUnits,
  siteWorkRate,
  turnsUntil,
  type ResolvedSite,
} from '@firstfall/sim/queue';
import { districtYield } from '@firstfall/sim/tileStats';
import type {
  BuildingId,
  DistrictId,
  GameState,
  QueueOrder,
  QueueSite,
} from '@firstfall/sim/types';
import { useGameStore } from '../store/gameStore';
import { Icon } from './icons';
import { Meter } from './SelectionPanel';
import { costText, recipeText, resourcesText } from './yieldText';

/** "+2 energy · +25% food · +2 housing ...": what a building does. */
function buildingInfo(b: BuildingDef): string {
  const parts: string[] = [];
  if (Object.values(b.output).some(Boolean) || Object.values(b.input).some(Boolean))
    parts.push(recipeText(b));
  for (const [k, v] of Object.entries(b.boost)) if (v) parts.push(`+${v}% ${k}`);
  if (b.defense) parts.push(`+${b.defense} defense here`);
  if (b.turretAttack) parts.push(`shoots nearby fauna (attack ${b.turretAttack})`);
  if (b.unitCap) parts.push(`+${b.unitCap} unit cap`);
  if (b.housing) parts.push(`+${b.housing} housing`);
  if (b.growth) parts.push(`+${b.growth} growth/turn`);
  if (b.enablesUnits.length)
    parts.push(`trains ${b.enablesUnits.map((u) => UNITS[u].name).join(', ')}`);
  return parts.join(' · ');
}

function turnsText(n: number): string {
  return Number.isFinite(n) ? `${n} turn${n === 1 ? '' : 's'}` : 'never';
}

/** One order the site can queue. */
function OrderButton({
  game,
  site,
  s,
  order,
  title,
  info,
  color,
}: {
  game: GameState;
  site: QueueSite;
  s: ResolvedSite;
  order: QueueOrder;
  title: string;
  info: string;
  color?: string;
}) {
  const dispatch = useGameStore((st) => st.dispatch);
  const error = enqueueError(game, site, order);
  const rate = siteWorkRate(s);
  const work = orderWork(s, order);
  return (
    <button
      className="building-card"
      disabled={Boolean(error)}
      title={error ?? info}
      onClick={() => dispatch({ type: 'enqueue', site, order })}
    >
      <span className="building-card-head">
        {color && <span className="swatch" style={{ background: color }} />}
        <b>{title}</b>
        <span className="district-cost">{costText(orderCost(s, order))}</span>
      </span>
      <span className="hint">
        {work} work · {rate > 0 ? turnsText(Math.ceil(work / rate)) : 'no work rate'}
        {error ? ` · ${error}` : ''}
      </span>
      {info && <span>{info}</span>}
    </button>
  );
}

/** The site's production queue: progress, turns left, reorder and cancel. */
function QueueList({ site, s }: { site: QueueSite; s: ResolvedSite }) {
  const dispatch = useGameStore((st) => st.dispatch);
  if (s.queue.length === 0) return <div className="hint">Nothing queued.</div>;
  return (
    <div className="queue-list">
      {s.queue.map((item, i) => {
        const work = orderWork(s, item, i);
        return (
          <div key={i} className="queue-item">
            <span className="building-card-head">
              <b>{orderName(item)}</b>
              <span className="hint">{turnsText(turnsUntil(s, i))}</span>
              <span className="spacer" />
              <button
                className="ghost"
                disabled={i === 0}
                title="Move up"
                onClick={() => dispatch({ type: 'moveQueueItem', site, from: i, to: i - 1 })}
              >
                ▲
              </button>
              <button
                className="ghost"
                disabled={i === s.queue.length - 1}
                title="Move down"
                onClick={() => dispatch({ type: 'moveQueueItem', site, from: i, to: i + 1 })}
              >
                ▼
              </button>
              <button
                className="ghost"
                title="Cancel (full refund)"
                onClick={() => dispatch({ type: 'dequeue', site, index: i })}
              >
                <Icon id="close" size={13} />
              </button>
            </span>
            <Meter value={item.progress} max={work} />
          </div>
        );
      })}
    </div>
  );
}

/** Built buildings of the site, idle ones marked. */
function BuiltList({ built, idle }: { built: BuildingId[]; idle: ReadonlySet<BuildingId> }) {
  if (built.length === 0) return <div className="hint">Nothing built yet.</div>;
  return (
    <div className="upgrade-slots">
      {built.map((b) => (
        <span
          key={b}
          className={`upgrade-slot built ${idle.has(b) ? 'idle-text' : ''}`}
          style={{ borderColor: BUILDINGS[b].color }}
          title={`${BUILDINGS[b].description}\n${buildingInfo(BUILDINGS[b])}${idle.has(b) ? '\nIdle: missing inputs' : ''}`}
        >
          {BUILDINGS[b].name}
        </span>
      ))}
    </div>
  );
}

/** Zoomed-in city or district: its level, production queue and what it can build. */
export function SiteView() {
  const game = useGameStore((s) => s.game);
  const planetId = useGameStore((s) => s.activePlanetId);
  const view = useGameStore((s) => s.siteView);
  const closeSite = useGameStore((s) => s.closeSite);
  const setBuildMode = useGameStore((s) => s.setBuildMode);
  if (!game || !planetId || !view) return null;
  const map = getMap(game, planetId);
  const city = cityAt(game, planetId, view.at);
  const site: QueueSite = city ? { cityId: city.id } : { planetId, at: view.at };
  const s = resolveSite(game, site);
  if (!map || typeof s === 'string') return null;

  const level = siteLevel(s);
  const forecast = networkForecast(game, s.city.id);
  const here = s.kind === 'city' ? s.city.pos : s.tile.cell;
  const idle = new Set(
    forecast.idle
      .filter((b) => b.cell === here && b.city === (s.kind === 'city'))
      .map((b) => b.building),
  );
  const built = s.kind === 'city' ? s.city.buildings : districtBuildings(s.tile);
  const district = s.kind === 'district' ? (s.tile.district as DistrictId) : undefined;
  const buildable = buildingsFor(district ?? 'city')
    .filter((b) => !built.includes(b.id))
    .sort((a, b) => a.minLevel - b.minLevel);
  const units = siteUnits(s);
  const name = district ? DISTRICTS[district].name : s.city.name;
  const color = district ? DISTRICTS[district].color : undefined;
  const maxLevel = district ? maxDistrictLevel(DISTRICTS[district]) : MAX_CITY_LEVEL;

  return (
    <div className="panel side-panel district-view">
      <div className="panel-header">
        {color && <span className="swatch" style={{ background: color, color }} />}
        {name}
        <span className="spacer" />
        <button className="ghost" onClick={closeSite} title="Back to the planet (Esc)">
          <Icon id="back" size={15} /> Back
        </button>
      </div>
      <div className="panel-sub district-summary">
        <span className="chip">
          Level <b>{level}</b>/{maxLevel}
        </span>
        <span className="chip">
          Work <b>{siteWorkRate(s)}</b>/turn
        </span>
        {district && (
          <span className="chip">{resourcesText(districtYield(map, here, district))}</span>
        )}
        {idle.size > 0 && <span className="chip idle-text">{idle.size} idle</span>}
      </div>
      <div className="panel-body">
        {s.kind === 'city' && (
          <>
            <div className="cap-line">
              Population
              <b>
                {s.city.pop}/{cityHousing(game, s.city)}
              </b>
            </div>
            <div className="cap-line">
              Growth
              <b>
                {s.city.growth}/{growthThreshold(s.city.pop)}
              </b>
            </div>
            <Meter value={s.city.growth} max={growthThreshold(s.city.pop)} />
            <div className="hint">
              {level < MAX_CITY_LEVEL
                ? `Level ${level + 1} at ${BALANCE.cityLevelPop[level]} pop: the border claims ${BALANCE.borderClaims[level]} more cells.`
                : 'Highest city level.'}
              {forecast.net.food <= 0 ? ' No food surplus: the city does not grow.' : ''}
            </div>
          </>
        )}

        <div className="section-label">Queue</div>
        <QueueList site={site} s={s} />

        <div className="section-label">Built</div>
        <BuiltList built={built} idle={idle} />

        <div className="section-label">Build</div>
        {s.kind === 'district' && (
          <OrderButton
            game={game}
            site={site}
            s={s}
            order={{ kind: 'level' }}
            title="Raise district level"
            info="Unlocks more buildings and raises the district's work rate."
          />
        )}
        {buildable.map((b) => (
          <OrderButton
            key={b.id}
            game={game}
            site={site}
            s={s}
            order={{ kind: 'building', building: b.id }}
            title={b.minLevel > level ? `${b.name} (level ${b.minLevel})` : b.name}
            info={buildingInfo(b)}
            color={b.color}
          />
        ))}
        {units.length > 0 && (
          <>
            <div className="section-label">
              Units · {playerUnitCount(game)}/{playerUnitCap(game)}
            </div>
            {units.map((u) => (
              <OrderButton
                key={u}
                game={game}
                site={site}
                s={s}
                order={{ kind: 'unit', unit: u }}
                title={UNITS[u].name}
                info={`ATK ${UNITS[u].attack} · DEF ${UNITS[u].defense} · eats ${UNITS[u].upkeepFood} food`}
              />
            ))}
          </>
        )}
        {s.kind === 'city' && (
          <>
            <div className="section-label">Districts</div>
            <div className="hint">Pick a district, then a highlighted cell inside the border.</div>
            <div className="upgrade-slots">
              {DISTRICT_IDS.map((d) => (
                <button
                  key={d}
                  className="upgrade-slot"
                  style={{ borderColor: DISTRICTS[d].color }}
                  title={`${DISTRICTS[d].cost} materials · ${DISTRICTS[d].work} work`}
                  onClick={() => setBuildMode(d)}
                >
                  {DISTRICTS[d].name}
                </button>
              ))}
            </div>
          </>
        )}
      </div>
    </div>
  );
}
