import { SIM_VERSION } from '@firstfall/sim/actions';
import { formatYear } from '@firstfall/sim/queries';
import { Canvas } from '@react-three/fiber';
import { Suspense, lazy, useEffect, useState, type ReactNode } from 'react';
import { useGameStore } from '../store/gameStore';
import { hasSave } from '../store/persistence';
import { Icon, type IconId } from './icons';
import { Logo } from './Logo';

const MenuScene = lazy(() =>
  import('../render/menu/MenuScene').then((m) => ({ default: m.MenuScene })),
);

type Section = 'new' | 'load' | 'account';

function randomSeed(): string {
  // UI-only randomness is fine; the simulation itself is seeded from this string.
  return Math.floor(Math.random() * 1e9).toString(36);
}

function relativeTime(iso: string): string {
  const s = (Date.now() - new Date(iso).getTime()) / 1000;
  if (s < 60) return 'just now';
  if (s < 3600) return `${Math.floor(s / 60)} min ago`;
  if (s < 86400) return `${Math.floor(s / 3600)} h ago`;
  return new Date(iso).toLocaleDateString();
}

function Pane({
  title,
  icon,
  extra,
  onClose,
  children,
}: {
  title: string;
  icon: IconId;
  extra?: ReactNode;
  onClose: () => void;
  children: ReactNode;
}) {
  return (
    <section className="panel menu-pane">
      <div className="panel-header">
        <Icon id={icon} />
        {title}
        <span className="spacer" />
        {extra}
        <button className="icon-btn ghost" title="Close" onClick={onClose}>
          <Icon id="close" size={16} />
        </button>
      </div>
      <div className="panel-body">{children}</div>
    </section>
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

function NewColonyPane({ onClose }: { onClose: () => void }) {
  const authStatus = useGameStore((s) => s.authStatus);
  const createRemoteGame = useGameStore((s) => s.createRemoteGame);
  const newLocalGame = useGameStore((s) => s.newLocalGame);
  const online = authStatus === 'signedIn';
  const [mode, setMode] = useState<'online' | 'guest'>(online ? 'online' : 'guest');
  const [seed, setSeed] = useState(randomSeed);
  const [name, setName] = useState('');
  const effective = online ? mode : 'guest';

  return (
    <Pane title="New colony" icon="planet" onClose={onClose}>
      <form
        className="pane-form"
        onSubmit={(e) => {
          e.preventDefault();
          if (effective === 'online') void createRemoteGame(name, seed);
          else newLocalGame(seed);
        }}
      >
        <div className="field-label">Expedition</div>
        <div className="mode-cards">
          <button
            type="button"
            className={`mode-card ${effective === 'online' ? 'on' : ''}`}
            disabled={!online}
            onClick={() => setMode('online')}
          >
            <Icon id="cloud" size={20} />
            <b>Online</b>
            <small>{online ? 'Saved on the server' : 'Sign in to play online'}</small>
          </button>
          <button
            type="button"
            className={`mode-card ${effective === 'guest' ? 'on' : ''}`}
            onClick={() => setMode('guest')}
          >
            <Icon id="user" size={20} />
            <b>Guest</b>
            <small>This browser only</small>
          </button>
        </div>
        {effective === 'online' && (
          <>
            <div className="field-label">Colony name</div>
            <input placeholder="Landfall" value={name} onChange={(e) => setName(e.target.value)} />
          </>
        )}
        <div className="field-label">World seed</div>
        <SeedInput seed={seed} setSeed={setSeed} />
        <button type="submit" className="primary launch">
          <Icon id="play" size={18} /> Launch colony
        </button>
      </form>
    </Pane>
  );
}

function LoadPane({ onClose, guestSave }: { onClose: () => void; guestSave: boolean }) {
  const authStatus = useGameStore((s) => s.authStatus);
  const games = useGameStore((s) => s.remoteGames);
  const openRemoteGame = useGameStore((s) => s.openRemoteGame);
  const deleteRemoteGame = useGameStore((s) => s.deleteRemoteGame);
  const continueLocalGame = useGameStore((s) => s.continueLocalGame);
  const online = authStatus === 'signedIn';

  return (
    <Pane title="Load colony" icon="load" onClose={onClose}>
      <ul className="game-list">
        {guestSave && (
          <li>
            <button className="game-open" onClick={() => void continueLocalGame()}>
              <span className="game-turn guest">
                <Icon id="user" size={16} />
              </span>
              <span className="game-meta">
                <span className="game-name">Guest colony</span>
                <span className="hint">Saved in this browser</span>
              </span>
            </button>
          </li>
        )}
        {online &&
          games?.map((g, i) => (
            <li key={g.id} style={{ animationDelay: `${0.05 + i * 0.04}s` }}>
              <button className="game-open" onClick={() => void openRemoteGame(g.id)}>
                <span className="game-turn">{formatYear(g.turn)}</span>
                <span className="game-meta">
                  <span className="game-name">{g.name}</span>
                  <span className="hint">
                    {relativeTime(g.updatedAt)} · seed {g.seed}
                  </span>
                </span>
              </button>
              <button
                className="danger"
                title="Delete colony"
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
      {online && games === null && (
        <div className="connecting">
          <span className="spinner" /> Loading colonies…
        </div>
      )}
      {!guestSave && (!online || games?.length === 0) && (
        <div className="hint">No saved colonies yet.</div>
      )}
      {!online && <div className="hint">Sign in to see your online colonies.</div>}
    </Pane>
  );
}

function AccountPane({ onClose }: { onClose: () => void }) {
  const authStatus = useGameStore((s) => s.authStatus);
  const user = useGameStore((s) => s.user);
  const signIn = useGameStore((s) => s.signIn);
  const signUp = useGameStore((s) => s.signUp);
  const signOut = useGameStore((s) => s.signOut);
  const checkSession = useGameStore((s) => s.checkSession);
  const [mode, setMode] = useState<'signIn' | 'signUp'>('signIn');
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);

  if (authStatus === 'signedIn')
    return (
      <Pane title="Commander" icon="user" onClose={onClose}>
        <div className="commander">
          <span className="commander-badge">
            <Icon id="user" size={26} />
          </span>
          <span>
            <b>{user?.name}</b>
            <span className="hint">{user?.email}</span>
          </span>
        </div>
        <button onClick={() => void signOut()}>Sign out</button>
      </Pane>
    );

  if (authStatus === 'unavailable' || authStatus === 'unknown')
    return (
      <Pane title="Uplink offline" icon="cloud" onClose={onClose}>
        <div className="hint">
          The server can't be reached. Start it with <code>npm run backend:up</code>, or play as a
          guest.
        </div>
        <button onClick={() => void checkSession()}>Retry</button>
      </Pane>
    );

  return (
    <Pane title="Commander" icon="user" onClose={onClose}>
      <form
        className="pane-form"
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
    </Pane>
  );
}

function NavItem({
  label,
  sub,
  icon,
  active,
  disabled,
  onClick,
  delay,
}: {
  label: string;
  sub?: string;
  icon: IconId;
  active?: boolean;
  disabled?: boolean;
  onClick: () => void;
  delay: number;
}) {
  return (
    <button
      className={`nav-item ${active ? 'on' : ''}`}
      disabled={disabled}
      onClick={onClick}
      style={{ animationDelay: `${delay}s` }}
    >
      <span className="nav-icon">
        <Icon id={icon} size={20} />
      </span>
      <span className="nav-text">
        <span className="nav-label">{label}</span>
        {sub && <span className="nav-sub">{sub}</span>}
      </span>
    </button>
  );
}

/**
 * `revealed`: false while the intro still plays on top (the menu waits to make its entrance);
 * `handoff`: true until the intro's emblem has landed on the menu's emblem.
 */
export function MainMenu({
  revealed = true,
  handoff = false,
}: {
  revealed?: boolean;
  handoff?: boolean;
}) {
  const authStatus = useGameStore((s) => s.authStatus);
  const checkSession = useGameStore((s) => s.checkSession);
  const user = useGameStore((s) => s.user);
  const games = useGameStore((s) => s.remoteGames);
  const message = useGameStore((s) => s.message);
  const clearMessage = useGameStore((s) => s.clearMessage);
  const openRemoteGame = useGameStore((s) => s.openRemoteGame);
  const continueLocalGame = useGameStore((s) => s.continueLocalGame);
  const [section, setSection] = useState<Section | null>(null);
  const [guestSave, setGuestSave] = useState(false);

  useEffect(() => {
    if (authStatus === 'unknown') void checkSession();
  }, [authStatus, checkSession]);
  useEffect(() => {
    hasSave()
      .then(setGuestSave)
      .catch(() => setGuestSave(false));
  }, []);

  const online = authStatus === 'signedIn';
  const latest = online ? games?.[0] : undefined;
  const canContinue = Boolean(latest) || guestSave;
  const toggle = (s: Section) => setSection((cur) => (cur === s ? null : s));
  const savedCount = (online ? (games?.length ?? 0) : 0) + (guestSave ? 1 : 0);

  return (
    <div className={`main-menu ${revealed ? 'revealed' : ''} ${handoff ? 'handoff' : ''}`}>
      <div className="menu-canvas">
        <Canvas dpr={[1, 1.25]} gl={{ antialias: true, powerPreference: 'high-performance' }}>
          <Suspense fallback={null}>
            <MenuScene revealed={revealed} />
          </Suspense>
        </Canvas>
      </div>
      <div className="menu-shade" />
      <div className="menu-layout">
        <aside className="menu-nav">
          <div data-intro-target>
            <Logo
              size={78}
              row
              animated={false}
              letterStart={0.25}
              tagline="A lone colony on a hostile world"
            />
          </div>
          <nav className="nav-list">
            <NavItem
              label="Continue"
              sub={
                latest
                  ? `${latest.name} · ${formatYear(latest.turn)}`
                  : guestSave
                    ? 'Guest colony'
                    : 'No colony yet'
              }
              icon="play"
              disabled={!canContinue}
              delay={0.15}
              onClick={() => (latest ? void openRemoteGame(latest.id) : void continueLocalGame())}
            />
            <NavItem
              label="New colony"
              sub="Land on an unknown world"
              icon="planet"
              active={section === 'new'}
              delay={0.22}
              onClick={() => toggle('new')}
            />
            <NavItem
              label="Load colony"
              sub={savedCount ? `${savedCount} saved` : 'Nothing saved yet'}
              icon="load"
              active={section === 'load'}
              delay={0.29}
              onClick={() => toggle('load')}
            />
            <NavItem
              label="Commander"
              sub={
                online
                  ? (user?.name ?? 'Signed in')
                  : authStatus === 'signedOut'
                    ? 'Sign in to play online'
                    : 'Server offline'
              }
              icon="user"
              active={section === 'account'}
              delay={0.36}
              onClick={() => toggle('account')}
            />
          </nav>
          <div className="menu-status">
            <span className={`status-dot ${authStatus}`} />
            {authStatus === 'unknown'
              ? 'Establishing uplink…'
              : online
                ? `Uplink online · ${user?.name ?? ''}`
                : authStatus === 'signedOut'
                  ? 'Uplink online · not signed in'
                  : 'Uplink offline · guest play only'}
            <span className="menu-version">Rules v{SIM_VERSION}</span>
          </div>
        </aside>
        <div className="menu-pane-slot">
          {message && (
            <div className={`menu-message ${message.kind}`} onClick={clearMessage}>
              {message.text}
            </div>
          )}
          {section === 'new' && <NewColonyPane key="new" onClose={() => setSection(null)} />}
          {section === 'load' && (
            <LoadPane key="load" guestSave={guestSave} onClose={() => setSection(null)} />
          )}
          {section === 'account' && <AccountPane key="account" onClose={() => setSection(null)} />}
        </div>
      </div>
    </div>
  );
}
