import type { GameSummary } from '@firstfall/protocol';
import { SIM_VERSION, applyAction, replay, type GameAction } from '@firstfall/sim/actions';
import { battleOfUnit, getBattle } from '@firstfall/sim/battle/engage';
import {
  abilityTargetError,
  battlePath,
  battleReachable,
  battleTrait,
  tacticalOf,
  targetOf,
} from '@firstfall/sim/battle/query';
import { BATTLE_ABILITIES } from '@firstfall/sim/data/battlefield';
import type { Command } from '@firstfall/sim/commands';
import type { CellId } from '@firstfall/sim/grid';
import { reachableTiles } from '@firstfall/sim/movement';
import { createNewGame } from '@firstfall/sim/newGame';
import { cityAt, cityForBuild, getMap, neighborsOf, unitsAt } from '@firstfall/sim/queries';
import type { BattleCellId, BattleStance, DistrictId, GameState } from '@firstfall/sim/types';
import { create } from 'zustand';
import { ApiRequestError, api, type SessionUser } from '../api/client';
import {
  plannedBattle,
  previewRounds,
  roundsLeft,
  type BattlePlan,
  type BattlePlayback,
} from './battle';
import { loadGame, saveGame } from './persistence';

export type View = 'menu' | 'system' | 'planet' | 'battle';

/**
 * The city (any of its cells) or district the player has zoomed into to manage its production
 * queue.
 */
