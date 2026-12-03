import { UNITS } from '@firstfall/sim/data/units';
import type { Unit } from '@firstfall/sim/types';
import { useFrame } from '@react-three/fiber';
import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { Quaternion, Vector3, type Group } from 'three';
import { useGameStore } from '../store/gameStore';
import { CLICK_DRAG_TOLERANCE } from './input';
import type { Anchor } from './planet/geometry';
import type { AnimationId } from './units/animations';
import { reportUnitGone, type DyingUnit } from './units/dying';
import { lerpAnchor, tangentYaw, walkSeconds } from './units/mapUnit';
import { unitSeed } from './units/squad';
import { MAP_SQUAD_SCALE } from './units/unitModels';
import { UnitSquad } from './units/UnitSquad';

interface Props {
  unit: Unit;
  /** Standing point on the globe (upright along the surface normal). */
  anchor: Anchor;
  scale: number;
  /** Height of the structure the unit stands on, in model units. */
  baseY: number;
  selected: boolean;
  onClick: () => void;
  /** Place within the tile (model units) and size, for units standing in an army. */
  offset?: [number, number];
  size?: number;
  /** Fighting in a tactical battle (drawn with a red ring). */
  engaged?: boolean;
}

/** What the squad plays, derived from the unit changes this view has seen. */
interface MapAnim {
  state: AnimationId;
  key: number;
  duration?: number;
  facing: number;
  /** Where a walk started (the position is interpolated from there). */
  from?: Anchor;
}

interface Seen {
  hp: number;
  pos: number;
  attacked: boolean;
  anchor: Anchor;
}

/**
 * A unit on the planet map, drawn as its animated squad (see render/units/). It walks when its
 * position changes (the squad glides from the old tile to the new one), attacks when it starts
 * an attack, flinches when it loses hp and loses figures as its hp drops; a removed unit plays
 * its death clip (`DyingUnits`).
 */
export function UnitMesh({
  unit,
  anchor,
  scale,
  baseY,
  selected,
  onClick,
  offset = [0, 0],
  size = 1,
  engaged = false,
}: Props) {
  const def = UNITS[unit.type];
  const hpFrac = Math.max(0, unit.hp / def.maxHp);
  const exhausted = unit.owner === 'player' && unit.movesLeft === 0 && unit.hasAttacked;
  const gameSeed = useGameStore((s) => s.game?.seed ?? '');
  const seed = unitSeed(unit.id);

  // React to changes of the unit (state adjusted during render, see the React docs on
  // "storing information from previous renders").
  const [seen, setSeen] = useState<Seen>({
    hp: unit.hp,
    pos: unit.pos,
    attacked: unit.hasAttacked,
    anchor,
  });
  const [anim, setAnim] = useState<MapAnim>({
    state: 'idle',
    key: 0,
    facing: unit.owner === 'player' ? 0 : seed * Math.PI * 2,
  });
  if (seen.hp !== unit.hp || seen.pos !== unit.pos || seen.attacked !== unit.hasAttacked) {
    setSeen({ hp: unit.hp, pos: unit.pos, attacked: unit.hasAttacked, anchor });
    const key = anim.key + 1;
    if (unit.pos !== seen.pos) {
      const cells = anchor.position.distanceTo(seen.anchor.position) / (scale * 1.75);
      setAnim({
        state: 'walkMap',
        key,
        duration: walkSeconds(cells),
        facing: tangentYaw(seen.anchor, anchor) ?? anim.facing,
        from: seen.anchor,
      });
    } else if (unit.hasAttacked && !seen.attacked)
      setAnim({ state: 'attackMap', key, facing: anim.facing });
    else if (unit.hp < seen.hp) setAnim({ state: 'hurt', key, facing: anim.facing });
  }

  // Remember the last placement so a removed unit can play its death where it stood.
  const last = useRef<DyingUnit | null>(null);
  useEffect(() => {
    last.current = {
      unit,
      gameSeed,
      placement: { anchor, scale, baseY, offset, size },
      facing: anim.facing,
    };
  });
  useEffect(() => {
    const ref = last;
    return () => {
      const d = ref.current;
      const game = useGameStore.getState().game;
      if (d && game && game.seed === d.gameSeed && !game.units[d.unit.id]) reportUnitGone(d);
    };
  }, []);

  return (
    <MapPlacement anchor={anchor} scale={scale} walk={anim}>
      <group
        position={[offset[0], baseY, offset[1]]}
        scale={size}
        onClick={(e) => {
          e.stopPropagation();
          if (e.delta <= CLICK_DRAG_TOLERANCE) onClick();
        }}
      >
        <UnitSquad
          type={unit.type}
          seed={seed}
          scale={MAP_SQUAD_SCALE}
          state={anim.state}
          stateKey={anim.key}
          duration={anim.duration}
          hpFrac={hpFrac}
          facing={anim.facing}
        />
        <UnitRings selected={selected} engaged={engaged} exhausted={exhausted} />
        <HpBar frac={hpFrac} />
      </group>
    </MapPlacement>
  );
}

