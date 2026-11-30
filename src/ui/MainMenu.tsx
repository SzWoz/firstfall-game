import { useEffect, useState } from 'react';
import { hasSave } from '../store/persistence';
import { useGameStore } from '../store/gameStore';

function randomSeed(): string {
  // UI-only randomness is fine; the simulation itself is seeded from this string.
  return Math.floor(Math.random() * 1e9).toString(36);
}

export function MainMenu() {
  const newGame = useGameStore((s) => s.newGame);
  const continueGame = useGameStore((s) => s.continueGame);
  const message = useGameStore((s) => s.message);
  const [seed, setSeed] = useState(randomSeed);
  const [saveExists, setSaveExists] = useState(false);

  useEffect(() => {
    hasSave()
      .then(setSaveExists)
      .catch(() => setSaveExists(false));
  }, []);

  return (
    <div className="main-menu">
      <h1>Firstfall</h1>
      <p className="tagline">A lone colony on a hostile world.</p>
      <button className="primary" disabled={!saveExists} onClick={() => void continueGame()}>
        Continue
      </button>
      <form
        className="new-game"
        onSubmit={(e) => {
          e.preventDefault();
          newGame(seed);
        }}
      >
        <label>
          Seed <input value={seed} onChange={(e) => setSeed(e.target.value)} />
        </label>
        <button type="button" onClick={() => setSeed(randomSeed())}>
          🎲
        </button>
        <button type="submit" className="primary">
          New game
        </button>
      </form>
      {message && <div className="toast error">{message.text}</div>}
    </div>
  );
}
