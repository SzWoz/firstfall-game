import { formatYear } from '@firstfall/sim/queries';
import { useEffect, useRef, useState } from 'react';
import { useGameStore } from '../store/gameStore';
import { BattlePanel, BattlesList } from './BattlePanel';
import { BuildDock } from './DistrictPicker';
import { SiteView } from './SiteView';
import { EndTurn } from './EndTurn';
import { Icon } from './icons';
import { LogPanel } from './LogPanel';
import { SelectionPanel } from './SelectionPanel';
import { TopBar } from './TopBar';
import { TurnReport } from './TurnReport';

function MessageToast() {
  const message = useGameStore((s) => s.message);
  const clear = useGameStore((s) => s.clearMessage);
  if (!message) return null;
  return (
    <div key={message.text} className={`toast ${message.kind}`} onClick={clear}>
      <Icon id={message.kind === 'error' ? 'shield' : 'log'} size={16} />
      {message.text}
    </div>
  );
}

/** A band sweeping across the screen with the new date whenever the turn advances. */
function TurnBanner() {
  const turn = useGameStore((s) => s.game?.turn);
  const last = useRef(turn);
  const [shown, setShown] = useState<number | null>(null);
  useEffect(() => {
    if (turn === undefined) return;
    const prev = last.current;
    last.current = turn;
    if (prev === undefined || turn <= prev) return;
    setShown(turn);
    const timer = window.setTimeout(() => setShown(null), 2300);
    return () => window.clearTimeout(timer);
  }, [turn]);
  if (shown === null) return null;
  return (
    <div key={shown} className="turn-banner">
      <small>A new cycle begins</small>
      <strong>{formatYear(shown)}</strong>
    </div>
  );
}

function MilestoneBanner() {
  const reached = useGameStore((s) => s.game?.milestones.firstNestDestroyed ?? false);
  const [dismissed, setDismissed] = useState(false);
  if (!reached || dismissed) return null;
  return (
    <div className="panel gold milestone" onClick={() => setDismissed(true)}>
      <div className="milestone-rays" />
      <div className="panel-body">
        <span className="milestone-kicker">Milestone reached</span>
        <span className="milestone-title">First alien nest destroyed</span>
        <span className="hint">Click to continue</span>
      </div>
    </div>
  );
}

export function HUD() {
  const view = useGameStore((s) => s.view);
  const inDistrict = useGameStore((s) => s.siteView !== null);
  return (
    <div className="hud">
      <TopBar />
      {view !== 'battle' && <LogPanel />}
      {view === 'planet' && (inDistrict ? <SiteView /> : <SelectionPanel />)}
      {view === 'battle' && <BattlePanel />}
      {view === 'planet' && !inDistrict && <BattlesList />}
      {view === 'system' && (
        <div className="view-hint">
          <Icon id="planet" size={16} />
          Click your colony planet to return to the surface.
        </div>
      )}
      <EndTurn>{view === 'planet' && !inDistrict && <BuildDock />}</EndTurn>
      <TurnBanner />
      {view !== 'battle' && <TurnReport />}
      <MessageToast />
      <MilestoneBanner />
    </div>
  );
}
