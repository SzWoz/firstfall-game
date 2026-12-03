import { Line, OrbitControls, PerspectiveCamera } from '@react-three/drei';
import { useFrame, type ThreeEvent } from '@react-three/fiber';
import { getBattle } from '@firstfall/sim/battle/engage';
import { axialOf, cellIdOf, patchCells } from '@firstfall/sim/battle/field';
import { HEX_DIRS, hexAdd, hexScale, type Axial } from '@firstfall/sim/battle/hexgrid';
import { PATCH_RULES } from '@firstfall/sim/data/battlefield';
import { districtLevel, districtSlots } from '@firstfall/sim/queries';
import {
  abilityCells,
  abilityReach,
  battleReachable,
  battleTrait,
  hitChanceFrom,
  targetOf,
} from '@firstfall/sim/battle/query';
import { UNITS } from '@firstfall/sim/data/units';
import type {
  BattleAbilityId,
  BattleCellId,
  BattleField,
  BattleState,
  Owner,
  PlanetMap,
  UnitTypeId,
} from '@firstfall/sim/types';
import { Suspense, useEffect, useMemo, useRef, useState } from 'react';
import { DoubleSide, LineBasicMaterial, type Group } from 'three';
import { buildingModel } from '../models/buildings';
import { Model, ModelClock } from '../models/Model';
import { DEFAULT_PALETTE } from '../models/palette';
import { createTerrainMaterial } from '../planet/terrainMaterial';
import { useGroundTextures } from '../terrain/textureArrays';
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
  cellPosition,
  playbackBattle,
  playbackDuration,
  samplePlayback,
  type FigureSample,
} from './layout';
import { buildDecor } from './decor';
import { FOG, createBattleWaterMaterial, createSkyMaterial, setBattleWaterTime } from './scene';
import {
  BATTLE_MODEL_SCALE,
  blockModel,
  gateModel,
  nestModel,
  ventModel,
  wallSegmentModel,
} from './structures';
import {
  BATTLE_ELEV_SCALE,
  BATTLE_HEX_SIZE,
  battleTerrain,
  fieldKey,
  knownTerrain,
  terrainRaycast,
  worldToAxial,
  type BattleTerrain,
} from './terrain';

/** Closest zoom (world units): a close-up of one squad. */
const MIN_CAMERA_DISTANCE = 2.2;
/** Farthest zoom (world units): the whole field. */
const MAX_CAMERA_DISTANCE = 55 * BATTLE_HEX_SIZE;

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

const PALETTE = DEFAULT_PALETTE;
const noRaycast = () => null;

/** Ground materials per snow-line latitude (shared textures; compiled once each). */
const groundMaterials = new Map<number, ReturnType<typeof createTerrainMaterial>>();

/** The continuous ground: clicks raycast it and map the hit to the nearest hex center. */
function Ground({
  terrain,
  onCell,
}: {
  terrain: BattleTerrain;
  onCell: (c: BattleCellId) => void;
}) {
  const textures = useGroundTextures();
  const raycast = useMemo(() => terrainRaycast(terrain), [terrain]);
  const lat = Math.round(terrain.latitude * 20) / 20;
  let material = groundMaterials.get(lat);
  if (!material) {
    material = createTerrainMaterial(textures, 0, {
      flat: { latitude: lat },
      detail: 0.32,
      textureScale: 2.2,
      // The field is drawn scaled up (BATTLE_HEX_SIZE): bump strength is per world unit.
      relief: 0.35 * BATTLE_HEX_SIZE,
      // In-patch lifts (hill domes, ridges) are extra relief, not altitude: rock and snow
      // lines sit higher than on the globe.
      landScale: BATTLE_ELEV_SCALE * 1.6,
    });
    groundMaterials.set(lat, material);
  }
  return (
    <mesh
      geometry={terrain.ground}
      material={material}
      raycast={raycast}
      onClick={(e: ThreeEvent<MouseEvent>) => {
        e.stopPropagation();
        if (e.delta > CLICK_DRAG_TOLERANCE) return;
        // The hit in field units (the field group is scaled by BATTLE_HEX_SIZE).
        const p = e.object.worldToLocal(e.point.clone());
        const id = cellIdOf(terrain.field, worldToAxial(p.x, p.z));
        if (id !== undefined) onCell(id);
      }}
    />
  );
}

const GRID_MATERIAL = new LineBasicMaterial({
  color: '#f1f5ff',
  transparent: true,
  opacity: 0.32,
  depthWrite: false,
});

function Water({ terrain }: { terrain: BattleTerrain }) {
  const material = useMemo(() => createBattleWaterMaterial(), []);
  useEffect(() => () => material.dispose(), [material]);
  useFrame(({ clock }) => setBattleWaterTime(material, clock.elapsedTime));
  return <mesh geometry={terrain.water} material={material} raycast={noRaycast} renderOrder={1} />;
}

