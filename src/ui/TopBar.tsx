import { useGameStore } from '../store/gameStore';
import { ResourceBar } from './ResourceBar';

export function TopBar() {
  const view = useGameStore((s) => s.view);
  const openSystem = useGameStore((s) => s.openSystem);
  const openPlanet = useGameStore((s) => s.openPlanet);
  const startPlanetId = useGameStore((s) => s.game?.startPlanetId);
  const endTurn = useGameStore((s) => s.endTurn);
  const saveNow = useGameStore((s) => s.saveNow);
  const continueGame = useGameStore((s) => s.continueGame);
  const backToMenu = useGameStore((s) => s.backToMenu);
  const saveStatus = useGameStore((s) => s.saveStatus);

  return (
    <div className="top-bar">
      <ResourceBar />
      <div className="top-actions">
        {view === 'planet' ? (
          <button onClick={openSystem}>System view</button>
        ) : (
          <button onClick={() => startPlanetId && openPlanet(startPlanetId)}>Colony planet</button>
        )}
        <button onClick={() => void saveNow()}>Save</button>
        <button onClick={() => void continueGame()}>Load</button>
        <button onClick={backToMenu}>Menu</button>
        <span className={`save-status ${saveStatus}`}>
          {saveStatus === 'saving'
            ? 'Saving…'
            : saveStatus === 'saved'
              ? 'Saved'
              : saveStatus === 'error'
                ? 'Save failed'
                : ''}
        </span>
        <button className="end-turn" onClick={endTurn}>
          End turn
        </button>
      </div>
    </div>
  );
}
