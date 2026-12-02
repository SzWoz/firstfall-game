/**
 * Which clip a squad plays on the battle field: derived from the playback's round events (move,
 * aim, hit, miss, death) at the current tick, or, while planning, from where the unit stands
 * (`cover` next to an obstacle that covers it against the nearest enemy, read with the sim's
 * `coverAgainst`). Visual only: nothing here changes the battle.
 */
import { coverAgainst, fieldDistance } from '@firstfall/sim/battle/field';
import { tacticalOf } from '@firstfall/sim/battle/query';
import { moveRate } from '@firstfall/sim/battle/resolve';
import type { BattleCellId, BattleState, Owner } from '@firstfall/sim/types';
import type { BattlePlayback, PlaybackRound } from '../../store/battle';
import { TICKS_PER_SECOND, cellPosition, type PlaybackSample } from '../battle/layout';
import { ATTACK_IMPACT, ONE_SHOT, type AnimationId, type RestAnimation } from './animations';
import type { SquadAnimProps } from './squad';

export type BattleAnim = Omit<SquadAnimProps, 'hpFrac' | 'fade'>;

type Pos = [number, number, number];

/** Yaw that turns a squad's front (+z) from `a` towards `b`. */
export function yawTowards(a: Pos, b: Pos): number | undefined {
  const dx = b[0] - a[0];
  const dz = b[2] - a[2];
  return dx * dx + dz * dz < 1e-6 ? undefined : Math.atan2(dx, dz);
}

/** The nearest enemy unit or structure of a unit standing on `cell`. */
function nearestEnemy(
  battle: BattleState,
  owner: Owner,
  cell: BattleCellId,
): BattleCellId | undefined {
  let best: BattleCellId | undefined;
  let bestD = Infinity;
  const consider = (c: BattleCellId) => {
    const d = fieldDistance(battle.field, cell, c);
    if (d < bestD || (d === bestD && best !== undefined && c < best)) {
      best = c;
      bestD = d;
    }
  };
  for (const u of battle.units) if (u.owner !== owner) consider(u.cell);
  for (const s of battle.structures) if (s.owner !== owner) consider(s.cell);
  return best;
}

/** Rest clip and facing of a unit standing on `cell`: in cover or idle, facing the enemy. */
export function battleRest(
  battle: BattleState,
  owner: Owner,
  cell: BattleCellId,
): { rest: RestAnimation; facing: number | undefined } {
  const enemy = nearestEnemy(battle, owner, cell);
  if (enemy === undefined) return { rest: 'idle', facing: undefined };
  const covered = coverAgainst(battle.field, cell, enemy) > 0;
  return {
    rest: covered ? 'cover' : 'idle',
    facing: yawTowards(cellPosition(battle.field, cell), cellPosition(battle.field, enemy)),
  };
}

/** A unit standing still while the orders are drafted. */
export function battleIdleAnim(battle: BattleState, owner: Owner, cell: BattleCellId): BattleAnim {
  const { rest, facing } = battleRest(battle, owner, cell);
  return { state: rest, rest, facing };
}

/** Ticks after a hit or miss during which the target flinches or ducks. */
const REACT_TICKS = 7;
/** A shooter starts its attack clip this many ticks before the impact. */
const LEAD_TICKS = ATTACK_IMPACT * TICKS_PER_SECOND;
const ATTACK_TICKS = (ONE_SHOT.attackBattle ?? 1.3) * TICKS_PER_SECOND;
/** Pauses between two moves shorter than this still count as walking. */
const WALK_GAP_TICKS = 2;

/**
 * The clip of unit `unitId` at `tick` of round `round` (index `roundIndex`) of a playback.
 * `where` gives the sampled positions of figures and structures (for facing targets).
 */