/**
 * The anchor group; while a walk plays it glides from the walk's start to `anchor`. The pose is
 * written at every commit as well as every frame (never through props), so the squad, which
 * measures how far it walks, never sees the group jump to the new tile and back.
 */
export function MapPlacement({
  anchor,
  scale,
  walk,
  children,
}: {
  anchor: Anchor;
  scale: number;
  walk?: Pick<MapAnim, 'key' | 'duration' | 'from'>;
  children: ReactNode;
}) {
  const ref = useRef<Group>(null);
  const move = useRef<{ key: number; start: number }>({ key: -1, start: 0 });
  const tmp = useRef<Anchor>({ position: new Vector3(), quaternion: new Quaternion() });
  const place = () => {
    const g = ref.current;
    if (!g) return;
    const now = performance.now() / 1000;
    const m = move.current;
    if (walk && walk.key !== m.key) {
      m.key = walk.key;
      m.start = now;
    }
    const from = walk?.from;
    const dur = walk?.duration ?? 0;
    const k = from && dur > 0 ? Math.min(1, (now - m.start) / dur) : 1;
    if (from && k < 1) {
      const a = lerpAnchor(from, anchor, k * k * (3 - 2 * k), tmp.current);
      g.position.copy(a.position);
      g.quaternion.copy(a.quaternion);
    } else {
      g.position.copy(anchor.position);
      g.quaternion.copy(anchor.quaternion);
    }
  };
  useLayoutEffect(place);
  useFrame(place);
  return (
    <group ref={ref} scale={scale}>
      {children}
    </group>
  );
}

function UnitRings({
  selected,
  engaged,
  exhausted,
}: {
  selected: boolean;
  engaged: boolean;
  exhausted: boolean;
}) {
  return (
    <>
      {engaged && (
        <mesh position={[0, 0.03, 0]} rotation={[-Math.PI / 2, 0, 0]}>
          <ringGeometry args={[0.36, 0.44, 24]} />
          <meshBasicMaterial color="#ef4444" />
        </mesh>
      )}
      {(selected || exhausted) && (
        <mesh position={[0, 0.025, 0]} rotation={[-Math.PI / 2, 0, 0]}>
          <ringGeometry args={[0.3, 0.35, 24]} />
          <meshBasicMaterial
            color={selected ? '#60a5fa' : '#64748b'}
            transparent
            opacity={selected ? 1 : 0.7}
          />
        </mesh>
      )}
    </>
  );
}

function HpBar({ frac }: { frac: number }) {
  return (
    <group position={[0, 0.78, 0]}>
      <mesh>
        <boxGeometry args={[0.6, 0.06, 0.06]} />
        <meshBasicMaterial color="#1f2937" />
      </mesh>
      <mesh position={[-0.3 + 0.3 * frac, 0, 0.01]} scale={[frac, 1, 1]}>
        <boxGeometry args={[0.6, 0.07, 0.07]} />
        <meshBasicMaterial color={frac > 0.5 ? '#22c55e' : frac > 0.25 ? '#eab308' : '#ef4444'} />
      </mesh>
    </group>
  );
}
