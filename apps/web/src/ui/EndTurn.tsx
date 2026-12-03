import { formatYear } from '@firstfall/sim/queries';
import { useState, type ReactNode } from 'react';
import { battleLabel, roundsLeft } from '../store/battle';
import { useGameStore } from '../store/gameStore';
import { Icon } from './icons';

/**
 * The end turn orb in the bottom right corner. Battles with rounds left this turn are played by
 * the AI at the end of the turn, so the first click lists them and asks again.
 */
export function EndTurn({ children }: { children?: ReactNode }) {
  const endTurn = useGameStore((s) => s.endTurn);
  const turn = useGameStore((s) => s.game?.turn ?? 0);
  const battles = useGameStore((s) => s.game?.battles);
  const [confirming, setConfirming] = useState(false);
  const autoPlayed = (battles ?? []).filter((b) => roundsLeft(b) > 0);
  const onEndTurn = () => {
    if (autoPlayed.length > 0 && !confirming) return setConfirming(true);
    setConfirming(false);
    endTurn();
  };

  return (
    <div className="end-turn-dock">
      {confirming && (
        <div className="panel end-turn-warning gold">
          <div className="panel-header">
            <Icon id="swords" />
            Battles in progress
          </div>
          <div className="panel-body">
            <div className="hint">These battles will be auto-played:</div>
            {autoPlayed.map((b) => (
              <div key={b.id} className="battle-row">
                <span>{battleLabel(b)}</span>
                <span className="hint">{roundsLeft(b)} rounds</span>
              </div>
            ))}
            <div className="hint">Click the orb again to end the turn anyway.</div>
            <button className="link" onClick={() => setConfirming(false)}>
              Cancel
            </button>
          </div>
        </div>
      )}
      <div className="dock-row">
        {children}
        <button
          className={`end-turn ${confirming ? 'warn' : ''}`}
          onClick={onEndTurn}
          title={confirming ? 'End the turn anyway' : `End turn ${formatYear(turn)}`}
          aria-label="End turn"
        >
          <span className="end-turn-orb">
            <Icon id="next" />
          </span>
        </button>
      </div>
    </div>
  );
}
