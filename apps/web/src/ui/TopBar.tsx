import { useState } from 'react';
import { battleLabel, roundsLeft } from '../store/battle';
import { useGameStore, type SyncStatus } from '../store/gameStore';
import { ResourceBar } from './ResourceBar';

const SYNC_LABEL: Record<SyncStatus, string> = {
  idle: '',
  saving: 'Saving…',
  saved: 'Saved',
  offline: 'Offline, retrying…',
  error: 'Save failed',
};

export function TopBar() {
  const view = useGameStore((s) => s.view);
  const openSystem = useGameStore((s) => s.openSystem);
  const openPlanet = useGameStore((s) => s.openPlanet);
  const startPlanetId = useGameStore((s) => s.game?.startPlanetId);
  const endTurn = useGameStore((s) => s.endTurn);
  const saveLocalNow = useGameStore((s) => s.saveLocalNow);
  const continueLocalGame = useGameStore((s) => s.continueLocalGame);
  const backToMenu = useGameStore((s) => s.backToMenu);
  const syncStatus = useGameStore((s) => s.syncStatus);
  const session = useGameStore((s) => s.session);
  const pending = session?.mode === 'remote' ? session.pending.length : 0;
  const battles = useGameStore((s) => s.game?.battles);
  const [confirming, setConfirming] = useState(false);
  // Battles with rounds left this turn are played by the AI at the end of the turn.
  const autoPlayed = (battles ?? []).filter((b) => roundsLeft(b) > 0);
  const onEndTurn = () => {
    if (autoPlayed.length > 0 && !confirming) return setConfirming(true);
    setConfirming(false);
    endTurn();
  };

  return (
    <div className="top-bar">
      <ResourceBar />
      <div className="top-actions">
        {view === 'planet' ? (
          <button onClick={openSystem}>System view</button>
        ) : (
          <button onClick={() => startPlanetId && openPlanet(startPlanetId)}>Colony planet</button>
        )}
        {session?.mode === 'local' && (
          <>
            <button onClick={() => void saveLocalNow()}>Save</button>
            <button onClick={() => void continueLocalGame()}>Load</button>
          </>
        )}
        <button onClick={backToMenu}>Menu</button>
        <span
          className={`save-status ${syncStatus}`}
          title={
            session?.mode === 'remote'
              ? `${session.name} · ${pending} unsynced action(s)`
              : 'Guest game'
          }
        >
          {session?.mode === 'remote' ? '☁ ' : ''}
          {SYNC_LABEL[syncStatus]}
        </span>
        <button className="end-turn" onClick={onEndTurn}>
          {confirming ? 'End turn anyway' : 'End turn'}
        </button>
      </div>
      {confirming && (
        <div className="end-turn-warning">
          <b>These battles will be auto-played:</b>
          {autoPlayed.map((b) => (
            <div key={b.id}>
              {battleLabel(b)} · {roundsLeft(b)} rounds
            </div>
          ))}
          <button className="link" onClick={() => setConfirming(false)}>
            Cancel
          </button>
        </div>
      )}
    </div>
  );
}
