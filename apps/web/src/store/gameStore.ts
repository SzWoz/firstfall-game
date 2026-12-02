import type { GameSummary } from '@firstfall/protocol';
import { SIM_VERSION, applyAction, replay, type GameAction } from '@firstfall/sim/actions';
import type { Command } from '@firstfall/sim/commands';
import type { CellId } from '@firstfall/sim/grid';
import { reachableTiles } from '@firstfall/sim/movement';
import { createNewGame } from '@firstfall/sim/newGame';
import { getMap, neighborsOf, unitsAt } from '@firstfall/sim/queries';
import type { DistrictId, GameState } from '@firstfall/sim/types';
import { create } from 'zustand';
import { ApiRequestError, api, type SessionUser } from '../api/client';
import { loadGame, saveGame } from './persistence';

export type View = 'menu' | 'system' | 'planet';

/** The district the player has zoomed into to manage its building slots. */
export type DistrictView = { at: CellId; slot: number | null } | null;

/**
 * A selected tile, or the army on a tile: `unitIds` is the part of it that acts (all of it by
 * default; picking a subset in the panel splits it off when it moves).
 */
export type Selection =
  { kind: 'tile'; at: CellId } | { kind: 'army'; at: CellId; unitIds: string[] } | null;

/**
 * local: guest game saved to IndexedDB.
 * remote: server-authoritative game. `confirmed`/`confirmedSeq` are the last state the server
 * acknowledged; `pending` are actions applied optimistically but not yet acknowledged.
 * The displayed `game` is always replay(confirmed, pending).
 */
export type Session =
  | { mode: 'local' }
  | {
      mode: 'remote';
      gameId: string;
      name: string;
      confirmed: GameState;
      confirmedSeq: number;
      pending: GameAction[];
      inFlight: number;
    };

export type AuthStatus = 'unknown' | 'signedOut' | 'signedIn' | 'unavailable';
export type SyncStatus = 'idle' | 'saving' | 'saved' | 'offline' | 'error';

interface GameStore {
  game: GameState | null;
  session: Session | null;
  view: View;
  activePlanetId: string | null;
  selection: Selection;
  buildMode: DistrictId | null;
  districtView: DistrictView;
  message: { text: string; kind: 'error' | 'info' } | null;
  syncStatus: SyncStatus;

  user: SessionUser | null;
  authStatus: AuthStatus;
  remoteGames: GameSummary[] | null;

  // auth & server games
  checkSession: () => Promise<void>;
  signIn: (email: string, password: string) => Promise<boolean>;
  signUp: (name: string, email: string, password: string) => Promise<boolean>;
  signOut: () => Promise<void>;
  refreshGames: () => Promise<void>;
  createRemoteGame: (name: string, seed: string) => Promise<void>;
  openRemoteGame: (id: string) => Promise<void>;
  deleteRemoteGame: (id: string) => Promise<void>;

  // guest games
  newLocalGame: (seed: string) => void;
  continueLocalGame: () => Promise<boolean>;
  saveLocalNow: () => Promise<void>;

  // gameplay
  act: (action: GameAction) => boolean;
  dispatch: (cmd: Command) => boolean;
  endTurn: () => void;
  openPlanet: (planetId: string) => void;
  openSystem: () => void;
  backToMenu: () => void;
  setBuildMode: (d: DistrictId | null) => void;
  openDistrict: (at: CellId) => void;
  selectSlot: (slot: number | null) => void;
  closeDistrict: () => void;
  clickTile: (at: CellId) => void;
  /** Adds or removes a unit of the selected army from the acting group. */
  toggleArmyUnit: (unitId: string) => void;
  clearSelection: () => void;
  showMessage: (text: string, kind?: 'error' | 'info') => void;
  clearMessage: () => void;
}

const RETRY_MS = 3000;

function errorText(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}

