/**
 * Natural dressing of the battlefield, standing on the terrain: trees, undergrowth, rocks,
 * reeds, crystals and brood mounds, drawn as a few instanced meshes per field. Obstacle cells
 * get the solid things (a stand of trees, a rock outcrop); open cells only low dressing
 * (bushes, stones, reeds), so what looks passable is passable. The margin around the field
 * continues each patch's biome. Visual only; the hash never feeds the sim.
 */
import {
  Color,
  ConeGeometry,
  CylinderGeometry,
  IcosahedronGeometry,
  InstancedMesh,
  Matrix4,
  MeshBasicMaterial,
  MeshStandardMaterial,
  Quaternion,
  SphereGeometry,
  SRGBColorSpace,
  Vector3,
  type BufferGeometry,
  type Material,
} from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import type { TerrainId } from '@firstfall/sim/types';
import { decorMesh, hash01, paint } from '../planet/scatter';
import { axialToWorld, type BattleTerrain } from './terrain';

/** Merges parts into one non-indexed geometry. */
function merged(parts: BufferGeometry[]): BufferGeometry {
  const geo = mergeGeometries(parts.map((p) => (p.index ? p.toNonIndexed() : p)));
  if (!geo) throw new Error('decor merge failed');
  return geo;
}

/** A lumpy, faceted blob: rocks, bushes, mounds (radius ~1, base flattened). */
function lumpGeometry(seed: number, detail: number, rough: number, flatBase: number) {
  const g = new IcosahedronGeometry(1, detail);
  const p = g.getAttribute('position');
  for (let i = 0; i < p.count; i++) {
    const x = p.getX(i);
    const y = p.getY(i);
    const z = p.getZ(i);
    // Same displacement for coincident vertices (keyed by rounded position).
    const key = Math.round(x * 97) * 7919 + Math.round(y * 97) * 104729 + Math.round(z * 97);
    const k = 1 - rough / 2 + rough * hash01(key, seed, 3);
    let ny = y * k;
    if (ny < -flatBase) ny = -flatBase + (ny + flatBase) * 0.2;
    p.setXYZ(i, x * k, ny, z * k);
  }
  const out = g.index ? g.toNonIndexed() : g;
  if (out !== g) g.dispose();
  out.computeVertexNormals();
  return paint(out, '#ffffff');
}

const TRUNK = '#5a4330';

/** Conifer of height ~1: a trunk and four stacked, overlapping cones. */
function coniferGeometry(variant: number): BufferGeometry {
  const parts: BufferGeometry[] = [
    paint(new CylinderGeometry(0.03, 0.045, 0.3, 6).translate(0, 0.15, 0), TRUNK),
  ];
  const tiers = 4 + variant;
  for (let i = 0; i < tiers; i++) {
    const f = i / tiers;
    const r = 0.27 * (1 - f * 0.78);
    const h = 0.34 - f * 0.1;
    const y = 0.18 + f * 0.68;
    const cone = new ConeGeometry(r, h, 8, 1, true).translate(0, y + h / 2, 0);
    cone.rotateY(i * 0.7);
    parts.push(paint(cone, new Color('#ffffff').multiplyScalar(0.85 + 0.15 * f)));
  }
  return merged(parts);
}

/** Broadleaf of height ~1: a trunk with two limbs and a crown of three lumps. */
function broadleafGeometry(variant: number): BufferGeometry {
  const trunk = new CylinderGeometry(0.035, 0.055, 0.5, 6).translate(0, 0.25, 0);
  const limbA = new CylinderGeometry(0.018, 0.026, 0.28, 5).translate(0, 0.14, 0);
  limbA.rotateZ(0.6);
  limbA.translate(0.02, 0.4, 0);
  const limbB = new CylinderGeometry(0.016, 0.024, 0.24, 5).translate(0, 0.12, 0);
  limbB.rotateZ(-0.55);
  limbB.translate(-0.02, 0.45, 0.02);
  const parts = [paint(trunk, TRUNK), paint(limbA, TRUNK), paint(limbB, TRUNK)];
  const lumps: [number, number, number, number][] = [
    [0, 0.72, 0, 0.27],
    [0.16, 0.62, 0.06, 0.2],
    [-0.14, 0.66, -0.08, 0.21],
    [0.02, 0.88, -0.04, 0.17],
  ];
  lumps.forEach(([x, y, z, r], i) => {
    const g = lumpGeometry(31 + variant * 7 + i, 1, 0.35, 0.8);
    g.scale(r, r * 0.85, r).translate(x, y, z);
    parts.push(g);
  });
  return merged(parts);
}

