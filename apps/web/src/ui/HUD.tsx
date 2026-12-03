import { useState } from 'react';
import { useGameStore } from '../store/gameStore';
import { BattlePanel, BattlesList } from './BattlePanel';
import { DistrictPicker } from './DistrictPicker';
import { DistrictView } from './DistrictView';
import { LogPanel } from './LogPanel';
import { SelectionPanel } from './SelectionPanel';
import { TopBar } from './TopBar';

function MessageToast() {
  const message = useGameStore((s) => s.message);
  const clear = useGameStore((s) => s.clearMessage);
  if (!message) return null;
  return (
    <div className={`toast ${message.kind}`} onClick={clear}>
      {message.text}
    </div>
  );
}

function MilestoneBanner() {
  const reached = useGameStore((s) => s.game?.milestones.firstNestDestroyed ?? false);
  const [dismissed, setDismissed] = useState(false);
  if (!reached || dismissed) return null;
  return (
    <div className="milestone" onClick={() => setDismissed(true)}>
      Milestone reached: first alien nest destroyed!
      <small>click to dismiss</small>
    </div>
  );
}

export function HUD() {
  const view = useGameStore((s) => s.view);
  const inDistrict = useGameStore((s) => s.districtView !== null);
  return (
    <div className="hud">
      <TopBar />
      <MessageToast />
      <MilestoneBanner />
      {view === 'planet' &&
        (inDistrict ? (
          <DistrictView />
        ) : (
          <>
            <SelectionPanel />
            <DistrictPicker />
          </>
        ))}
      {view === 'battle' && <BattlePanel />}
      {view === 'planet' && !inDistrict && <BattlesList />}
      {view === 'system' && (
        <div className="hint system-hint">Click your colony planet to return to the surface.</div>
      )}
      {view !== 'battle' && <LogPanel />}
    </div>
  );
}
