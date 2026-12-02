import { Line, OrbitControls, PerspectiveCamera } from '@react-three/drei';
import { useFrame, type ThreeEvent } from '@react-three/fiber';
import { getBattle } from '@firstfall/sim/battle/engage';
import { fieldCell } from '@firstfall/sim/battle/field';
import {
  abilityCells,
  abilityReach,
  battleReachable,
  battleTrait,
  hitChanceFrom,
  targetOf,
} from '@firstfall/sim/battle/query';
import { TERRAIN } from '@firstfall/sim/data/terrain';
import { UNITS } from '@firstfall/sim/data/units';
import type {
  BattleAbilityId,
  BattleCellId,
  BattleObstacleId,
  BattleState,
  Owner,
  UnitTypeId,
} from '@firstfall/sim/types';
import { useLayoutEffect, useMemo, useRef, useState } from 'react';
import { Color, DoubleSide, Object3D, type Group, type InstancedMesh } from 'three';
import { plannedBattle } from '../../store/battle';
import { useGameStore } from '../../store/gameStore';
import { CLICK_DRAG_TOLERANCE } from '../input';
import { TextSprite } from '../TextSprite';
import { battleIdleAnim, playbackAnims, type BattleAnim } from '../units/battleAnim';
import { unitSeed } from '../units/squad';
import { BATTLE_SQUAD_SCALE } from '../units/unitModels';
import { UnitSquad } from '../units/UnitSquad';
import {
  TICKS_PER_SECOND,
  TURRET_HOVER,
  cellHeight,
  cellPosition,
  playbackBattle,
  playbackDuration,
  samplePlayback,
  type FigureSample,
} from './layout';

const RIVER_COLOR = '#2f6f99';
/** Tint of cells covered by a turret trait. */
const TURRET_TINT = new Color('#f97316');
const WATER_COLOR = '#1d4e75';
/** Area marks of side abilities (planned and during playback). */
const ABILITY_COLOR: Record<BattleAbilityId, string> = {
  suppressingFire: '#ef4444',
  sealGates: '#22d3ee',
  spotting: '#a3e635',
  supplyDrop: '#facc15',
};

/** What side abilities show on the field: area marks, and shield doors on sealed gates. */
function AbilityMarks({
  battle,
  uses,
  opacity,
}: {
  battle: BattleState;
  uses: { ability: BattleAbilityId; cells: BattleCellId[] }[];
  opacity: number;
}) {
  return (
    <>
      {uses.map((u, i) =>
        u.ability === 'sealGates' ? (
          u.cells.map((c) => {
            const [x, y, z] = cellPosition(battle.field, c);
            return (
              <mesh key={`${i}-${c}`} position={[x, y + 0.6, z]} raycast={() => null}>
                <cylinderGeometry args={[0.8, 0.8, 1.2, 6, 1, true]} />
                <meshBasicMaterial
                  color={ABILITY_COLOR.sealGates}
                  transparent
                  opacity={opacity}
                  depthWrite={false}
                  side={DoubleSide}
                  toneMapped={false}
                />
              </mesh>
            );
          })
        ) : (
          <HexMarks
            key={i}
            battle={battle}
            cells={u.cells}
            color={ABILITY_COLOR[u.ability]}
            opacity={opacity}
          />
        ),
      )}
    </>
  );
}

function cellColor(battle: BattleState, id: BattleCellId): Color {
  const c = fieldCell(battle.field, id);
  if (!c) return new Color('#000');
  if (c.blocked) return new Color(WATER_COLOR);
  const col = new Color(c.river ? RIVER_COLOR : TERRAIN[c.terrain].color);
  if (c.slow && !c.river) col.multiplyScalar(0.8);
  if (c.high) col.multiplyScalar(1.15);
  // Patches alternate slightly so the map tiles they come from stay readable.
  if (c.patch % 2 === 1) col.multiplyScalar(0.93);
  if (battle.field.traits?.some((t) => t.kind === 'turret' && t.patch === c.patch))
    col.lerp(TURRET_TINT, 0.18);
  return col;
}