function Sky() {
  const material = useMemo(() => createSkyMaterial(), []);
  useEffect(() => () => material.dispose(), [material]);
  return (
    <mesh material={material} raycast={noRaycast} frustumCulled={false} renderOrder={-1}>
      <sphereGeometry args={[400 * BATTLE_HEX_SIZE, 32, 16]} />
    </mesh>
  );
}

/** Trees, rocks, reeds and the like, built once per field. */
function Decor({ terrain }: { terrain: BattleTerrain }) {
  const decor = useMemo(() => buildDecor(terrain), [terrain]);
  useEffect(() => () => decor.dispose(), [decor]);
  return (
    <group>
      {decor.meshes.map((m) => (
        <primitive key={m.uuid} object={m} />
      ))}
    </group>
  );
}

interface PlacedModel {
  key: string;
  spec: ReturnType<typeof wallSegmentModel>;
  pos: [number, number, number];
  yaw: number;
  seed: number;
}

/**
 * Built obstacles as models: district buildings (the slot's building, at its tier), wall
 * segments along their ring, gate pylons, vent stacks. Visual only.
 */
function structureModels(
  field: BattleField,
  map: PlanetMap | undefined,
  terrain: BattleTerrain,
): PlacedModel[] {
  const out: PlacedModel[] = [];
  const center = (patch: number): Axial => axialOf(field, field.patches[patch]?.center ?? 0);
  const place = (id: BattleCellId, toward: Axial) => {
    const [x, , z] = cellPosition(field, id);
    const a = axialOf(field, id);
    const dx = Math.sqrt(3) * (toward.q - a.q + (toward.r - a.r) / 2);
    const dz = 1.5 * (toward.r - a.r);
    // Lowest ground under the footprint, so nothing floats on a slope.
    let y = Infinity;
    for (let k = 0; k < 6; k++) {
      const ang = (k / 6) * Math.PI * 2;
      y = Math.min(y, terrain.height(x + 0.6 * Math.cos(ang), z + 0.6 * Math.sin(ang)));
    }
    return {
      pos: [x, Math.min(y, terrain.height(x, z)) - 0.03, z] as [number, number, number],
      yaw: Math.atan2(dx, dz),
    };
  };
  const named = new Set<BattleCellId>();
  field.patches.forEach((p, i) => {
    const tile = map?.tiles[p.mapCell];
    if (!tile?.district) return;
    const slots = districtSlots(tile);
    const c = center(i);
    slots.forEach((b, s) => {
      if (!b) return;
      const dir = HEX_DIRS[Math.floor((6 * s) / slots.length) % 6] as Axial;
      const id = cellIdOf(field, hexAdd(c, hexScale(dir, PATCH_RULES.district.buildingRing)));
      if (id === undefined || field.cells[id]?.obstacle !== 'building') return;
      named.add(id);
      out.push({
        key: `b${id}`,
        spec: buildingModel(b, districtLevel(tile), PALETTE),
        ...place(id, c),
        seed: (id % 97) / 97,
      });
    });
  });
  const gates = new Set((field.traits ?? []).flatMap((t) => t.gates ?? []));
  field.cells.forEach((cell, id) => {
    if (!cell) return;
    const c = center(cell.patch);
    if (cell.obstacle === 'building' && !named.has(id)) {
      const tile = map?.tiles[field.patches[cell.patch]?.mapCell ?? -1];
      out.push({
        key: `g${id}`,
        spec: blockModel(PALETTE, tile ? districtLevel(tile) : 2),
        ...place(id, c),
        seed: (id % 89) / 89,
      });
    } else if (cell.obstacle === 'wall' || gates.has(id)) {
      const pl = place(id, c);
      const [x, , z] = cellPosition(field, id);
      // Along the ring: the outer face looks away from the patch center.
      out.push({
        key: `w${id}`,
        spec: cell.obstacle === 'wall' ? wallSegmentModel(PALETTE) : gateModel(PALETTE),
        pos: [x, terrain.height(x, z) - 0.04, z],
        yaw: pl.yaw + Math.PI,
        seed: (id % 83) / 83,
      });
    } else if (cell.obstacle === 'vent') {
      out.push({ key: `v${id}`, spec: ventModel(), ...place(id, c), seed: (id % 79) / 79 });
    }
  });
  return out;
}

function StructureModels({ models }: { models: PlacedModel[] }) {
  return (
    <>
      {models.map((m) => (
        <group key={m.key} position={m.pos} rotation={[0, m.yaw, 0]} scale={BATTLE_MODEL_SCALE}>
          <Model spec={m.spec} seed={m.seed} />
        </group>
      ))}
    </>
  );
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
  // A destroyed nest sinks and shrinks away.
  const k = 0.3 + 0.7 * alpha;
  return (
    <group position={pos}>
      <group position={[0, -0.05 - (1 - alpha) * 0.6, 0]} scale={BATTLE_MODEL_SCALE * k}>
        <Model spec={nestModel()} seed={0.37} />
      </group>
      {/* Click target (the model itself takes no clicks). */}
      <mesh position={[0, 0.5, 0]}>
        <sphereGeometry args={[0.9, 10, 8]} />
        <meshBasicMaterial visible={false} />
      </mesh>
      <TextSprite text={`Nest ${hp}`} color="#e9d5ff" height={0.45} position={[0, 2.1, 0]} />
    </group>
  );
}

