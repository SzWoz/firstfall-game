import { formatYear } from '@firstfall/sim/queries';
import { useGameStore, type SyncStatus } from '../store/gameStore';
import { Icon } from './icons';
import { Emblem } from './Logo';
import { ResourceBar } from './ResourceBar';

const SYNC_LABEL: Record<SyncStatus, string> = {
  idle: '',
  saving: 'Saving…',
  saved: 'Saved',
  offline: 'Offline, retrying…',
  error: 'Save failed',
};

/** The date plate in the middle of the bar; the value re-animates on every new turn. */
function DatePlate() {
  const turn = useGameStore((s) => s.game?.turn);
  if (turn === undefined) return null;
  return (
    <div className="top-date">
      <span className="top-date-label">Colony date</span>
      <span key={turn} className="top-date-value tick">
        {formatYear(turn)}
      </span>
    </div>
  );
}

export function TopBar() {
  const view = useGameStore((s) => s.view);
  const openSystem = useGameStore((s) => s.openSystem);
  const openPlanet = useGameStore((s) => s.openPlanet);
  const startPlanetId = useGameStore((s) => s.game?.startPlanetId);
  const saveLocalNow = useGameStore((s) => s.saveLocalNow);
  const continueLocalGame = useGameStore((s) => s.continueLocalGame);
  const backToMenu = useGameStore((s) => s.backToMenu);
  const syncStatus = useGameStore((s) => s.syncStatus);
  const session = useGameStore((s) => s.session);
  const pending = session?.mode === 'remote' ? session.pending.length : 0;

  return (
    <div className="top-bar">
      <div className="top-emblem" title="Firstfall">
        <Emblem size={32} />
      </div>
      <ResourceBar />
      <DatePlate />
      <div className="top-actions">
        <div className="view-switch">
          <button
            className={view === 'planet' ? 'on' : ''}
            title="Colony planet"
            onClick={() => startPlanetId && openPlanet(startPlanetId)}
          >
            <Icon id="planet" size={17} />
            <span>Planet</span>
          </button>
          <button
            className={view === 'system' ? 'on' : ''}
            title="Star system"
            onClick={openSystem}
          >
            <Icon id="system" size={17} />
            <span>System</span>
          </button>
        </div>
        <span className="divider" />
        <span
          className={`save-status ${syncStatus}`}
          title={
            session?.mode === 'remote'
              ? `${session.name} · ${pending} unsynced action(s)`
              : 'Guest game, saved in this browser'
          }
        >
          {session?.mode === 'remote' ? <Icon id="cloud" size={15} /> : <span className="dot" />}
          {SYNC_LABEL[syncStatus] || (session?.mode === 'remote' ? session.name : 'Guest')}
        </span>
        {session?.mode === 'local' && (
          <>
            <button className="icon-btn ghost" title="Save" onClick={() => void saveLocalNow()}>
              <Icon id="save" size={17} />
            </button>
            <button
              className="icon-btn ghost"
              title="Load last save"
              onClick={() => void continueLocalGame()}
            >
              <Icon id="load" size={17} />
            </button>
          </>
        )}
        <button className="icon-btn ghost" title="Main menu" onClick={backToMenu}>
          <Icon id="menu" size={17} />
        </button>
      </div>
    </div>
  );
}
