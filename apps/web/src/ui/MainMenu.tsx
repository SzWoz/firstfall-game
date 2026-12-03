import { SIM_VERSION } from '@firstfall/sim/actions';
import { formatYear } from '@firstfall/sim/queries';
import { useEffect, useState, type ReactNode } from 'react';
import { useGameStore } from '../store/gameStore';
import { hasSave } from '../store/persistence';
import { Icon, type IconId } from './icons';
import { Logo } from './Logo';
import { Starfield } from './Starfield';

function Card({
  title,
  icon,
  extra,
  children,
  className = '',
}: {
  title: string;
  icon: IconId;
  extra?: ReactNode;
  children: ReactNode;
  className?: string;
}) {
  return (
    <div className={`panel menu-card ${className}`}>
      <div className="panel-header">
        <Icon id={icon} />
        {title}
        <span className="spacer" />
        {extra}
      </div>
      <div className="panel-body">{children}</div>
    </div>
  );
}

function SeedInput({ seed, setSeed }: { seed: string; setSeed: (s: string) => void }) {
  return (
    <div className="seed-row">
      <input value={seed} onChange={(e) => setSeed(e.target.value)} aria-label="Seed" />
      <button
        type="button"
        className="icon-btn"
        onClick={() => setSeed(randomSeed())}
        title="Random seed"
      >
        <Icon id="dice" />
      </button>
    </div>
  );
}

function randomSeed(): string {
  // UI-only randomness is fine; the simulation itself is seeded from this string.
  return Math.floor(Math.random() * 1e9).toString(36);
}

function AuthPanel() {
  const signIn = useGameStore((s) => s.signIn);
  const signUp = useGameStore((s) => s.signUp);
  const [mode, setMode] = useState<'signIn' | 'signUp'>('signIn');
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);

  return (
    <Card title="Command uplink" icon="user" className="auth-form">
      <form
        className="panel-body"
        style={{ padding: 0 }}
        onSubmit={async (e) => {
          e.preventDefault();
          setBusy(true);
          if (mode === 'signIn') await signIn(email, password);
          else await signUp(name || email.split('@')[0] || 'Commander', email, password);
          setBusy(false);
        }}
      >
        <div className="auth-tabs">
          <button
            type="button"
            className={mode === 'signIn' ? 'on' : ''}
            onClick={() => setMode('signIn')}
          >
            Sign in
          </button>
          <button
            type="button"
            className={mode === 'signUp' ? 'on' : ''}
            onClick={() => setMode('signUp')}
          >
            Create account
          </button>
        </div>
        {mode === 'signUp' && (
          <input
            placeholder="Commander name"
            value={name}
            onChange={(e) => setName(e.target.value)}
          />
        )}
        <input
          type="email"
          placeholder="Email"
          autoComplete="email"
          required
          value={email}
          onChange={(e) => setEmail(e.target.value)}
        />
        <input
          type="password"
          placeholder="Password (min. 8 characters)"
          autoComplete={mode === 'signIn' ? 'current-password' : 'new-password'}
          required
          minLength={8}
          value={password}
          onChange={(e) => setPassword(e.target.value)}
        />
        <button type="submit" className="primary" disabled={busy}>
          {busy ? 'Connecting…' : mode === 'signIn' ? 'Sign in' : 'Create account'}
        </button>
      </form>
    </Card>
  );
}

