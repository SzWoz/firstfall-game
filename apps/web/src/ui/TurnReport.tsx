import { BUILDINGS } from '@firstfall/sim/data/buildings';
import { DISTRICTS } from '@firstfall/sim/data/districts';
import { UNITS } from '@firstfall/sim/data/units';
import { cityLevel, districtLevel } from '@firstfall/sim/queries';
import type { GameState } from '@firstfall/sim/types';
import { useEffect, useRef, useState } from 'react';
import { useGameStore } from '../store/gameStore';
import { Icon } from './icons';

interface ReportItem {
  text: string;
  kind: 'build' | 'grow' | 'warn';
}

/** How long the turn report stays up (ms). */
const SHOW_MS = 6000;
const MAX_ITEMS = 5;

/**
 * What finished or grew between two states of the game (read-only diff of what the player
 * sees: buildings, districts, levels, trained units, population).
 */
function diffTurn(prev: GameState, next: GameState): ReportItem[] {
  const out: ReportItem[] = [];
  for (const city of next.cities) {
    const old = prev.cities.find((c) => c.id === city.id);
    if (!old) continue;
    for (const b of city.buildings)
      if (!old.buildings.includes(b))
        out.push({ text: `${BUILDINGS[b].name} completed in ${city.name}`, kind: 'build' });
    if (cityLevel(city) > cityLevel(old))
      out.push({
        text: `${city.name} reached level ${cityLevel(city)}: the border expands`,
        kind: 'grow',
      });
    else if (city.pop > old.pop)
      out.push({ text: `${city.name} grew to ${city.pop} pop`, kind: 'grow' });
    else if (city.pop < old.pop)
      out.push({ text: `${city.name} is starving: ${city.pop} pop`, kind: 'warn' });
  }
  for (const planet of next.system.planets) {
    const before = prev.system.planets.find((p) => p.id === planet.id)?.map;
    if (!planet.map || !before) continue;
    for (const tile of planet.map.tiles) {
      if (!tile.district) continue;
      const old = before.tiles[tile.cell];
      const name = DISTRICTS[tile.district].name;
      if (!old?.district) {
        out.push({ text: `${name} district completed`, kind: 'build' });
        continue;
      }
      if (districtLevel(tile) > districtLevel(old))
        out.push({ text: `${name} raised to level ${districtLevel(tile)}`, kind: 'grow' });
      for (const b of tile.buildings ?? [])
        if (!(old.buildings ?? []).includes(b))
          out.push({ text: `${BUILDINGS[b].name} completed in the ${name}`, kind: 'build' });
    }
  }
  for (const unit of Object.values(next.units))
    if (unit.owner === 'player' && !prev.units[unit.id])
      out.push({ text: `${UNITS[unit.type].name} trained`, kind: 'build' });
  return out;
}

/** A short list of what completed or grew in the turn that just ended. */
export function TurnReport() {
  const game = useGameStore((s) => s.game);
  const last = useRef<GameState | null>(null);
  const [items, setItems] = useState<{ turn: number; list: ReportItem[] } | null>(null);
  useEffect(() => {
    const prev = last.current;
    last.current = game;
    // Only a turn that advanced by one (not a reload or a new game).
    if (!game || !prev || game.turn !== prev.turn + 1 || game.seed !== prev.seed) return;
    const list = diffTurn(prev, game);
    if (list.length === 0) return;
    setItems({ turn: game.turn, list });
  }, [game]);
  useEffect(() => {
    if (!items) return;
    const timer = window.setTimeout(() => setItems(null), SHOW_MS);
    return () => window.clearTimeout(timer);
  }, [items]);
  if (!items) return null;
  const extra = items.list.length - MAX_ITEMS;
  return (
    <div key={items.turn} className="turn-report" onClick={() => setItems(null)}>
      {items.list.slice(0, MAX_ITEMS).map((it, i) => (
        <div
          key={i}
          className={`turn-report-item ${it.kind}`}
          style={{ animationDelay: `${0.6 + i * 0.12}s` }}
        >
          <Icon id={it.kind === 'warn' ? 'shield' : 'log'} size={14} />
          {it.text}
        </div>
      ))}
      {extra > 0 && <div className="turn-report-item more">+{extra} more in the log</div>}
    </div>
  );
}