/** Cells highlighted by hexes draped over the ground (one geometry per set of cells). */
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
  const terrain = knownTerrain(battle.field);
  const key = cells.join(',');
  const geometry = useMemo(
    () => (terrain && cells.length > 0 ? terrain.drape(cells) : null),
    // eslint-disable-next-line react-hooks/exhaustive-deps -- keyed by the cell list
    [terrain, key],
  );
  useEffect(() => () => geometry?.dispose(), [geometry]);
  if (!geometry) return null;
  return (
    <mesh geometry={geometry} raycast={noRaycast} renderOrder={2}>
      <meshBasicMaterial
        color={color}
        transparent
        opacity={opacity}
        depthWrite={false}
        polygonOffset
        polygonOffsetFactor={-2}
        polygonOffsetUnits={-4}
        toneMapped={false}
      />
    </mesh>
  );
}

/** Points along the ground from cell to cell (paths follow the relief). */
function groundPath(field: BattleField, cells: BattleCellId[], lift: number) {
  const pts: [number, number, number][] = [];
  const t = knownTerrain(field);
  cells.forEach((c, i) => {
    const p = cellPosition(field, c);
    if (i > 0) {
      const q = cellPosition(field, cells[i - 1] as BattleCellId);
      for (let k = 1; k < 4; k++) {
        const x = q[0] + ((p[0] - q[0]) * k) / 4;
        const z = q[2] + ((p[2] - q[2]) * k) / 4;
        pts.push([x, (t?.top(x, z) ?? 0) + lift, z]);
      }
    }
    pts.push([p[0], p[1] + lift, p[2]]);
  });
  return pts;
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
            const pts = groundPath(battle.field, [cell, ...s.path], 0.25);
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
  const planetId = shown?.planetId;
  const map = game?.system.planets.find((p) => p.id === planetId)?.map;
  const key = shown ? fieldKey(shown.field) : '';
  // Built once per field (it never changes during a battle; rounds clone it).
  const terrain = useMemo(
    () => (shown ? battleTerrain(shown.field, map) : undefined),
    // eslint-disable-next-line react-hooks/exhaustive-deps -- keyed by the field's fingerprint
    [key, map?.detailSeed],
  );
  const models = useMemo(
    () => (shown && terrain ? structureModels(shown.field, map, terrain) : []),
    // eslint-disable-next-line react-hooks/exhaustive-deps -- the field never changes
    [terrain],
  );
  // Cells a turret covers get a faint warm tint.
  const turretCells = useMemo(
    () =>
      shown
        ? (shown.field.traits ?? [])
            .filter((t) => t.kind === 'turret')
            .flatMap((t) => patchCells(shown.field, t.patch))
        : [],
    // eslint-disable-next-line react-hooks/exhaustive-deps -- the field never changes
    [terrain],
  );
  if (!shown || !terrain) return null;
  const sample = playing && playback && elapsed !== null ? samplePlayback(playback, elapsed) : null;
  // Ground height at the field's center, in world units.
  const ground = terrain.cellTop(shown.field.patches[0]?.center ?? 0) * BATTLE_HEX_SIZE;
  const H = BATTLE_HEX_SIZE;

  return (
    <>
      <PerspectiveCamera
        key={`cam-${shown.id}`}
        makeDefault
        position={[0, ground + 15 * H, 12 * H]}
        fov={45}
        near={0.1}
        far={900 * H}
      />
      <color attach="background" args={[FOG.color]} />
      <fog attach="fog" args={[FOG.color, FOG.near * H, FOG.far * H]} />
      <Sky />
      <ambientLight intensity={0.12} />
      <hemisphereLight args={['#bcd4ff', '#2a2118', 0.7]} />
      <directionalLight position={[-40 * H, 45 * H, 18 * H]} intensity={3} color="#fff4e0" />
      <ModelClock />
      <OrbitControls
        key={`orbit-${shown.id}`}
        makeDefault
        target={[0, ground, 0]}
        maxPolarAngle={1.36}
        minDistance={MIN_CAMERA_DISTANCE}
        maxDistance={MAX_CAMERA_DISTANCE}
        zoomSpeed={3}
        panSpeed={1.2}
        zoomToCursor
        enableDamping
        dampingFactor={0.15}
      />
      {/* The field, in field units (hex circumradius 1). */}
      <group scale={H}>
        <Suspense fallback={null}>
          <Ground terrain={terrain} onCell={clickCell} />
          <Decor terrain={terrain} />
        </Suspense>
        <Water terrain={terrain} />
        <lineSegments
          geometry={terrain.lines}
          material={GRID_MATERIAL}
          raycast={noRaycast}
          renderOrder={2}
        />
        <StructureModels models={models} />
        <HexMarks battle={shown} cells={turretCells} color="#f97316" opacity={0.08} />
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
      </group>
    </>
  );
}
