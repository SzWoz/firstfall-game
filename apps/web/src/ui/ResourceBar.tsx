import { computeIncome, formatYear } from '@firstfall/sim/queries';
import type { ResourceType } from '@firstfall/sim/types';
import { useGameStore } from '../store/gameStore';

const LABELS: Record<ResourceType, { name: string; className: string }> = {
  food: { name: 'Food', className: 'res-food' },
  materials: { name: 'Materials', className: 'res-materials' },
  energy: { name: 'Energy', className: 'res-energy' },
};

function signed(n: number): string {
  return n >= 0 ? `+${n}` : `${n}`;
}

export function ResourceBar() {
  const game = useGameStore((s) => s.game);
  if (!game) return null;
  const income = computeIncome(game);
  return (
    <div className="resource-bar">
      <span className="year">{formatYear(game.turn)}</span>
      {(Object.keys(LABELS) as ResourceType[]).map((r) => (
        <span
          key={r}
          className={`res ${LABELS[r].className}`}
          title={`${LABELS[r].name}: income per turn`}
        >
          {LABELS[r].name} <b>{game.resources[r]}</b>{' '}
          <span className={income[r] < 0 ? 'neg' : 'pos'}>({signed(income[r])})</span>
        </span>
      ))}
    </div>
  );
}