function reedGeometry(): BufferGeometry {
  const parts: BufferGeometry[] = [];
  for (let i = 0; i < 9; i++) {
    const h = 0.55 + 0.5 * hash01(i, 1, 1);
    const blade = new ConeGeometry(0.018, h, 3, 1, true).translate(0, h / 2, 0);
    const a = hash01(i, 2, 2) * Math.PI * 2;
    const r = 0.12 * Math.sqrt(hash01(i, 3, 3));
    blade.rotateZ((hash01(i, 4, 4) - 0.5) * 0.5);
    blade.rotateX((hash01(i, 5, 5) - 0.5) * 0.5);
    blade.translate(Math.cos(a) * r, 0, Math.sin(a) * r);
    parts.push(paint(blade, '#ffffff'));
    if (i % 3 === 0) {
      const head = new CylinderGeometry(0.028, 0.028, 0.12, 5).translate(
        Math.cos(a) * r,
        h * 0.92,
        Math.sin(a) * r,
      );
      parts.push(paint(head, '#5a3d24'));
    }
  }
  return merged(parts);
}

/** A cluster of alien crystal spires (hexagonal prisms with pointed tips). */
function crystalGeometry(): BufferGeometry {
  const parts: BufferGeometry[] = [];
  for (let i = 0; i < 6; i++) {
    const h = i === 0 ? 1.5 : 0.5 + 0.7 * hash01(i, 9, 1);
    const r = i === 0 ? 0.16 : 0.07 + 0.06 * hash01(i, 9, 2);
    const prism = new CylinderGeometry(r, r * 1.1, h, 6).translate(0, h / 2, 0);
    const tip = new ConeGeometry(r, r * 2.2, 6).translate(0, h + r * 1.1, 0);
    const g = merged([prism, tip]);
    if (i > 0) {
      const a = (i / 5) * Math.PI * 2;
      g.rotateZ(0.35 + 0.3 * hash01(i, 9, 3));
      g.rotateY(a);
      g.translate(Math.cos(a) * 0.18, 0, -Math.sin(a) * 0.18);
    }
    parts.push(g);
  }
  return paint(merged(parts), '#ffffff');
}

interface Inst {
  m: Matrix4;
  c: Color;
}

const tmpQ = new Quaternion();
const tmpP = new Vector3();
const tmpS = new Vector3();
const UP = new Vector3(0, 1, 0);

/** Look of the dressing per biome. */
const ROCK_COLOR: Partial<Record<TerrainId, string>> = {
  mountains: '#7c756d',
  hills: '#857c6f',
  sand: '#b39a76',
  snow: '#9ea4ab',
  alienNest: '#5d4a5f',
  swamp: '#5f5a4c',
};

export interface DecorMeshes {
  meshes: InstancedMesh[];
  dispose(): void;
}

const geos = {
  conifer: coniferGeometry(0),
  broad: broadleafGeometry(0),
  rocks: [0, 1, 2, 3].map((s) => lumpGeometry(s + 1, 1, 0.55, 0.35)),
  bush: lumpGeometry(11, 1, 0.45, 0.4),
  reeds: reedGeometry(),
  crystal: crystalGeometry(),
  mound: lumpGeometry(21, 2, 0.5, 0.2),
  pod: new SphereGeometry(1, 8, 6),
};
const MATERIAL = new MeshStandardMaterial({
  vertexColors: true,
  flatShading: true,
  roughness: 0.92,
});
const CRYSTAL_MATERIAL = new MeshStandardMaterial({
  vertexColors: true,
  flatShading: true,
  roughness: 0.25,
  metalness: 0.1,
  emissive: new Color('#0e7490'),
  emissiveIntensity: 1.1,
  transparent: true,
  opacity: 0.9,
});
const POD_MATERIAL = new MeshBasicMaterial({ color: '#e879f9', toneMapped: false });