/** The field as one instanced mesh of hex prisms; clicks map back to cell ids. */
function FieldMesh({ battle, onCell }: { battle: BattleState; onCell: (c: BattleCellId) => void }) {
  const ref = useRef<InstancedMesh>(null);
  const ids = useMemo(() => battle.field.cells.flatMap((c, i) => (c ? [i] : [])), [battle.field]);
  useLayoutEffect(() => {
    const mesh = ref.current;
    if (!mesh) return;
    const o = new Object3D();
    ids.forEach((id, i) => {
      const [x, h, z] = cellPosition(battle.field, id);
      o.position.set(x, h / 2, z);
      o.scale.set(0.96, h, 0.96);
      o.updateMatrix();
      mesh.setMatrixAt(i, o.matrix);
      mesh.setColorAt(i, cellColor(battle, id));
    });
    mesh.instanceMatrix.needsUpdate = true;
    if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
    mesh.computeBoundingSphere();
  }, [battle, ids]);
  return (
    <instancedMesh
      ref={ref}
      args={[undefined, undefined, ids.length]}
      onClick={(e: ThreeEvent<MouseEvent>) => {
        e.stopPropagation();
        const id = e.instanceId !== undefined ? ids[e.instanceId] : undefined;
        if (id !== undefined && e.delta <= CLICK_DRAG_TOLERANCE) onCell(id);
      }}
    >
      <cylinderGeometry args={[1, 1, 1, 6]} />
      <meshStandardMaterial roughness={0.9} />
    </instancedMesh>
  );
}

function Obstacle({ kind, pos }: { kind: BattleObstacleId; pos: [number, number, number] }) {
  const [x, y, z] = pos;
  switch (kind) {
    case 'tree':
      return (
        <mesh position={[x, y + 0.9, z]} raycast={() => null}>
          <coneGeometry args={[0.55, 1.8, 7]} />
          <meshStandardMaterial color="#2f5d2a" flatShading />
        </mesh>
      );
    case 'crystal':
      return (
        <mesh position={[x, y + 0.6, z]} raycast={() => null}>
          <octahedronGeometry args={[0.55]} />
          <meshStandardMaterial color="#67e8f9" emissive="#0e7490" flatShading />
        </mesh>
      );
    case 'vent':
      return (
        <mesh position={[x, y + 0.25, z]} raycast={() => null}>
          <cylinderGeometry args={[0.3, 0.55, 0.5, 8]} />
          <meshStandardMaterial color="#7c2d12" emissive="#c2410c" emissiveIntensity={0.6} />
        </mesh>
      );
    case 'building':
      return (
        <group position={[x, y, z]}>
          <mesh position={[0, 0.7, 0]} raycast={() => null}>
            <cylinderGeometry args={[0.75, 0.85, 1.4, 8]} />
            <meshStandardMaterial color="#64748b" flatShading />
          </mesh>
          <mesh position={[0, 1.45, 0]} raycast={() => null}>
            <cylinderGeometry args={[0.8, 0.8, 0.08, 8]} />
            <meshStandardMaterial color="#38bdf8" emissive="#0284c7" />
          </mesh>
        </group>
      );
    case 'wall':
      return (
        <mesh position={[x, y + 0.45, z]} raycast={() => null}>
          <cylinderGeometry args={[0.92, 0.92, 0.9, 6]} />
          <meshStandardMaterial color="#94a3b8" flatShading />
        </mesh>
      );
    case 'mound':
      return (
        <mesh position={[x, y, z]} scale={[1, 0.5, 1]} raycast={() => null}>
          <sphereGeometry args={[0.7, 10, 8]} />
          <meshStandardMaterial color="#6b5a43" flatShading />
        </mesh>
      );
    default: {
      const big = kind === 'boulder';
      return (
        <mesh position={[x, y + (big ? 0.5 : 0.35), z]} raycast={() => null}>
          <dodecahedronGeometry args={[big ? 0.65 : 0.45]} />
          <meshStandardMaterial color={big ? '#6b6b6b' : '#8a8378'} flatShading />
        </mesh>
      );
    }
  }
}

/**
 * A turret trait: a gun platform hovering over its patch center (units stand on the cell below),
 * slowly turning.
 */
function Turret({ pos }: { pos: [number, number, number] }) {
  const ref = useRef<Group>(null);
  useFrame((_, dt) => {
    if (ref.current) ref.current.rotation.y += dt * 0.6;
  });
  const [x, y, z] = pos;
  return (
    <group position={[x, y + TURRET_HOVER, z]} raycast={() => null}>
      <mesh raycast={() => null}>
        <cylinderGeometry args={[0.45, 0.3, 0.25, 8]} />
        <meshStandardMaterial color="#475569" flatShading />
      </mesh>
      <mesh position={[0, -0.2, 0]} rotation={[Math.PI / 2, 0, 0]} raycast={() => null}>
        <torusGeometry args={[0.5, 0.04, 6, 24]} />
        <meshBasicMaterial color="#fb923c" toneMapped={false} />
      </mesh>
      <group ref={ref}>
        <mesh position={[0, 0.25, 0]} raycast={() => null}>
          <sphereGeometry args={[0.28, 10, 8, 0, Math.PI * 2, 0, Math.PI / 2]} />
          <meshStandardMaterial color="#64748b" flatShading />
        </mesh>
        <mesh position={[0, 0.32, 0.4]} rotation={[Math.PI / 2, 0, 0]} raycast={() => null}>
          <cylinderGeometry args={[0.06, 0.06, 0.6, 6]} />
          <meshStandardMaterial color="#1e293b" />
        </mesh>
      </group>
    </group>
  );
}