export type SiteView = { at: CellId; city?: true } | null;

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
  siteView: SiteView;
  message: { text: string; kind: 'error' | 'info' } | null;
  syncStatus: SyncStatus;
  /** The battle shown in the battle view (view 'battle'). Opening or leaving it is free. */
  battleView: { battleId: string } | null;
  battlePlan: BattlePlan | null;
  battlePlayback: BattlePlayback | null;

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
  openSite: (at: CellId) => void;
  closeSite: () => void;
  clickTile: (at: CellId) => void;
  /** Adds or removes a unit of the selected army from the acting group. */
  toggleArmyUnit: (unitId: string) => void;
  clearSelection: () => void;
  showMessage: (text: string, kind?: 'error' | 'info') => void;
  clearMessage: () => void;

  // battles (view changes and the drafted orders are local; only the three commands are actions)
  openBattle: (battleId: string) => void;
  closeBattle: () => void;
  selectBattleUnit: (unitId: string | null) => void;
  /** Context click on a battle cell: select an own unit, add a move or an attack step. */
  clickBattleCell: (cell: BattleCellId) => void;
  setBattleStance: (unitId: string, stance: BattleStance) => void;
  /** Plans (or cancels) a side ability; an area ability first waits for a target cell click. */
  toggleBattleAbility: (traitId: string) => void;
  clearBattleOrders: (unitId?: string) => void;
  submitBattleOrders: () => boolean;
  autoResolveBattle: () => boolean;
  retreatBattle: () => boolean;
  replayBattleRound: () => void;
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
      siteView: null,
      message: null,
      syncStatus: session.mode === 'remote' ? 'saved' : 'idle',
      battleView: null,
      battlePlan: null,
      battlePlayback: null,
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
    siteView: null,
    message: null,
    syncStatus: 'idle',
    battleView: null,
    battlePlan: null,
    battlePlayback: null,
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
        siteView: null,
        battleView: null,
      });
    },

    openSystem: () =>
      set({
        view: 'system',
        selection: null,
        buildMode: null,
        siteView: null,
        battleView: null,
      }),
    backToMenu: () => {
      set({ view: 'menu', selection: null, buildMode: null, siteView: null, battleView: null });
      if (get().authStatus === 'signedIn') void get().refreshGames();
    },

    setBuildMode: (d) =>
      set({
        buildMode: d,
        selection: d ? null : get().selection,
        siteView: d ? null : get().siteView,
      }),

    openSite: (at) => {
      const { game, activePlanetId } = get();
      // Any cell of a city opens the city, centered on its middle.
      const city = game && activePlanetId ? cityAt(game, activePlanetId, at) : undefined;
      const center = city ? city.pos : at;
      set({
        siteView: city ? { at: center, city: true } : { at },
        selection: { kind: 'tile', at: center },
        buildMode: null,
        message: null,
      });
    },
    closeSite: () => set({ siteView: null }),

    /**
     * Context-sensitive tile click:
     * build mode -> build; selected own unit -> attack adjacent hostile / move to reachable tile;
     * otherwise select the unit or tile under the cursor.
     */
    clickTile: (at) => {
      const { game, activePlanetId, buildMode, selection, siteView, dispatch } = get();
      if (!game || !activePlanetId) return;
      if (siteView) {
        // Inside a city or district, clicking it again keeps the view; elsewhere leaves it.
        const viewCity = cityAt(game, activePlanetId, siteView.at);
        if (siteView.at === at) return;
        if (viewCity && cityAt(game, activePlanetId, at)?.id === viewCity.id) return;
        set({ siteView: null });
      }
      if (buildMode) {
        const city = cityForBuild(game, activePlanetId);
        const order = { kind: 'district' as const, district: buildMode, at };
        if (city && dispatch({ type: 'enqueue', site: { cityId: city.id }, order })) {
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
            if (dispatch({ type: 'attack', unitIds, target: at })) {
              const opened = get().game && battleOfUnit(get().game as GameState, unitIds[0] ?? '');
              if (opened) get().openBattle(opened.id);
            }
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
      const plan = get().battlePlan;
      if (get().view === 'battle') {
        if (plan) set({ battlePlan: { ...plan, selected: null, aiming: null } });
      } else if (get().siteView) set({ siteView: null });
      else set({ selection: null, buildMode: null });
    },
    showMessage: (text, kind = 'error') => set({ message: { text, kind } }),
    clearMessage: () => set({ message: null }),

    openBattle: (battleId) => {
      const { game, battlePlan, battlePlayback } = get();
      const battle = game && getBattle(game, battleId);
      if (!battle) return;
      set({
        view: 'battle',
        battleView: { battleId },
        activePlanetId: battle.planetId,
        selection: null,
        buildMode: null,
        siteView: null,
        message: null,
        // Coming back to the same battle keeps the drafted orders and the last playback.
        battlePlan:
          battlePlan?.battleId === battleId
            ? battlePlan
            : { battleId, selected: null, orders: {}, abilities: {}, aiming: null },
        battlePlayback: battlePlayback?.battleId === battleId ? battlePlayback : null,
      });
    },

    closeBattle: () => set({ view: 'planet', battleView: null }),

    selectBattleUnit: (unitId) => {
      const plan = get().battlePlan;
      if (plan) set({ battlePlan: { ...plan, selected: unitId } });
    },

    clickBattleCell: (cell) => {
      const { game, battlePlan: plan } = get();
      const battle = game && plan ? getBattle(game, plan.battleId) : undefined;
      if (!battle || !plan) return;
      if (plan.aiming) {
        // Picking the target of an area ability.
        const trait = battleTrait(battle, plan.aiming);
        if (!trait?.ability) return set({ battlePlan: { ...plan, aiming: null } });
        const error = abilityTargetError(battle, trait, cell);
        if (error) return get().showMessage(error, 'info');
        set({
          battlePlan: {
            ...plan,
            aiming: null,
            abilities: {
              ...plan.abilities,
              [trait.id]: { ability: trait.ability, source: trait.id, target: cell },
            },
          },
          message: null,
        });
        return;
      }
      const occupant = battle.units.find((u) => u.cell === cell);
      const structure = battle.structures.find((s) => s.cell === cell);
      const selected = plan.selected ? battle.units.find((u) => u.id === plan.selected) : undefined;
      if (occupant?.owner === 'player' && occupant.id !== selected?.id) {
        set({ battlePlan: { ...plan, selected: occupant.id } });
        return;
      }
      if (!selected || selected.owner !== 'player') return;
      const order = plan.orders[selected.id] ?? {
        unitId: selected.id,
        stance: selected.stance,
        steps: [],
      };
      const planned = plannedBattle(battle, order);
      const apLeft = planned.units.find((u) => u.id === selected.id)?.ap ?? 0;
      const enemyId = (occupant?.owner === 'fauna' && occupant.id) || structure?.id;
      const save = (steps: typeof order.steps) =>
        set({
          battlePlan: { ...plan, orders: { ...plan.orders, [selected.id]: { ...order, steps } } },
          message: null,
        });
      if (enemyId && targetOf(battle, enemyId)?.owner !== 'player') {
        if (apLeft < 1) return get().showMessage('No action points left for an attack.');
        const kind = tacticalOf(selected.type).melee ? 'melee' : 'shoot';
        save([...order.steps, { kind, target: enemyId }]);
        return;
      }
      if (occupant) return;
      if (!battleReachable(planned, selected.id, apLeft).has(cell)) {
        get().showMessage('That cell is out of reach this round.', 'info');
        return;
      }
      const path = battlePath(planned, selected.id, cell);
      if (path && path.length > 0) save([...order.steps, { kind: 'move', path }]);
    },

    setBattleStance: (unitId, stance) => {
      const plan = get().battlePlan;
      if (!plan) return;
      const order = plan.orders[unitId] ?? { unitId, stance, steps: [] };
      set({ battlePlan: { ...plan, orders: { ...plan.orders, [unitId]: { ...order, stance } } } });
    },

    toggleBattleAbility: (traitId) => {
      const { game, battlePlan: plan } = get();
      const battle = game && plan ? getBattle(game, plan.battleId) : undefined;
      const trait = battle && battleTrait(battle, traitId);
      if (!plan || !trait?.ability) return;
      const abilities = { ...plan.abilities };
      if (abilities[traitId] || plan.aiming === traitId) {
        delete abilities[traitId];
        return set({ battlePlan: { ...plan, abilities, aiming: null } });
      }
      if (BATTLE_ABILITIES[trait.ability].target === 'area')
        return set({ battlePlan: { ...plan, aiming: traitId, selected: null } });
      abilities[traitId] = { ability: trait.ability, source: traitId };
      set({ battlePlan: { ...plan, abilities, aiming: null } });
    },

    clearBattleOrders: (unitId) => {
      const plan = get().battlePlan;
      if (!plan) return;
      if (!unitId) return set({ battlePlan: { ...plan, orders: {}, abilities: {}, aiming: null } });
      const orders = { ...plan.orders };
      delete orders[unitId];
      set({ battlePlan: { ...plan, orders } });
    },

    submitBattleOrders: () => {
      const { game, battlePlan: plan, dispatch } = get();
      const battle = game && plan ? getBattle(game, plan.battleId) : undefined;
      if (!game || !plan || !battle) return false;
      const orders = Object.values(plan.orders).filter((o) =>
        battle.units.some((u) => u.id === o.unitId),
      );
      const abilities = Object.values(plan.abilities);
      const rounds = previewRounds(game, battle.id, orders, 1, abilities);
      const cmd = abilities.length
        ? ({ type: 'battleOrders', battleId: battle.id, orders, abilities } as const)
        : ({ type: 'battleOrders', battleId: battle.id, orders } as const);
      if (!dispatch(cmd)) return false;
      setPlayback(battle.id, rounds);
      set({ battlePlan: { ...plan, orders: {}, abilities: {}, aiming: null } });
      return true;
    },

    autoResolveBattle: () => {
      const { game, battleView, dispatch } = get();
      const battle = game && battleView ? getBattle(game, battleView.battleId) : undefined;
      if (!game || !battle) return false;
      const rounds = previewRounds(game, battle.id, 'auto', roundsLeft(battle));
      if (!dispatch({ type: 'battleAutoResolve', battleId: battle.id })) return false;
      setPlayback(battle.id, rounds);
      const plan = get().battlePlan;
      if (plan) set({ battlePlan: { ...plan, orders: {}, abilities: {}, aiming: null } });
      return true;
    },

    retreatBattle: () => {
      const { battleView, dispatch } = get();
      if (!battleView) return false;
      if (!dispatch({ type: 'battleRetreat', battleId: battleView.battleId })) return false;
      set({ view: 'planet', battleView: null, battlePlan: null, battlePlayback: null });
      get().showMessage('Your troops retreat from the battle.', 'info');
      return true;
    },

    replayBattleRound: () => {
      const pb = get().battlePlayback;
      if (pb) set({ battlePlayback: { ...pb, startedAt: performance.now() } });
    },
  };

  function setPlayback(battleId: string, rounds: BattlePlayback['rounds']) {
    const last = rounds[rounds.length - 1];
    set({
      battlePlayback: {
        battleId,
        rounds,
        startedAt: performance.now(),
        result: last?.after.result,
      },
    });
  }
});

// Dev-only handle for debugging in the browser console: window.__firstfall.getState()
if (import.meta.env.DEV) {
  (window as unknown as { __firstfall: typeof useGameStore }).__firstfall = useGameStore;
}
