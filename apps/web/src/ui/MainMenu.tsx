import { formatYear } from '@firstfall/sim/queries';
import { useEffect, useState } from 'react';
import { useGameStore } from '../store/gameStore';
import { hasSave } from '../store/persistence';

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
    <form
      className="menu-card auth-form"
      onSubmit={async (e) => {
        e.preventDefault();
        setBusy(true);
        if (mode === 'signIn') await signIn(email, password);
        else await signUp(name || email.split('@')[0] || 'Commander', email, password);
        setBusy(false);
      }}
    >
      <div className="menu-card-title">{mode === 'signIn' ? 'Sign in' : 'Create account'}</div>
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
        {mode === 'signIn' ? 'Sign in' : 'Create account'}
      </button>
      <button
        type="button"
        className="link"
        onClick={() => setMode(mode === 'signIn' ? 'signUp' : 'signIn')}
      >
        {mode === 'signIn' ? 'No account? Create one' : 'Have an account? Sign in'}
      </button>
    </form>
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
    <div className="menu-card">
      <div className="menu-card-title">
        Your colonies
        <span className="who">
          {user?.name} ·{' '}
          <button className="link" onClick={() => void signOut()}>
            Sign out
          </button>
        </span>
      </div>
      {games === null ? (
        <div className="hint">Loading…</div>
      ) : games.length === 0 ? (
        <div className="hint">No games yet.</div>
      ) : (
        <ul className="game-list">
          {games.map((g) => (
            <li key={g.id}>
              <button className="game-open" onClick={() => void openRemoteGame(g.id)}>
                <span className="game-name">{g.name}</span>
                <span className="hint">
                  {formatYear(g.turn)} · seed {g.seed} · {new Date(g.updatedAt).toLocaleString()}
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
                ✕
              </button>
            </li>
          ))}
        </ul>
      )}
      <form
        className="new-game"
        onSubmit={(e) => {
          e.preventDefault();
          void createRemoteGame(name, seed);
        }}
      >
        <input placeholder="Colony name" value={name} onChange={(e) => setName(e.target.value)} />
        <input value={seed} onChange={(e) => setSeed(e.target.value)} aria-label="Seed" />
        <button type="button" onClick={() => setSeed(randomSeed())} title="Random seed">
          🎲
        </button>
        <button type="submit" className="primary">
          New game
        </button>
      </form>
    </div>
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
    <div className="menu-card">
      <div className="menu-card-title">Play as guest (saved in this browser only)</div>
      <form
        className="new-game"
        onSubmit={(e) => {
          e.preventDefault();
          newLocalGame(seed);
        }}
      >
        <button type="button" disabled={!saveExists} onClick={() => void continueLocalGame()}>
          Continue
        </button>
        <input value={seed} onChange={(e) => setSeed(e.target.value)} aria-label="Seed" />
        <button type="button" onClick={() => setSeed(randomSeed())} title="Random seed">
          🎲
        </button>
        <button type="submit">New guest game</button>
      </form>
    </div>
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
      <h1>Firstfall</h1>
      <p className="tagline">A lone colony on a hostile world.</p>
      {message && (
        <div className={`toast ${message.kind}`} onClick={clearMessage}>
          {message.text}
        </div>
      )}
      {authStatus === 'unknown' && <div className="hint">Connecting…</div>}
      {authStatus === 'signedIn' && <RemoteGamesPanel />}
      {authStatus === 'signedOut' && <AuthPanel />}
      {authStatus === 'unavailable' && (
        <div className="menu-card">
          <div className="hint">
            Server unavailable. Start it with <code>npm run backend:up</code>, or play as a guest.
          </div>
          <button onClick={() => void checkSession()}>Retry</button>
        </div>
      )}
      <LocalPanel />
    </div>
  );
}
