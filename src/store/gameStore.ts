import { create } from 'zustand';
import { applyCommand, type Command } from '../sim/commands';
import { areNeighbors, hexEquals, hexKey, type HexCoord } from '../sim/hex';
import { reachableTiles } from '../sim/movement';
import { createNewGame } from '../sim/newGame';
import { getMap, unitAt } from '../sim/queries';
import { endTurn as simEndTurn } from '../sim/turn';
import type { DistrictId, GameState } from '../sim/types';
import { loadGame, saveGame } from './persistence';

export type View = 'menu' | 'system' | 'planet';

export type Selection = { kind: 'tile'; at: HexCoord } | { kind: 'unit'; unitId: string } | null;

interface GameStore {
  game: GameState | null;
  view: View;
  activePlanetId: string | null;
  selection: Selection;
  buildMode: DistrictId | null;
  message: { text: string; kind: 'error' | 'info' } | null;
  saveStatus: 'idle' | 'saving' | 'saved' | 'error';

  newGame: (seed: string) => void;
  continueGame: () => Promise<boolean>;
  saveNow: () => Promise<void>;
  dispatch: (cmd: Command) => boolean;
  endTurn: () => void;
  openPlanet: (planetId: string) => void;
  openSystem: () => void;
  backToMenu: () => void;
  setBuildMode: (d: DistrictId | null) => void;
  clickTile: (at: HexCoord) => void;
  clearSelection: () => void;
  showMessage: (text: string, kind?: 'error' | 'info') => void;
  clearMessage: () => void;
}

export const useGameStore = create<GameStore>((set, get) => {
  const persist = async (state: GameState) => {
    set({ saveStatus: 'saving' });
    try {
      await saveGame(state);
      set({ saveStatus: 'saved' });
    } catch (err) {
      console.error('Save failed', err);
      set({ saveStatus: 'error' });
    }
  };

  return {
    game: null,
    view: 'menu',
    activePlanetId: null,
    selection: null,
    buildMode: null,
    message: null,
    saveStatus: 'idle',

    newGame: (seed) => {
      const game = createNewGame(seed.trim() || 'firstfall');
      set({
        game,
        view: 'planet',
        activePlanetId: game.startPlanetId,
        selection: null,
        buildMode: null,
        message: null,
      });
      void persist(game);
    },

    continueGame: async () => {
      const game = await loadGame();
      if (!game) {
        get().showMessage('No saved game found.');
        return false;
      }
      set({
        game,
        view: 'planet',
        activePlanetId: game.startPlanetId,
        selection: null,
        buildMode: null,
        message: null,
      });
      return true;
    },

    saveNow: async () => {
      const { game } = get();
      if (game) await persist(game);
    },

    dispatch: (cmd) => {
      const { game } = get();
      if (!game) return false;
      const result = applyCommand(game, cmd);
      if (!result.ok) {
        get().showMessage(result.error);
        return false;
      }
      set({ game: result.state, message: null });
      return true;
    },

    endTurn: () => {
      const { game, selection } = get();
      if (!game) return;
      const next = simEndTurn(game);
      // Drop selection of units that died during the fauna phase.
      const keep = selection?.kind === 'unit' ? Boolean(next.units[selection.unitId]) : true;
      set({ game: next, selection: keep ? selection : null, message: null });
      void persist(next);
    },

    openPlanet: (planetId) => {
      const { game } = get();
      const planet = game?.system.planets.find((p) => p.id === planetId);
      if (!planet?.playable || !planet.map) {
        get().showMessage(`${planet?.name ?? 'This planet'} is beyond reach for now.`, 'info');
        return;
      }
      set({ view: 'planet', activePlanetId: planetId, selection: null, buildMode: null });
    },

    openSystem: () => set({ view: 'system', selection: null, buildMode: null }),
    backToMenu: () => set({ view: 'menu', selection: null, buildMode: null }),

    setBuildMode: (d) => set({ buildMode: d, selection: d ? null : get().selection }),

    /**
     * Context-sensitive tile click:
     * build mode -> build; selected own unit -> attack adjacent hostile / move to reachable tile;
     * otherwise select the unit or tile under the cursor.
     */
    clickTile: (at) => {
      const { game, activePlanetId, buildMode, selection, dispatch } = get();
      if (!game || !activePlanetId) return;
      if (buildMode) {
        if (
          dispatch({ type: 'buildDistrict', planetId: activePlanetId, at, district: buildMode })
        ) {
          set({ buildMode: null, selection: { kind: 'tile', at } });
        }
        return;
      }
      const occupant = unitAt(game, activePlanetId, at);
      if (selection?.kind === 'unit') {
        const unit = game.units[selection.unitId];
        if (unit && unit.owner === 'player' && !hexEquals(unit.pos, at)) {
          const tile = getMap(game, activePlanetId)?.tiles[hexKey(at)];
          const hostile = (occupant && occupant.owner !== 'player') || Boolean(tile?.nest);
          if (hostile && areNeighbors(unit.pos, at)) {
            dispatch({ type: 'attack', unitId: unit.id, target: at });
            if (!get().game?.units[unit.id]) set({ selection: null });
            return;
          }
          if (!occupant && reachableTiles(game, unit)[hexKey(at)] !== undefined) {
            dispatch({ type: 'moveUnit', unitId: unit.id, to: at });
            return;
          }
        }
      }
      set({
        selection: occupant ? { kind: 'unit', unitId: occupant.id } : { kind: 'tile', at },
        message: null,
      });
    },

    clearSelection: () => set({ selection: null, buildMode: null }),
    showMessage: (text, kind = 'error') => set({ message: { text, kind } }),
    clearMessage: () => set({ message: null }),
  };
});

// Dev-only handle for debugging in the browser console: window.__firstfall.getState()
if (import.meta.env.DEV) {
  (window as unknown as { __firstfall: typeof useGameStore }).__firstfall = useGameStore;
}
