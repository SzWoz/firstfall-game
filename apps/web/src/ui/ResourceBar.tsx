import { RESOURCE_IDS, RESOURCES } from '@firstfall/sim/data/resources';
import { networkForecast, networkOf, networkStock } from '@firstfall/sim/economy';
import { cityForBuild, formatYear } from '@firstfall/sim/queries';
import type { ResourceType } from '@firstfall/sim/types';
import { useGameStore } from '../store/gameStore';

const CLASS: Record<ResourceType, string> = {
  food: 'res-food',
  materials: 'res-materials',
  energy: 'res-energy',
  ore: 'res-ore',
  alloys: 'res-alloys',
};

function signed(n: number): string {
  return n >= 0 ? `+${n}` : `${n}`;
}

/**
 * Stock and forecast of the logistic network of the city on the planet in view (the start
 * planet's city in the system view).
 */
export function ResourceBar() {
  const game = useGameStore((s) => s.game);
  const planetId = useGameStore((s) => s.activePlanetId);
  if (!game) return null;
  const city = cityForBuild(game, planetId ?? game.startPlanetId) ?? game.cities[0];
  if (!city) return <span className="year">{formatYear(game.turn)}</span>;
  const stock = networkStock(game, city.id);
  const income = networkForecast(game, city.id).net;
  const names = networkOf(game, city.id)
    .map((id) => game.cities.find((c) => c.id === id)?.name ?? id)
    .join(', ');
  return (
    <div className="resource-bar" title={`Stock of the network: ${names}`}>
      <span className="year">{formatYear(game.turn)}</span>
      {RESOURCE_IDS.map((r) => (
        <span
          key={r}
          className={`res ${CLASS[r]}`}
          title={`${RESOURCES[r].name} in ${names}: stock (change per turn)`}
        >
          <span className="res-name">{RESOURCES[r].name}</span>
          <span className="res-short">{RESOURCES[r].name.slice(0, 3).toUpperCase()}</span>{' '}
          <b>{stock[r]}</b>{' '}
          <span className={income[r] < 0 ? 'neg' : 'pos'}>({signed(income[r])})</span>
        </span>
      ))}
    </div>
  );
}