function Figure({
  id,
  type,
  pos,
  hp,
  anim,
  selected,
  onClick,
}: {
  id: string;
  owner: Owner;
  type: UnitTypeId;
  pos: [number, number, number];
  hp: number;
  /** Fading out after death (the squad's death clip shows it). */
  alpha?: number;
  /** Which clip the squad plays (see render/units/battleAnim.ts). */
  anim?: BattleAnim;
  selected?: boolean;
  onClick?: () => void;
}) {
  const def = UNITS[type];
  const frac = Math.max(0, hp / def.maxHp);
  return (
    <group
      position={pos}
      onClick={(e) => {
        e.stopPropagation();
        if (onClick && e.delta <= CLICK_DRAG_TOLERANCE) onClick();
      }}
    >
      <UnitSquad
        type={type}
        seed={unitSeed(id)}
        scale={BATTLE_SQUAD_SCALE}
        hpFrac={frac}
        {...(anim ?? { state: 'idle' })}
      />
      {selected && (
        <mesh position={[0, 0.03, 0]} rotation={[-Math.PI / 2, 0, 0]}>
          <ringGeometry args={[0.6, 0.78, 24]} />
          <meshBasicMaterial color="#facc15" />
        </mesh>
      )}
      <group position={[0, 1.35, 0]}>
        <mesh>
          <boxGeometry args={[0.9, 0.1, 0.1]} />
          <meshBasicMaterial color="#1f2937" />
        </mesh>
        <mesh position={[-0.45 + 0.45 * frac, 0, 0.01]} scale={[frac, 1, 1]}>
          <boxGeometry args={[0.9, 0.11, 0.11]} />
          <meshBasicMaterial color={frac > 0.5 ? '#22c55e' : frac > 0.25 ? '#eab308' : '#ef4444'} />
        </mesh>
      </group>
    </group>
  );
}

function Nest({
  pos,
  hp,
  alpha = 1,
}: {
  pos: [number, number, number];
  hp: number;
  alpha?: number;
}) {
  return (
    <group position={pos}>
      <mesh position={[0, 0.1, 0]} scale={[1, 0.7, 1]}>
        <sphereGeometry args={[0.9, 12, 8, 0, Math.PI * 2, 0, Math.PI / 2]} />
        <meshStandardMaterial
          color="#7e22ce"
          emissive="#4c1d95"
          flatShading
          transparent={alpha < 1}
          opacity={alpha}
        />
      </mesh>
      <TextSprite text={`Nest ${hp}`} color="#e9d5ff" height={0.45} position={[0, 1.4, 0]} />
    </group>
  );
}

function HexMarks({
  battle,
  cells,
  color,
  opacity,
}: {
  battle: BattleState;
  cells: BattleCellId[];
  color: string;
  opacity: number;
}) {
  return (
    <>
      {cells.map((c) => {
        const [x, y, z] = cellPosition(battle.field, c);
        return (
          <mesh
            key={c}
            position={[x, y + 0.02, z]}
            rotation={[-Math.PI / 2, 0, 0]}
            raycast={() => null}
          >
            <circleGeometry args={[0.85, 6, Math.PI / 6]} />
            <meshBasicMaterial color={color} transparent opacity={opacity} depthWrite={false} />
          </mesh>
        );
      })}
    </>
  );
}