export function battlePlaybackAnim(
  round: PlaybackRound,
  roundIndex: number,
  tick: number,
  unitId: string,
  where: ReadonlyMap<string, Pos>,
): BattleAnim {
  const field = round.before.field;
  const before = round.before.units.find((u) => u.id === unitId);
  const after = round.after.units.find((u) => u.id === unitId);
  const owner = before?.owner ?? after?.owner ?? 'player';
  const type = before?.type ?? after?.type ?? 'marine';
  const age = (from: number) => Math.max(0, (tick - from) / TICKS_PER_SECOND);

  // Where the unit stands now (its last finished move) and whether it is moving.
  let cell = before?.cell ?? after?.cell ?? 0;
  let walking: { from: BattleCellId; to: BattleCellId } | undefined;
  const perCell = 1000 / moveRate(type);
  let last = 0;
  let death: number | undefined;
  let reaction: { state: AnimationId; tick: number } | undefined;
  let shot: { tick: number; target: string } | undefined;
  for (const e of round.events) {
    if (e.type === 'enter' && e.unitId === unitId && e.tick <= tick) cell = e.cell;
    if (e.type === 'move' && e.unitId === unitId) {
      const t0 = Math.max(last, e.tick - perCell);
      last = e.tick;
      if (tick >= e.tick) cell = e.to;
      // Short waits between two steps keep the walk going (no flicker to idle and back).
      if (tick >= t0 - WALK_GAP_TICKS && tick < e.tick + WALK_GAP_TICKS && !walking)
        walking = { from: e.from, to: e.to };
    }
    if (e.type === 'aim' && e.unitId === unitId) {
      // A strike or shot lands `aimTicks` after it starts (unless cancelled: it still swings).
      const impact = e.tick + tacticalOf(type).aimTicks;
      if (tick >= impact - LEAD_TICKS && tick < impact - LEAD_TICKS + ATTACK_TICKS)
        shot = { tick: impact, target: e.target };
    }
    if (e.type === 'death' && e.id === unitId && e.tick <= tick) death = e.tick;
    if ((e.type === 'hit' || e.type === 'miss') && e.target === unitId)
      if (e.tick <= tick && tick < e.tick + REACT_TICKS)
        reaction = { state: e.type === 'hit' ? 'hurt' : 'block', tick: e.tick };
    if ((e.type === 'hit' || e.type === 'miss') && e.unitId === unitId)
      if (tick >= e.tick - LEAD_TICKS && tick < e.tick - LEAD_TICKS + ATTACK_TICKS)
        shot = { tick: e.tick, target: e.target };
  }

  const { rest, facing: restFacing } = battleRest(round.before, owner, cell);
  const here = where.get(unitId) ?? cellPosition(field, cell);
  if (death !== undefined)
    return { state: 'death', stateKey: death, stateAge: age(death), rest, facing: undefined };
  if (reaction)
    return {
      state: reaction.state,
      stateKey: `${roundIndex}:${reaction.tick}`,
      stateAge: age(reaction.tick),
      rest,
      facing: undefined,
    };
  if (shot) {
    const target = where.get(shot.target);
    const start = shot.tick - LEAD_TICKS;
    return {
      state: 'attackBattle',
      stateKey: `${roundIndex}:${shot.tick}`,
      stateAge: age(start),
      rest,
      facing: target ? yawTowards(here, target) : restFacing,
    };
  }
  if (walking)
    return {
      state: 'walkBattle',
      stateKey: roundIndex,
      rest,
      facing: yawTowards(cellPosition(field, walking.from), cellPosition(field, walking.to)),
    };
  return { state: rest, rest, facing: restFacing };
}

/** The clips of every figure of a playback sample (see `samplePlayback`). */
export function playbackAnims(
  pb: BattlePlayback | null,
  sample: Pick<PlaybackSample, 'round' | 'tick' | 'figures'>,
  battle: BattleState,
): Map<string, BattleAnim> {
  const out = new Map<string, BattleAnim>();
  const round = sample.round !== undefined ? pb?.rounds[sample.round] : undefined;
  const where = new Map<string, Pos>(sample.figures.map((f) => [f.id, f.pos]));
  for (const s of battle.structures) where.set(s.id, cellPosition(battle.field, s.cell));
  for (const f of sample.figures)
    out.set(
      f.id,
      round && sample.round !== undefined
        ? battlePlaybackAnim(round, sample.round, sample.tick, f.id, where)
        : { state: 'idle' },
    );
  return out;
}
