/**
 * Visual-only layout of the battle field and sampling of a round's timeline for playback.
 * Floats are fine here: nothing feeds back into the sim.
 */
import { axialOf } from '@firstfall/sim/battle/field';
import { moveRate } from '@firstfall/sim/battle/resolve';
import { BALANCE } from '@firstfall/sim/data/balance';
import type {
  BattleAbilityId,
  BattleCellId,
  BattleField,
  BattleState,
  Owner,
  UnitTypeId,
} from '@firstfall/sim/types';
import type { BattlePlayback } from '../../store/battle';
import { axialToWorld, knownTerrain } from './terrain';

/** Playback speed of a round. */
export const TICKS_PER_SECOND = 10;
/** Pause between two rounds of one playback, in ticks. */
const ROUND_GAP = 6;
/** Ticks a dead unit takes to fade out, and a tracer stays visible. */
const FADE_TICKS = 18;
const TRACER_TICKS = 3;
const TURRET_TRACER_TICKS = 6;
/** Ticks an entering unit takes to rise out of the ground (within the gap after a round). */
const EMERGE_TICKS = 5;
/** Height of the hovering turret above its cell (tracers start there). */
export const TURRET_HOVER = 2.2;

/**
 * Ground height at a field cell's center: the battlefield terrain (render/battle/terrain.ts)
 * once it is built for this field, else 0.
 */
export function cellHeight(field: BattleField, id: BattleCellId): number {
  return knownTerrain(field)?.cellTop(id) ?? 0;
}

/** Visible ground (or water) height at a world point of the field. */
export function groundAt(field: BattleField, x: number, z: number): number {
  return knownTerrain(field)?.top(x, z) ?? 0;
}

/** World position (x, ground y, z) of a field cell; pointy-top hexes of circumradius 1. */
export function cellPosition(field: BattleField, id: BattleCellId): [number, number, number] {
  const a = axialOf(field, id);
  const [x, z] = axialToWorld(a.q, a.r);
  return [x, cellHeight(field, id), z];
}

export interface FigureSample {
  id: string;
  owner: Owner;
  type: UnitTypeId;
  pos: [number, number, number];
  hp: number;
  alpha: number;
}

export interface TracerSample {
  from: [number, number, number];
  to: [number, number, number];
  hit: boolean;
  melee: boolean;
  /** A turret trait's shot (drawn from the hovering turret, in its own color). */
  turret: boolean;
}

export interface PlaybackSample {
  /** Index of the round being played; undefined when the playback is over. */
  round: number | undefined;
  tick: number;
  figures: FigureSample[];
  structures: { id: string; hp: number; alpha: number }[];
  tracers: TracerSample[];
  /** Side abilities acting this round (they last the whole round). */
  abilities: { ability: BattleAbilityId; cells: BattleCellId[] }[];
}

export function playbackDuration(pb: BattlePlayback): number {
  return pb.rounds.length * (BALANCE.battleRoundTicks + ROUND_GAP);
}

function lerp3(
  a: [number, number, number],
  b: [number, number, number],
  t: number,
): [number, number, number] {
  return [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];
}