function RemoteGamesPanel() {
  const user = useGameStore((s) => s.user);
  const games = useGameStore((s) => s.remoteGames);
  const signOut = useGameStore((s) => s.signOut);
  const openRemoteGame = useGameStore((s) => s.openRemoteGame);
  const deleteRemoteGame = useGameStore((s) => s.deleteRemoteGame);
  const createRemoteGame = useGameStore((s) => s.createRemoteGame);
  const [seed, setSeed] = useState(randomSeed);
  const [name, setName] = useState('');

  return (
    <Card
      title="Your colonies"
      icon="planet"
      extra={
        <span className="who">
          {user?.name}
          <button className="link" onClick={() => void signOut()}>
            Sign out
          </button>
        </span>
      }
    >
      {games === null ? (
        <div className="connecting">
          <span className="spinner" /> Loading colonies…
        </div>
      ) : games.length === 0 ? (
        <div className="hint">No colonies yet. Found your first one below.</div>
      ) : (
        <ul className="game-list">
          {games.map((g, i) => (
            <li key={g.id} style={{ animationDelay: `${0.3 + i * 0.05}s` }}>
              <button className="game-open" onClick={() => void openRemoteGame(g.id)}>
                <span className="game-turn">{formatYear(g.turn)}</span>
                <span className="game-meta">
                  <span className="game-name">{g.name}</span>
                  <span className="hint">
                    seed {g.seed} · {new Date(g.updatedAt).toLocaleString()}
                  </span>
                </span>
              </button>
              <button
                className="danger"
                title="Delete game"
                onClick={() => {
                  if (window.confirm(`Delete "${g.name}"? This cannot be undone.`))
                    void deleteRemoteGame(g.id);
                }}
              >
                <Icon id="trash" size={16} />
              </button>
            </li>
          ))}
        </ul>
      )}
      <div className="section-label">Found a new colony</div>
      <form
        className="panel-body"
        style={{ padding: 0 }}
        onSubmit={(e) => {
          e.preventDefault();
          void createRemoteGame(name, seed);
        }}
      >
        <input placeholder="Colony name" value={name} onChange={(e) => setName(e.target.value)} />
        <SeedInput seed={seed} setSeed={setSeed} />
        <button type="submit" className="primary">
          <Icon id="play" size={16} /> Launch colony
        </button>
      </form>
    </Card>
  );
}

function LocalPanel() {
  const newLocalGame = useGameStore((s) => s.newLocalGame);
  const continueLocalGame = useGameStore((s) => s.continueLocalGame);
  const [seed, setSeed] = useState(randomSeed);
  const [saveExists, setSaveExists] = useState(false);

  useEffect(() => {
    hasSave()
      .then(setSaveExists)
      .catch(() => setSaveExists(false));
  }, []);

  return (
    <Card title="Guest command" icon="play">
      <div className="hint">Saved in this browser only.</div>
      <form
        className="panel-body"
        style={{ padding: 0 }}
        onSubmit={(e) => {
          e.preventDefault();
          newLocalGame(seed);
        }}
      >
        <SeedInput seed={seed} setSeed={setSeed} />
        <div className="menu-actions">
          <button type="button" disabled={!saveExists} onClick={() => void continueLocalGame()}>
            <Icon id="load" size={16} /> Continue
          </button>
          <button type="submit" className={saveExists ? '' : 'primary'}>
            <Icon id="play" size={16} /> New game
          </button>
        </div>
      </form>
    </Card>
  );
}

export function MainMenu() {
  const authStatus = useGameStore((s) => s.authStatus);
  const checkSession = useGameStore((s) => s.checkSession);
  const message = useGameStore((s) => s.message);
  const clearMessage = useGameStore((s) => s.clearMessage);

  useEffect(() => {
    if (authStatus === 'unknown') void checkSession();
  }, [authStatus, checkSession]);

  return (
    <div className="main-menu">
      <div className="menu-nebula" />
      <Starfield />
      <div className="menu-moon" />
      <div className="menu-planet">
        <div className="menu-planet-surface" />
        <div className="menu-planet-clouds" />
      </div>
      <div className="menu-planet-rim" />
      <div className="menu-column">
        <Logo size={84} row tagline="A lone colony on a hostile world" />
        {message ? (
          <div className={`menu-message ${message.kind}`} onClick={clearMessage}>
            {message.text}
          </div>
        ) : (
          <span />
        )}
        {authStatus === 'unknown' && (
          <div className="panel menu-card">
            <div className="panel-body connecting">
              <span className="spinner" /> Establishing uplink…
            </div>
          </div>
        )}
        {authStatus === 'signedIn' && <RemoteGamesPanel />}
        {authStatus === 'signedOut' && <AuthPanel />}
        {authStatus === 'unavailable' && (
          <Card title="Uplink offline" icon="cloud">
            <div className="hint">
              Server unavailable. Start it with <code>npm run backend:up</code>, or play as a guest.
            </div>
            <button onClick={() => void checkSession()}>Retry</button>
          </Card>
        )}
        <LocalPanel />
        <div className="menu-footer">Rules v{SIM_VERSION}</div>
      </div>
    </div>
  );
}
