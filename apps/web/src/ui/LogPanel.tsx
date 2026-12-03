import { useGameStore } from '../store/gameStore';
import { formatYear } from '@firstfall/sim/queries';

/** The event feed: the latest log lines, newest on top; new ones slide in. */
export function LogPanel() {
  const log = useGameStore((s) => s.game?.log ?? []);
  // Keys by content (the log is capped, so indices shift): only new lines slide in.
  const seen = new Map<string, number>();
  const recent = log.slice(-7).map((l) => {
    const base = `${l.turn}|${l.text}`;
    const n = seen.get(base) ?? 0;
    seen.set(base, n + 1);
    return { ...l, key: `${base}|${n}` };
  });
  recent.reverse();
  return (
    <div className="log-panel">
      {recent.map((l) => (
        <div key={l.key} className="log-line">
          <span className="log-turn">{formatYear(l.turn)}</span>
          <span>{l.text}</span>
        </div>
      ))}
    </div>
  );
}