export const useGameStore = create<GameStore>((set, get) => {
  /** Replaces the displayed state, dropping a selected unit that no longer exists. */
  const showState = (game: GameState) => {
    const { selection } = get();
    if (selection?.kind !== 'army') {
      set({ game, selection });
      return;
    }
    // Follow the selected units (they may have moved); drop the ones that died.
    const alive = selection.unitIds.map((id) => game.units[id]).filter((u) => u !== undefined);
    const first = alive[0];
    const unitIds = alive.filter((u) => u.pos === first?.pos).map((u) => u.id);
    set({
      game,
      selection: first ? { kind: 'army', at: first.pos, unitIds } : null,
    });
  };

  const enterGame = (game: GameState, session: Session) => {
    set({
      game,
      session,
      view: 'planet',
      activePlanetId: game.startPlanetId,
      selection: null,
      buildMode: null,
      districtView: null,
      message: null,
      syncStatus: session.mode === 'remote' ? 'saved' : 'idle',
    });
  };

  const persistLocal = async (state: GameState) => {
    set({ syncStatus: 'saving' });
    try {
      await saveGame(state);
      set({ syncStatus: 'saved' });
    } catch (err) {
      console.error('Local save failed', err);
      set({ syncStatus: 'error' });
    }
  };

  const remoteSession = () => {
    const s = get().session;
    return s?.mode === 'remote' ? s : null;
  };

  /** Server refused our actions (conflict or rejection): adopt the server's state. */
  const resyncFromServer = async (gameId: string, reason: string) => {
    try {
      const detail = await api.getGame(gameId);
      const s = remoteSession();
      if (!s || s.gameId !== gameId) return;
      set({
        session: {
          ...s,
          confirmed: detail.state,
          confirmedSeq: detail.game.seq,
          pending: [],
          inFlight: 0,
        },
        syncStatus: 'saved',
      });
      showState(detail.state);
      get().showMessage(`${reason} Game reloaded from the server.`);
    } catch (err) {
      set({ syncStatus: 'error' });
      get().showMessage(`Could not reload the game: ${errorText(err)}`);
    }
  };

  /** Sends pending actions one batch at a time. Safe to call repeatedly. */
  const flush = async (): Promise<void> => {
    const s = remoteSession();
    if (!s || s.inFlight > 0 || s.pending.length === 0) return;
    const batch = s.pending.slice();
    set({ session: { ...s, inFlight: batch.length }, syncStatus: 'saving' });
    try {
      const res = await api.postActions(s.gameId, { expectedSeq: s.confirmedSeq, actions: batch });
      const cur = remoteSession();
      if (!cur || cur.gameId !== s.gameId) return;
      const remaining = cur.pending.slice(batch.length);
      const predicted = replay(res.state, remaining);
      set({
        session: {
          ...cur,
          confirmed: res.state,
          confirmedSeq: res.seq,
          pending: predicted.ok ? remaining : [],
          inFlight: 0,
        },
        syncStatus: remaining.length > 0 ? 'saving' : 'saved',
      });
      // Server wins: the display is rebuilt from its state (identical unless rules diverged).
      showState(predicted.state);
      if (remaining.length > 0) void flush();
    } catch (err) {
      const cur = remoteSession();
      if (!cur || cur.gameId !== s.gameId) return;
      set({ session: { ...cur, inFlight: 0 } });
      if (err instanceof ApiRequestError && !err.isNetworkError) {
        void resyncFromServer(s.gameId, err.message);
      } else {
        set({ syncStatus: 'offline' });
        setTimeout(() => void flush(), RETRY_MS);
      }
    }
  };

  return {
    game: null,
    session: null,
    view: 'menu',
    activePlanetId: null,
    selection: null,
    buildMode: null,
    districtView: null,
    message: null,
    syncStatus: 'idle',
    user: null,
    authStatus: 'unknown',
    remoteGames: null,

    checkSession: async () => {
      try {
        const user = await api.me();
        set({ user, authStatus: 'signedIn' });
        await get().refreshGames();
      } catch (err) {
        const unavailable = err instanceof ApiRequestError && err.isNetworkError;
        set({
          user: null,
          authStatus: unavailable ? 'unavailable' : 'signedOut',
          remoteGames: null,
        });
      }
    },

    signIn: async (email, password) => {
      try {
        await api.signIn(email, password);
        await get().checkSession();
        return true;
      } catch (err) {
        get().showMessage(errorText(err));
        return false;
      }
    },

    signUp: async (name, email, password) => {
      try {
        await api.signUp(name, email, password);
        await get().checkSession();
        return true;
      } catch (err) {
        get().showMessage(errorText(err));
        return false;
      }
    },

    signOut: async () => {
      try {
        await api.signOut();
      } finally {
        const leavingRemote = get().session?.mode === 'remote';
        set({ user: null, authStatus: 'signedOut', remoteGames: null });
        if (leavingRemote) set({ game: null, session: null, view: 'menu' });
      }
    },

    refreshGames: async () => {
      try {
        set({ remoteGames: await api.listGames() });
      } catch (err) {
        get().showMessage(`Could not load your games: ${errorText(err)}`);
      }
    },

    createRemoteGame: async (name, seed) => {
      try {
        const detail = await api.createGame({
          name: name.trim() || undefined,
          seed: seed.trim() || undefined,
        });
        enterGame(detail.state, {
          mode: 'remote',
          gameId: detail.game.id,
          name: detail.game.name,
          confirmed: detail.state,
          confirmedSeq: detail.game.seq,
          pending: [],
          inFlight: 0,
        });
      } catch (err) {
        get().showMessage(`Could not create the game: ${errorText(err)}`);
      }
    },

    openRemoteGame: async (id) => {
      try {
        const detail = await api.getGame(id);
        if (detail.game.simVersion !== SIM_VERSION) {
          // Its state is in an older shape and the server won't take actions for it anymore.
          get().showMessage(
            `"${detail.game.name}" was created with rules v${detail.game.simVersion} and can't be continued (current: v${SIM_VERSION}).`,
          );
          return;
        }
        enterGame(detail.state, {
          mode: 'remote',
          gameId: id,
          name: detail.game.name,
          confirmed: detail.state,
          confirmedSeq: detail.game.seq,
          pending: [],
          inFlight: 0,
        });
      } catch (err) {
        get().showMessage(`Could not open the game: ${errorText(err)}`);
      }
    },

    deleteRemoteGame: async (id) => {
      try {
        await api.deleteGame(id);
        await get().refreshGames();
      } catch (err) {
        get().showMessage(`Could not delete the game: ${errorText(err)}`);
      }
    },

    newLocalGame: (seed) => {
      const game = createNewGame(seed.trim() || 'firstfall');
      enterGame(game, { mode: 'local' });
      void persistLocal(game);
    },

    continueLocalGame: async () => {
      const game = await loadGame();
      if (!game) {
        get().showMessage('No local save found.');
        return false;
      }
      enterGame(game, { mode: 'local' });
      return true;
    },

    saveLocalNow: async () => {
      const { game, session } = get();
      if (game && session?.mode === 'local') await persistLocal(game);
    },

    act: (action) => {
      const { game, session } = get();
      if (!game || !session) return false;
      const result = applyAction(game, action);
      if (!result.ok) {
        get().showMessage(result.error);
        return false;
      }
      set({ message: null });
      showState(result.state);
      if (session.mode === 'local') {
        if (action.type === 'endTurn') void persistLocal(result.state);
      } else {
        set({ session: { ...session, pending: [...session.pending, action] } });
        void flush();
      }
      return true;
    },

    dispatch: (cmd) => get().act(cmd),
    endTurn: () => void get().act({ type: 'endTurn' }),

    openPlanet: (planetId) => {
      const { game } = get();
      const planet = game?.system.planets.find((p) => p.id === planetId);
      if (!planet?.playable || !planet.map) {
        get().showMessage(`${planet?.name ?? 'This planet'} is beyond reach for now.`, 'info');
        return;
      }
      set({
        view: 'planet',
        activePlanetId: planetId,
        selection: null,
        buildMode: null,
        districtView: null,
      });
    },

    openSystem: () => set({ view: 'system', selection: null, buildMode: null, districtView: null }),
    backToMenu: () => {
      set({ view: 'menu', selection: null, buildMode: null, districtView: null });
      if (get().authStatus === 'signedIn') void get().refreshGames();
    },

    setBuildMode: (d) =>
      set({
        buildMode: d,
        selection: d ? null : get().selection,
        districtView: d ? null : get().districtView,
      }),

    openDistrict: (at) =>
      set({
        districtView: { at, slot: null },
        selection: { kind: 'tile', at },
        buildMode: null,
        message: null,
      }),
    selectSlot: (slot) => {
      const dv = get().districtView;
      if (dv) set({ districtView: { ...dv, slot } });
    },
    closeDistrict: () => set({ districtView: null }),

    /**
     * Context-sensitive tile click:
     * build mode -> build; selected own unit -> attack adjacent hostile / move to reachable tile;
     * otherwise select the unit or tile under the cursor.
     */
    clickTile: (at) => {
      const { game, activePlanetId, buildMode, selection, districtView, dispatch } = get();
      if (!game || !activePlanetId) return;
      if (districtView) {
        // Inside a district, clicking it again keeps the view; clicking elsewhere leaves it.
        if (districtView.at === at) return;
        set({ districtView: null });
      }
      if (buildMode) {
        if (
          dispatch({ type: 'buildDistrict', planetId: activePlanetId, at, district: buildMode })
        ) {
          set({ buildMode: null, selection: { kind: 'tile', at } });
        }
        return;
      }
      const here = unitsAt(game, activePlanetId, at);
      if (selection?.kind === 'army') {
        const group = selection.unitIds.map((id) => game.units[id]).filter((u) => u !== undefined);
        const lead = group[0];
        const map = getMap(game, activePlanetId);
        if (map && lead && lead.owner === 'player' && lead.pos !== at) {
          const unitIds = group.map((u) => u.id);
          const hostile = here.some((u) => u.owner !== 'player') || Boolean(map.tiles[at]?.nest);
          if (hostile && neighborsOf(map, lead.pos).includes(at)) {
            dispatch({ type: 'attack', unitIds, target: at });
            return;
          }
          if (!hostile && reachableTiles(game, group).has(at)) {
            // Moving onto a friendly army merges; the moved units stay selected.
            dispatch({ type: 'moveUnits', unitIds, to: at });
            return;
          }
        }
      }
      set({
        selection:
          here.length > 0
            ? { kind: 'army', at, unitIds: here.map((u) => u.id) }
            : { kind: 'tile', at },
        message: null,
      });
    },

    toggleArmyUnit: (unitId) => {
      const { selection, game } = get();
      if (selection?.kind !== 'army' || !game) return;
      const has = selection.unitIds.includes(unitId);
      if (has && selection.unitIds.length === 1) return; // keep at least one
      const unitIds = has
        ? selection.unitIds.filter((id) => id !== unitId)
        : [...selection.unitIds, unitId];
      set({ selection: { ...selection, unitIds } });
    },

    /** Esc / click on empty space: leave the district view first, then drop the selection. */
    clearSelection: () => {
      if (get().districtView) set({ districtView: null });
      else set({ selection: null, buildMode: null });
    },
    showMessage: (text, kind = 'error') => set({ message: { text, kind } }),
    clearMessage: () => set({ message: null }),
  };
});

// Dev-only handle for debugging in the browser console: window.__firstfall.getState()
if (import.meta.env.DEV) {
  (window as unknown as { __firstfall: typeof useGameStore }).__firstfall = useGameStore;
}