/** Where everything is at `elapsedTicks` (float) since the playback started. */
export function samplePlayback(pb: BattlePlayback, elapsedTicks: number): PlaybackSample {
  const span = BALANCE.battleRoundTicks + ROUND_GAP;
  const round = Math.floor(elapsedTicks / span);
  const r = pb.rounds[round];
  if (!r)
    return { round: undefined, tick: 0, figures: [], structures: [], tracers: [], abilities: [] };
  const raw = elapsedTicks - round * span;
  const tick = Math.min(BALANCE.battleRoundTicks, raw);
  const field = r.before.field;
  const pos = (cell: BattleCellId) => cellPosition(field, cell);

  // Units: those on the field before the round plus those entering during it.
  const units = new Map(r.before.units.map((u) => [u.id, { ...u }]));
  for (const e of r.events)
    if (e.type === 'enter') {
      const type = r.after.units.find((u) => u.id === e.unitId)?.type ?? 'marine';
      const hp = r.after.units.find((u) => u.id === e.unitId)?.hp ?? 0;
      units.set(e.unitId, {
        id: e.unitId,
        owner: e.owner,
        type,
        cell: e.cell,
        hp,
        ap: 0,
        stance: 'hold',
      });
    }
  const hpNow = new Map<string, number>();
  for (const u of units.values()) hpNow.set(u.id, u.hp);
  for (const s of r.before.structures) hpNow.set(s.id, s.hp);
  const deathAt = new Map<string, number>();
  const enterAt = new Map<string, number>();
  for (const e of r.events) {
    if (e.type === 'hit' && e.tick <= tick)
      hpNow.set(e.target, Math.max(0, (hpNow.get(e.target) ?? 0) - e.damage));
    if (e.type === 'death') deathAt.set(e.id, e.tick);
    if (e.type === 'enter') enterAt.set(e.unitId, e.tick);
  }

  const figures: FigureSample[] = [];
  for (const u of [...units.values()].sort((a, b) => a.id.localeCompare(b.id))) {
    const entered = enterAt.get(u.id);
    if (entered !== undefined && tick < entered) continue;
    const perCell = 1000 / moveRate(u.type);
    let p = pos(u.cell);
    let last = 0;
    for (const e of r.events) {
      if (e.type !== 'move' || e.unitId !== u.id) continue;
      const t0 = Math.max(last, e.tick - perCell);
      last = e.tick;
      if (tick >= e.tick) p = pos(e.to);
      else {
        if (tick > t0) {
          p = lerp3(pos(e.from), pos(e.to), (tick - t0) / (e.tick - t0));
          // Walk over the ground between the cells, not through it.
          p = [p[0], groundAt(field, p[0], p[2]), p[2]];
        }
        break;
      }
    }
    const died = deathAt.get(u.id);
    const alpha =
      died === undefined || tick < died ? 1 : Math.max(0, 1 - (tick - died) / FADE_TICKS);
    if (alpha <= 0) continue;
    // Units entering the field (reinforcements, brood burrowing out) rise out of the ground.
    if (entered !== undefined) {
      const rise = Math.min(1, (raw - entered) / EMERGE_TICKS);
      p = [p[0], p[1] - (1 - rise) * 0.9, p[2]];
    }
    figures.push({
      id: u.id,
      owner: u.owner,
      type: u.type,
      pos: p,
      hp: hpNow.get(u.id) ?? 0,
      alpha,
    });
  }
  const where = new Map(figures.map((f) => [f.id, f.pos]));
  for (const s of r.before.structures) where.set(s.id, pos(s.cell));
  for (const t of field.traits ?? []) where.set(t.id, pos(t.cell));

  const tracers: TracerSample[] = [];
  for (const e of r.events) {
    if (e.type !== 'hit' && e.type !== 'miss') continue;
    const shown = e.mode === 'turret' ? TURRET_TRACER_TICKS : TRACER_TICKS;
    if (tick < e.tick || tick > e.tick + shown) continue;
    const from = where.get(e.unitId);
    const to = where.get(e.target);
    if (!from || !to) continue;
    // A miss flies past the target.
    const end: [number, number, number] =
      e.type === 'hit'
        ? to
        : [to[0] + (to[2] - from[2]) * 0.08, to[1], to[2] - (to[0] - from[0]) * 0.08];
    tracers.push({
      from,
      to: end,
      hit: e.type === 'hit',
      melee: e.mode === 'melee',
      turret: e.mode === 'turret',
    });
  }

  const structures = r.before.structures.map((s) => {
    const died = deathAt.get(s.id);
    const alpha =
      died === undefined || tick < died ? 1 : Math.max(0, 1 - (tick - died) / FADE_TICKS);
    return { id: s.id, hp: hpNow.get(s.id) ?? 0, alpha };
  });
  const abilities = r.events.flatMap((e) =>
    e.type === 'ability' ? [{ ability: e.ability, cells: e.cells }] : [],
  );
  return { round, tick, figures, structures, tracers, abilities };
}

/** The field shown while a playback runs (the round's battle before it). */
export function playbackBattle(pb: BattlePlayback, elapsedTicks: number): BattleState | undefined {
  const span = BALANCE.battleRoundTicks + ROUND_GAP;
  return pb.rounds[Math.floor(elapsedTicks / span)]?.before;
}
