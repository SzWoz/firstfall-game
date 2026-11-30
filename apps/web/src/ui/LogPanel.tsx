import { useGameStore } from '../store/gameStore';
import { formatYear } from '@firstfall/sim/queries';

export function LogPanel() {
  const log = useGameStore((s) => s.game?.log ?? []);
  const recent = log.slice(-8).reverse();
  return (
    <div className="log-panel">
      {recent.map((l, i) => (
        <div key={`${l.turn}-${log.length - i}`} className="log-line">
          <span className="log-turn">{formatYear(l.turn)}</span> {l.text}
        </div>
      ))}
    </div>
  );
}