/** Decoration materials (for the shader warm-up). */
export const DECOR_MATERIALS: Material[] = [MATERIAL, CRYSTAL_MATERIAL, POD_MATERIAL];

export function buildDecor(t: BattleTerrain): DecorMeshes {
  const lists: Record<string, Inst[]> = {};
  const add = (kind: string, m: Matrix4, c: Color) => (lists[kind] ??= []).push({ m, c });

  /** Places something on dry ground at (x, z); false if it would stand in water. */
  const stand = (
    kind: string,
    x: number,
    z: number,
    yaw: number,
    s: number,
    sy: number,
    color: Color,
    sink = 0.05,
    tilt?: [number, number],
  ): boolean => {
    const h = t.height(x, z);
    if (t.waterAt(x, z) > h - 0.02) return false;
    tmpQ.setFromAxisAngle(UP, yaw);
    if (tilt) {
      const tq = new Quaternion().setFromAxisAngle(new Vector3(1, 0, 0), tilt[0]);
      tq.multiply(new Quaternion().setFromAxisAngle(new Vector3(0, 0, 1), tilt[1]));
      tmpQ.multiply(tq);
    }
    add(kind, new Matrix4().compose(tmpP.set(x, h - sink, z), tmpQ, tmpS.set(s, sy, s)), color);
    return true;
  };
  /** Places something standing in shallow water or on wet ground (reeds). */
  const wade = (kind: string, x: number, z: number, yaw: number, s: number, color: Color) => {
    const h = t.height(x, z);
    const w = t.waterAt(x, z);
    if (w - h > 0.3) return;
    tmpQ.setFromAxisAngle(UP, yaw);
    add(kind, new Matrix4().compose(tmpP.set(x, h - 0.03, z), tmpQ, tmpS.set(s, s, s)), color);
  };

  for (const vc of t.cells) {
    const key = (vc.q + 512) * 1024 + (vc.r + 512);
    const h = (i: number, salt: number) => hash01(key, i, salt + t.seed);
    const [cx, cz] = axialToWorld(vc.q, vc.r);
    const c = vc.cell;
    if (c.blocked) continue;
    const spot = (i: number, radius: number): [number, number] => {
      const a = h(i, 1) * Math.PI * 2;
      const r = radius * Math.sqrt(h(i, 2));
      return [cx + Math.cos(a) * r, cz + Math.sin(a) * r];
    };
    const terrain = c.terrain;
    const grove = vc.tile?.feature === 'fertileGrove';
    const margin = vc.id === undefined;
    const obstacle = margin ? undefined : c.obstacle;
    const rockColor = (i: number) =>
      new Color(ROCK_COLOR[terrain] ?? '#827a6f').multiplyScalar(0.8 + 0.35 * h(i, 9));
    const treeColor = (i: number, swamp: boolean) =>
      new Color().setHSL(
        (grove ? 0.22 : swamp ? 0.17 : 0.25) + 0.1 * h(i, 5),
        swamp ? 0.35 : grove ? 0.55 : 0.45,
        (grove ? 0.3 : swamp ? 0.2 : 0.17) + 0.1 * h(i, 6),
        SRGBColorSpace,
      );
    const tree = (i: number, radius: number, size: number, swamp = false) => {
      const [x, z] = spot(i, radius);
      const conifer = h(i, 7) < (grove ? 0.1 : swamp ? 0.15 : 0.55);
      const s = size * (0.75 + 0.5 * h(i, 3));
      stand(
        conifer ? 'conifer' : 'broad',
        x,
        z,
        h(i, 4) * 6.3,
        s,
        s * (0.85 + 0.35 * h(i, 8)),
        treeColor(i, swamp),
        0.1,
      );
    };
    const bush = (i: number, radius: number, size: number) => {
      const [x, z] = spot(i, radius);
      const s = size * (0.6 + 0.6 * h(i, 3));
      stand(
        'bush',
        x,
        z,
        h(i, 4) * 6.3,
        s,
        s * 0.7,
        new Color().setHSL(0.24 + 0.07 * h(i, 5), 0.5, 0.16 + 0.07 * h(i, 6), SRGBColorSpace),
        0.05 * s,
      );
    };
    const stone = (i: number, radius: number, size: number, tall = 1) => {
      const [x, z] = spot(i, radius);
      const s = size * (0.6 + 0.7 * h(i, 3));
      const v = Math.floor(h(i, 10) * 4);
      stand(
        `rock${v}`,
        x,
        z,
        h(i, 4) * 6.3,
        s,
        s * tall * (0.7 + 0.5 * h(i, 11)),
        rockColor(i),
        s * 0.25,
        [(h(i, 12) - 0.5) * 0.4, (h(i, 13) - 0.5) * 0.4],
      );
    };
    const reeds = (i: number, radius: number) => {
      const [x, z] = spot(i, radius);
      wade(
        'reeds',
        x,
        z,
        h(i, 4) * 6.3,
        0.55 + 0.45 * h(i, 3),
        new Color().setHSL(0.15 + 0.06 * h(i, 5), 0.4, 0.36 + 0.1 * h(i, 6), SRGBColorSpace),
      );
    };

    // Obstacles first: the solid things.
    switch (obstacle) {
      case 'tree': {
        const swamp = terrain === 'swamp';
        const n = swamp ? 1 : 2;
        for (let i = 0; i < n; i++) tree(i, 0.55, swamp ? 1.9 : 2.1);
        bush(10, 0.7, 0.28);
        continue;
      }
      case 'boulder':
        stone(0, 0.2, 0.62, 0.8);
        stone(1, 0.75, 0.28);
        stone(2, 0.75, 0.22);
        continue;
      case 'rock':
        stone(0, 0.25, 0.8, 1.8);
        stone(1, 0.55, 0.62, 1.5);
        stone(2, 0.7, 0.4, 1.1);
        continue;
      case 'crystal': {
        const [x, z] = spot(0, 0.2);
        stand('crystal', x, z, h(0, 4) * 6.3, 0.9 + 0.3 * h(0, 3), 1, new Color('#7dd3fc'), 0.05);
        stone(1, 0.7, 0.25);
        continue;
      }
      case 'mound': {
        const [x, z] = spot(0, 0.15);
        const s = 0.7 + 0.2 * h(0, 3);
        stand(
          'mound',
          x,
          z,
          h(0, 4) * 6.3,
          s,
          s * 0.75,
          new Color('#5b3b55').multiplyScalar(0.85 + 0.3 * h(0, 5)),
          0.15,
        );
        for (let i = 1; i < 5; i++) {
          const a = h(i, 1) * Math.PI * 2;
          const px = x + Math.cos(a) * s * 0.7;
          const pz = z + Math.sin(a) * s * 0.7;
          stand(
            'pod',
            px,
            pz,
            0,
            0.09 + 0.05 * h(i, 2),
            0.12,
            new Color('#ffffff'),
            -0.12 - 0.15 * h(i, 3),
          );
        }
        continue;
      }
      case 'vent':
      case 'building':
      case 'wall':
        continue; // Models (see BattleView).
      default:
        break;
    }

    // Open ground (and the margin): low dressing only on the field, denser in the margin.
    const far = vc.dist;
    switch (terrain) {
      case 'forest': {
        if (margin) {
          // The forest goes on beyond the field.
          const n = far <= 2 ? 1 : far <= 4 ? 2 : 3;
          for (let i = 0; i < n; i++) tree(i, 0.9, 3.4);
        } else if (c.slow) {
          for (let i = 0; i < 2; i++) bush(i, 0.75, 0.3);
        } else if (h(0, 20) < 0.3) bush(0, 0.8, 0.25);
        if (grove && !margin) bush(5, 0.6, 0.4);
        break;
      }
      case 'swamp': {
        if (margin) {
          if (h(0, 21) < 0.35) tree(0, 0.8, 2.4, true);
          for (let i = 1; i < 3; i++) reeds(i, 0.9);
        } else {
          const n = c.slow ? 4 : 2;
          for (let i = 0; i < n; i++) reeds(i, 0.85);
        }
        break;
      }
      case 'plains': {
        if (margin) {
          if (h(0, 22) < 0.08) tree(0, 0.8, 3.0);
          if (h(1, 22) < 0.35) bush(1, 0.8, 0.45);
          if (h(2, 22) < 0.1) stone(2, 0.8, 0.35);
        } else {
          if (h(1, 22) < 0.22) bush(1, 0.8, 0.32);
          if (h(2, 22) < 0.12) stone(2, 0.8, 0.14);
        }
        if (grove && !margin && h(3, 22) < 0.4) bush(3, 0.7, 0.4);
        break;
      }
      case 'hills': {
        if (margin) {
          if (h(0, 23) < 0.3) stone(0, 0.8, 0.6, 1.2);
          if (h(1, 23) < 0.3) bush(1, 0.8, 0.45);
          if (h(4, 23) < 0.06) tree(4, 0.8, 2.8);
        } else {
          if (h(0, 23) < 0.3) stone(0, 0.8, 0.16);
          if (h(1, 23) < 0.18) bush(1, 0.8, 0.3);
        }
        break;
      }
      case 'mountains': {
        if (margin) {
          if (h(0, 24) < 0.25) stone(0, 0.7, 0.6, 1.3);
        } else if (h(0, 24) < 0.45) stone(0, 0.8, 0.18);
        break;
      }
      case 'sand':
      case 'snow': {
        if (h(0, 25) < (margin ? 0.2 : 0.1)) stone(0, 0.8, margin ? 0.5 : 0.15);
        break;
      }
      case 'alienNest': {
        if (h(0, 26) < 0.25) stone(0, 0.8, 0.2);
        break;
      }
      default:
        break;
    }
    // River banks: reeds along the water, stepping stones at the ford.
    if (!margin && c.river) {
      if (vc.id !== undefined && t.fords.has(vc.id))
        for (let i = 0; i < 6; i++) {
          const [x, z] = spot(30 + i, 0.8);
          const s = 0.16 + 0.1 * h(30 + i, 3);
          const v = Math.floor(h(30 + i, 10) * 4);
          const y = t.height(x, z);
          tmpQ.setFromAxisAngle(UP, h(30 + i, 4) * 6.3);
          add(
            `rock${v}`,
            new Matrix4().compose(tmpP.set(x, y, z), tmpQ, tmpS.set(s * 1.4, s * 0.6, s)),
            rockColor(30 + i),
          );
        }
      else for (let i = 0; i < 2; i++) reeds(40 + i, 0.95);
    }
  }

  const meshes: InstancedMesh[] = [];
  const make = (kind: string, geo: BufferGeometry, mat: Material) => {
    const list = lists[kind];
    if (!list || list.length === 0) return;
    const mesh = new InstancedMesh(geo, mat, list.length);
    list.forEach((it, i) => {
      mesh.setMatrixAt(i, it.m);
      mesh.setColorAt(i, it.c);
    });
    meshes.push(decorMesh(mesh));
  };
  make('conifer', geos.conifer, MATERIAL);
  make('broad', geos.broad, MATERIAL);
  geos.rocks.forEach((g, v) => make(`rock${v}`, g, MATERIAL));
  make('bush', geos.bush, MATERIAL);
  make('reeds', geos.reeds, MATERIAL);
  make('crystal', geos.crystal, CRYSTAL_MATERIAL);
  make('mound', geos.mound, MATERIAL);
  make('pod', geos.pod, POD_MATERIAL);
  // Shared geometries and materials stay; only the instance buffers go.
  return { meshes, dispose: () => meshes.forEach((m) => m.dispose()) };
}