/** Ghost paths and attack lines of the drafted orders, with hit chances. */
function PlanOverlay({ battle }: { battle: BattleState }) {
  const plan = useGameStore((s) => s.battlePlan);
  if (!plan) return null;
  const lift = (p: [number, number, number]): [number, number, number] => [p[0], p[1] + 0.25, p[2]];
  return (
    <>
      {Object.values(plan.orders).map((o) => {
        const unit = battle.units.find((u) => u.id === o.unitId);
        if (!unit) return null;
        let cell = unit.cell;
        return o.steps.map((s, i) => {
          if (s.kind === 'move') {
            const pts = [cell, ...s.path].map((c) => lift(cellPosition(battle.field, c)));
            cell = s.path[s.path.length - 1] ?? cell;
            return (
              <Line
                key={`${o.unitId}-${i}`}
                points={pts}
                color="#60a5fa"
                lineWidth={3}
                dashed={false}
              />
            );
          }
          const t = targetOf(battle, s.target);
          if (!t) return null;
          const from = lift(cellPosition(battle.field, cell));
          const to = lift(cellPosition(battle.field, t.cell));
          const chance = hitChanceFrom(battle.field, unit.type, cell, t.cell, 'aimed');
          return (
            <group key={`${o.unitId}-${i}`}>
              <Line
                points={[from, to]}
                color="#f87171"
                lineWidth={2}
                dashed
                dashSize={0.3}
                gapSize={0.2}
              />
              <TextSprite
                text={`${chance}%`}
                color="#fecaca"
                height={0.5}
                position={[to[0], to[1] + 1.6, to[2]]}
                bold
              />
            </group>
          );
        });
      })}
    </>
  );
}

function PlanningLayer({ battle }: { battle: BattleState }) {
  const plan = useGameStore((s) => s.battlePlan);
  const clickCell = useGameStore((s) => s.clickBattleCell);
  const selected = plan?.selected ? battle.units.find((u) => u.id === plan.selected) : undefined;
  const planned = useMemo(
    () => (selected ? plannedBattle(battle, plan?.orders[selected.id]) : battle),
    [battle, plan, selected],
  );
  const reach = useMemo(() => {
    if (!selected || selected.owner !== 'player') return [];
    return [...battleReachable(planned, selected.id).keys()];
  }, [planned, selected]);
  const attackable = useMemo(() => {
    const me = selected && planned.units.find((u) => u.id === selected.id);
    if (!me || me.owner !== 'player' || me.ap < 1) return [];
    const cells: BattleCellId[] = [];
    for (const u of battle.units)
      if (u.owner !== 'player' && hitChanceFrom(battle.field, me.type, me.cell, u.cell) > 0)
        cells.push(u.cell);
    for (const s of battle.structures)
      if (s.owner !== 'player' && hitChanceFrom(battle.field, me.type, me.cell, s.cell) > 0)
        cells.push(s.cell);
    return cells;
  }, [battle, planned, selected]);
  const aimingTrait = plan?.aiming ? battleTrait(battle, plan.aiming) : undefined;
  const aimCells = useMemo(
    () => (aimingTrait ? abilityReach(battle, aimingTrait) : []),
    [battle, aimingTrait],
  );
  const plannedUses = Object.values(plan?.abilities ?? {}).map((u) => ({
    ability: u.ability,
    cells: abilityCells(battle, u),
  }));
  return (
    <>
      <HexMarks battle={battle} cells={aimCells} color="#f97316" opacity={0.22} />
      <AbilityMarks battle={battle} uses={plannedUses} opacity={0.45} />
      <HexMarks battle={battle} cells={reach} color="#3b82f6" opacity={0.35} />
      <HexMarks battle={battle} cells={attackable} color="#ef4444" opacity={0.5} />
      <PlanOverlay battle={battle} />
      {battle.units.map((u) => (
        <Figure
          key={u.id}
          id={u.id}
          anim={battleIdleAnim(battle, u.owner, u.cell)}
          owner={u.owner}
          type={u.type}
          pos={cellPosition(battle.field, u.cell)}
          hp={u.hp}
          selected={u.id === plan?.selected}
          onClick={() => clickCell(u.cell)}
        />
      ))}
      {battle.structures.map((s) => (
        <group key={s.id} onClick={(e) => (e.stopPropagation(), clickCell(s.cell))}>
          <Nest pos={cellPosition(battle.field, s.cell)} hp={s.hp} />
        </group>
      ))}
    </>
  );
}

function Tracers({ tracers }: { tracers: ReturnType<typeof samplePlayback>['tracers'] }) {
  return (
    <>
      {tracers.map((t, i) => (
        <Line
          key={i}
          points={[
            [t.from[0], t.from[1] + (t.turret ? TURRET_HOVER : 0.7), t.from[2]],
            [t.to[0], t.to[1] + 0.6, t.to[2]],
          ]}
          color={t.turret ? '#fb923c' : t.melee ? '#f472b6' : t.hit ? '#fde047' : '#94a3b8'}
          lineWidth={t.turret ? 4 : t.hit ? 3 : 1.5}
        />
      ))}
    </>
  );
}

function PlaybackLayer({
  battle,
  figures,
  sample,
}: {
  battle: BattleState;
  figures: FigureSample[];
  sample: ReturnType<typeof samplePlayback>;
}) {
  const playback = useGameStore((s) => s.battlePlayback);
  const anims = playbackAnims(playback, { ...sample, figures }, battle);
  return (
    <>
      {figures.map((f) => (
        <Figure
          key={f.id}
          id={f.id}
          anim={anims.get(f.id)}
          owner={f.owner}
          type={f.type}
          pos={f.pos}
          hp={f.hp}
          alpha={f.alpha}
        />
      ))}
      {battle.structures.map((s) => {
        const st = sample.structures.find((x) => x.id === s.id);
        if (!st || st.alpha <= 0) return null;
        return (
          <Nest key={s.id} pos={cellPosition(battle.field, s.cell)} hp={st.hp} alpha={st.alpha} />
        );
      })}
      <Tracers tracers={sample.tracers} />
      <AbilityMarks battle={battle} uses={sample.abilities} opacity={0.35} />
    </>
  );
}

export function BattleView() {
  const game = useGameStore((s) => s.game);
  const battleView = useGameStore((s) => s.battleView);
  const playback = useGameStore((s) => s.battlePlayback);
  const clickCell = useGameStore((s) => s.clickBattleCell);
  const live = game && battleView ? getBattle(game, battleView.battleId) : undefined;
  const [elapsed, setElapsed] = useState<number | null>(null);

  useFrame(() => {
    if (!playback) {
      if (elapsed !== null) setElapsed(null);
      return;
    }
    const t = ((performance.now() - playback.startedAt) / 1000) * TICKS_PER_SECOND;
    const next = t < playbackDuration(playback) ? t : null;
    if (next !== elapsed) setElapsed(next);
  });

  const playing = playback && elapsed !== null ? playbackBattle(playback, elapsed) : undefined;
  // An ended battle is gone from the state: keep showing its final round.
  const ended = playback?.rounds[playback.rounds.length - 1]?.after;
  const shown = playing ?? live ?? ended;
  const obstacles = useMemo(
    () =>
      shown
        ? shown.field.cells.flatMap((c, id) =>
            c?.obstacle ? [{ id, kind: c.obstacle, pos: cellPosition(shown.field, id) }] : [],
          )
        : [],
    [shown?.field], // eslint-disable-line react-hooks/exhaustive-deps -- the field never changes
  );
  if (!shown) return null;
  const sample = playing && playback && elapsed !== null ? samplePlayback(playback, elapsed) : null;
  const ground = cellHeight(shown.field, shown.field.patches[0]?.center ?? 0);

  return (
    <>
      <PerspectiveCamera makeDefault position={[0, 24, 24]} fov={45} near={0.1} far={500} />
      <color attach="background" args={['#0b1220']} />
      <ambientLight intensity={0.55} />
      <hemisphereLight args={['#dbeafe', '#3f3424', 0.6]} />
      <directionalLight position={[12, 25, 8]} intensity={2.2} />
      <OrbitControls
        makeDefault
        target={[0, ground, 0]}
        maxPolarAngle={1.35}
        minDistance={6}
        maxDistance={70}
      />
      <FieldMesh battle={shown} onCell={clickCell} />
      {obstacles.map((o) => (
        <Obstacle key={o.id} kind={o.kind} pos={o.pos} />
      ))}
      {(shown.field.traits ?? [])
        .filter((t) => t.kind === 'turret')
        .map((t) => (
          <Turret key={t.id} pos={cellPosition(shown.field, t.cell)} />
        ))}
      {sample ? (
        <PlaybackLayer battle={shown} figures={sample.figures} sample={sample} />
      ) : live ? (
        <PlanningLayer battle={live} />
      ) : (
        <PlaybackLayer
          battle={shown}
          figures={shown.units.map((u) => ({
            id: u.id,
            owner: u.owner,
            type: u.type,
            pos: cellPosition(shown.field, u.cell),
            hp: u.hp,
            alpha: 1,
          }))}
          sample={{
            round: undefined,
            tick: 0,
            figures: [],
            tracers: [],
            structures: shown.structures.map((s) => ({ id: s.id, hp: s.hp, alpha: 1 })),
            abilities: [],
          }}
        />
      )}
    </>
  );
}
