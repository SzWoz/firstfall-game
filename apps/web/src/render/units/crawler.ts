/**
 * Crawler: a brood of five alien lantern-crawlers of different sizes and colorings. Not an
 * insect: a fused, eyeless hull under lopsided, overlapping chitin shells with a ridge of
 * spines down one side only, a glowing bladder sac caged in chitin bands on the back
 * (translucent membrane over a pulsing core), bioluminescent veins along the flanks, a
 * translucent frill fin on one flank, a vertically split jaw whose two halves open sideways
 * over rows of teeth and a lit gullet, two uneven sensory stalks with glowing bulbs, rows of
 * sensory pits instead of eyes, a pair of folded raptorial hooks, and six many-jointed legs
 * (hip, knee, ankle) ending in curved claws. Fixed creature colors (fauna has no palette).
 */
import { mix, shade, type ModelBuilder, type V3 } from '../models/kit';
import { envelope, ramp, wobble, type ClipCtx, type ClipSet, type Pose } from './animations';
import { RigBuilder, type FigureBuilder } from './rig';
import { defineUnitModel } from './types';

const LEG_ROLES = [
  ['l0', 'l0k', 'l0f'],
  ['l1', 'l1k', 'l1f'],
  ['l2', 'l2k', 'l2f'],
  ['l3', 'l3k', 'l3f'],
  ['l4', 'l4k', 'l4f'],
  ['l5', 'l5k', 'l5f'],
] as const;

const ROLES = [
  'root',
  'body',
  'abdomen',
  'sac',
  'head',
  'jawL',
  'jawR',
  'stalkL',
  'stalkR',
  'clawL',
  'hookL',
  'clawR',
  'hookR',
  ...LEG_ROLES.flat(),
] as const;
type R = (typeof ROLES)[number];
type P = Pose<R>;

const PI = Math.PI;

/** Legs: side (-1 left, +1 right), z of the hip, how far the leg is turned fore (+) or aft. */
const LEGS: [number, number, number][] = [
  [-1, 0.15, 0.5],
  [-1, -0.0, 0.0],
  [-1, -0.15, -0.5],
  [1, 0.15, 0.5],
  [1, -0.0, 0.0],
  [1, -0.15, -0.5],
];
/**
 * Fore-aft lever of a leg turning at the hip (meters): the foot's horizontal reach from the hip
 * (thigh and shin, see `legs`) times the mean cosine of the legs' fore / aft turn.
 */
const LEG_REACH = 0.42 * 0.92;
/** Tripod gait: left front, right middle and left rear step together, then the others. */
const TRIPOD_A = new Set([0, 4, 2]);

interface Scheme {
  chitin: string;
  shell: string;
  bone: string;
  glow: string;
  membrane: string;
}

/** Colorings of the brood: deep chitin, lighter shells, pale spines, the bioluminescence. */
const SCHEMES: Scheme[] = [
  { chitin: '#2b2447', shell: '#5d4a8c', bone: '#ddd3bd', glow: '#43ffe6', membrane: '#7fe9ff' },
  { chitin: '#1f3a3d', shell: '#3a7069', bone: '#e2d6aa', glow: '#a4ff4f', membrane: '#c7ff9a' },
  { chitin: '#3d2034', shell: '#83395d', bone: '#ecd0b8', glow: '#ff54d6', membrane: '#ffa6ec' },
  { chitin: '#252c42', shell: '#46639a', bone: '#d3dcea', glow: '#5cc2ff', membrane: '#a8dcff' },
  { chitin: '#33301f', shell: '#6f6a43', bone: '#efe4b6', glow: '#d6ff3c', membrane: '#eeff9a' },
];

/** The brood (meters, front +z): place, size and coloring of each crawler. */
const BROOD: { at: V3; s: number; scheme: number }[] = [
  { at: [0, 0, 0.35], s: 1.22, scheme: 0 },
  { at: [-1.02, 0, -0.18], s: 0.95, scheme: 1 },
  { at: [1.0, 0, -0.3], s: 1.0, scheme: 2 },
  { at: [-0.4, 0, -1.08], s: 0.74, scheme: 3 },
  { at: [0.62, 0, -1.12], s: 0.68, scheme: 4 },
];

const ICHOR = '#7dffd2';

/** A row of spines along a path (each a cone leaning back and out). */
function spines(b: ModelBuilder, color: string, pts: V3[], r: number, h: number, lean: V3) {
  pts.forEach((at, i) => {
    const k = 1 - (i / Math.max(1, pts.length - 1)) * 0.45;
    b.cone('body', color, r * k, h * k, { at, rot: lean, seg: 5 });
  });
}

function hull(f: FigureBuilder<R>, s: Scheme, left: boolean) {
  const veinBlink = (i: number) => ({ mode: 'pulse' as const, speed: 0.55, phase: i * 0.17 });
  f.bone('body', null, [0, 0.46, 0], (b) => {
    b.loft(
      'body',
      s.chitin,
      [
        { at: [0, 0.02, -0.18], r: [0.2, 0.15] },
        { at: [0, 0.04, -0.04], r: [0.23, 0.165] },
        { at: [0, 0.04, 0.12], r: [0.215, 0.15] },
        { at: [0, 0.015, 0.26], r: [0.15, 0.11] },
        { at: [0, -0.005, 0.33], r: [0.1, 0.08] },
      ],
      { seg: 16, power: 2.2 },
    );
    // Ventral plates: pale, ribbed.
    for (let i = 0; i < 4; i++)
      b.loft(
        'body',
        shade(s.bone, 0.62),
        [
          { at: [0, -0.1, 0.22 - i * 0.1], r: [0.12 - i * 0.005, 0.05] },
          { at: [0, -0.115, 0.17 - i * 0.1], r: [0.14 - i * 0.005, 0.055] },
        ],
        { seg: 10, power: 2.4 },
      );
    // Lopsided shells over the shoulders: a big one on one side, a smaller one on the other.
    const big = left ? -1 : 1;
    b.dome('body', s.shell, 0.2, {
      at: [0.05 * big, 0.1, 0.1],
      rot: [0.18, -0.25 * big, 0.2 * big],
      scale: [1.05, 0.48, 0.85],
      seg: 7,
      rings: 3,
      flat: true,
    });
    b.dome('body', shade(s.shell, 0.8), 0.14, {
      at: [-0.12 * big, 0.1, 0.17],
      rot: [0.12, 0.35 * big, -0.25 * big],
      scale: [1, 0.5, 0.9],
      seg: 6,
      rings: 2,
      flat: true,
    });
    b.dome('body', shade(s.shell, 1.15), 0.12, {
      at: [0.0, 0.135, -0.05],
      rot: [-0.1, 0.4, 0],
      scale: [1.15, 0.4, 0.7],
      seg: 7,
      rings: 2,
      flat: true,
    });
    // Bioluminescent spots scattered over the big shell (a different pattern on every one).
    for (let i = 0; i < 6; i++) {
      const th = b.range(0, PI * 2);
      const ph = b.range(0.25, 0.9);
      b.sphere('lights', s.glow, b.range(0.008, 0.016), {
        at: [
          0.05 * big + 0.2 * 1.05 * Math.sin(ph) * Math.cos(th),
          0.1 + 0.2 * 0.5 * Math.cos(ph) + 0.012,
          0.1 + 0.2 * 0.85 * Math.sin(ph) * Math.sin(th),
        ],
        seg: 5,
        blink: { mode: 'pulse', speed: 0.3 + 0.1 * i, phase: i * 0.2 },
      });
    }
    // A ridge of spines down the big shell's side only.
    spines(
      b,
      s.bone,
      [
        [0.13 * big, 0.17, 0.2],
        [0.15 * big, 0.17, 0.1],
        [0.16 * big, 0.16, 0.0],
        [0.16 * big, 0.14, -0.1],
      ],
      0.022,
      0.12,
      [-0.9, 0, -0.5 * big],
    );
    // A translucent sail on the back, leaning to one side: bone rays with lit tips, membrane
    // stretched between them.
    {
      const rays: [number, number][] = [
        [-0.16, 0.08],
        [-0.08, 0.17],
        [0.0, 0.22],
        [0.08, 0.19],
        [0.15, 0.11],
      ];
      b.group({ at: [-0.03 * big, 0.15, 0.07], rot: [0, PI / 2, 0.35 * big] }, (g) => {
        g.plate(
          'glass',
          s.membrane,
          [[0.19, 0] as [number, number], ...rays.slice().reverse(), [-0.2, 0]],
          0.006,
        );
        rays.forEach(([x, h], i) => {
          g.strut('body', s.bone, [x * 0.8, -0.01, 0], [x, h, 0], 0.014, { round: true });
          g.sphere('lights', s.glow, 0.011, {
            at: [x, h, 0],
            seg: 6,
            blink: { mode: 'pulse', speed: 0.5, phase: i * 0.18 },
          });
          g.strip(s.glow, [x * 0.82, 0.02, 0.004], [x * 0.97, h * 0.85, 0.004], 0.0035);
        });
      });
    }
    // Sensory pits along the flanks and the glowing veins between the plates.
    for (const sx of [-1, 1]) {
      b.hose(
        'lights',
        s.glow,
        [
          [0.2 * sx, 0.02, 0.2],
          [0.22 * sx, 0.06, 0.06],
          [0.225 * sx, 0.02, -0.06],
          [0.2 * sx, 0.06, -0.17],
        ],
        0.008,
        { seg: 4, samples: 10, blink: veinBlink(sx > 0 ? 0 : 2) },
      );
      b.hose(
        'lights',
        s.glow,
        [
          [0.17 * sx, -0.05, 0.24],
          [0.21 * sx, -0.05, 0.1],
          [0.2 * sx, -0.07, -0.08],
        ],
        0.006,
        { seg: 4, samples: 8, blink: veinBlink(sx > 0 ? 1 : 3) },
      );
    }
    // A translucent frill fin on the small shell's flank, with lit veins.
    const fx = -0.2 * big;
    b.plate(
      'glass',
      s.membrane,
      [
        [0.0, 0.0],
        [0.26, 0.0],
        [0.22, 0.07],
        [0.15, 0.05],
        [0.09, 0.1],
        [0.03, 0.06],
      ],
      0.008,
      { at: [fx, 0.06, 0.18], rot: [0, PI / 2, -0.5 * big] },
    );
    for (const z of [0.05, 0.12])
      b.strip(s.glow, [fx - 0.01 * big, 0.07, 0.18 - z], [fx - 0.05 * big, 0.12, 0.17 - z], 0.004);
  });
  f.bone('abdomen', 'body', [0, 0.03, -0.15], (b) => {
    b.loft(
      'body',
      s.chitin,
      [
        { at: [0, 0.0, 0.06], r: [0.2, 0.14] },
        { at: [0, 0.02, -0.07], r: [0.23, 0.16] },
        { at: [0, 0.03, -0.2], r: [0.2, 0.145] },
        { at: [0, 0.02, -0.31], r: [0.13, 0.1] },
        { at: [0, 0.05, -0.39], r: [0.05, 0.045] },
      ],
      { seg: 16, power: 2.1 },
    );
    // Rear shells overlapping like scales, each a little off center.
    const sh: [number, number, number, number][] = [
      [0.04, -0.2, 0.15, 0.2],
      [-0.035, -0.28, 0.12, -0.25],
      [0.02, -0.35, 0.085, 0.15],
    ];
    sh.forEach(([x, z, r, yaw], i) =>
      b.dome('body', i % 2 ? shade(s.shell, 0.85) : s.shell, r, {
        at: [x, 0.11 - i * 0.025, z],
        rot: [-0.25, yaw, 0],
        scale: [1.1, 0.5, 0.9],
        seg: 6,
        rings: 2,
        flat: true,
      }),
    );
    // The lantern: a membrane bladder over the pulsing sac, caged by chitin bands.
    b.sphere('glass', s.membrane, 0.115, {
      at: [0, 0.13, -0.07],
      scale: [1.2, 0.72, 1.35],
      seg: 14,
    });
    for (let i = 0; i < 3; i++)
      b.torus('body', shade(s.shell, 0.7), 0.132 - Math.abs(i - 1) * 0.02, 0.009, {
        at: [0, 0.1, -0.01 - i * 0.065],
        rot: [PI / 2, 0, 0],
        scale: [1.05, 0.62, 1],
        arc: PI,
        seg: 12,
      });
    b.cone('body', s.bone, 0.03, 0.14, { at: [0, 0.06, -0.38], rot: [-1.6, 0, 0], seg: 6 });
    // Glowing spiracles along the abdomen's sides.
    for (const sx of [-1, 1])
      for (let i = 0; i < 3; i++)
        b.sphere('lights', s.glow, 0.014 - i * 0.002, {
          at: [0.2 * sx - i * 0.03 * sx, -0.01, -0.06 - i * 0.1],
          seg: 6,
          blink: { mode: 'pulse', speed: 0.7, phase: i * 0.2 },
        });
  });
  f.bone('sac', 'abdomen', [0, 0.13, -0.07], (b) => {
    b.sphere('lights', s.glow, 0.095, {
      scale: [1.15, 0.7, 1.3],
      seg: 12,
      blink: { mode: 'pulse', speed: 0.45 },
    });
    b.sphere('lights', mix(s.glow, '#ffffff', 0.6), 0.035, {
      at: [0, 0.02, 0.01],
      seg: 8,
      blink: { mode: 'pulse', speed: 0.9 },
    });
  });
}

function headParts(f: FigureBuilder<R>, s: Scheme, left: boolean) {
  f.bone('head', 'body', [0, -0.0, 0.3], (b) => {
    b.loft(
      'body',
      shade(s.shell, 0.75),
      [
        { at: [0, 0.01, -0.04], r: [0.12, 0.095] },
        { at: [0, 0.025, 0.05], r: [0.145, 0.092] },
        { at: [0, 0.005, 0.12], r: [0.115, 0.07] },
        { at: [0, -0.015, 0.16], r: [0.07, 0.05] },
      ],
      { seg: 12, power: 2.4 },
    );
    // A hooked crest on one side of the head.
    const side = left ? -1 : 1;
    b.plate(
      'body',
      s.bone,
      [
        [0.08, 0.0],
        [-0.06, 0.0],
        [-0.12, 0.05],
        [-0.16, 0.12],
        [-0.1, 0.08],
        [0.02, 0.05],
      ],
      0.02,
      { at: [0.06 * side, 0.08, 0.04], rot: [0, PI / 2, 0.25 * side] },
    );
    // Sensory pits in curved rows instead of eyes.
    for (const sx of [-1, 1])
      for (let i = 0; i < 4; i++)
        b.sphere('lights', s.glow, 0.017 - i * 0.002, {
          at: [(0.13 - i * 0.012) * sx, 0.035 - i * 0.008, 0.0 + i * 0.04],
          seg: 6,
          blink: { mode: 'pulse', speed: 0.8, phase: i * 0.15 },
        });
    // The gullet glowing between the jaw halves.
    b.sphere('lights', s.glow, 0.04, {
      at: [0, -0.01, 0.15],
      seg: 8,
      blink: { mode: 'flicker', speed: 0.3 },
    });
  });
  for (const [role, sx] of [
    ['jawL', -1],
    ['jawR', 1],
  ] as const)
    f.bone(role, 'head', [0.045 * sx, -0.015, 0.14], (b) => {
      b.loft(
        'body',
        s.bone,
        [
          { at: [0, 0, -0.01], r: [0.045, 0.06] },
          { at: [0.012 * sx, -0.006, 0.08], r: [0.04, 0.055] },
          { at: [0.0, -0.012, 0.17], r: [0.026, 0.036] },
          { at: [-0.025 * sx, -0.02, 0.24], r: [0.008, 0.012] },
        ],
        { seg: 10, power: 2.2 },
      );
      b.loft(
        'body',
        shade(s.chitin, 1.2),
        [
          { at: [0.01 * sx, 0.04, -0.005], r: [0.035, 0.02] },
          { at: [0.015 * sx, 0.035, 0.1], r: [0.03, 0.016] },
          { at: [0.0, 0.02, 0.17], r: [0.012, 0.01] },
        ],
        { seg: 8 },
      );
      // A membrane frill on the jaw's outer side: it fans out as the jaw opens.
      b.group({ at: [0.035 * sx, 0.005, 0.03], rot: [0, PI / 2 - 0.55 * sx, 0] }, (g) => {
        const tips: [number, number][] = [-0.85, -0.4, 0.05, 0.5, 0.9].map((a, i) => [
          Math.cos(a) * (0.13 + 0.03 * (i % 2)),
          Math.sin(a) * (0.13 + 0.03 * (i % 2)),
        ]);
        g.plate('glass', s.membrane, [[0, 0] as [number, number], ...tips], 0.005);
        tips.forEach(([x, y]) => {
          g.strut('body', s.bone, [0, 0, 0], [x, y, 0], 0.01, { round: true });
          g.cone('body', s.bone, 0.006, 0.03, {
            at: [x, y, 0],
            rot: [0, 0, Math.atan2(-x, y)],
            seg: 4,
          });
        });
        g.strip(s.glow, [0.02, 0, 0.003], [0.11, 0.0, 0.003], 0.004);
      });
      // Teeth on the inner edge, pointing across the mouth.
      for (let i = 0; i < 5; i++)
        b.cone('body', '#f3ecda', 0.01, 0.035 - i * 0.003, {
          at: [-0.03 * sx + 0.004 * i * sx, -0.015, 0.03 + i * 0.04],
          rot: [0, 0, (sx * PI) / 2],
          seg: 4,
        });
      b.strip(s.glow, [-0.035 * sx, -0.005, 0.0], [-0.02 * sx, -0.012, 0.18], 0.005);
    });
  const stalks: [R, number, V3[], number][] = [
    [
      'stalkL',
      -1,
      [
        [0, 0, 0],
        [-0.02, 0.09, 0.02],
        [-0.05, 0.18, 0.08],
        [-0.065, 0.22, 0.11],
      ],
      1,
    ],
    [
      'stalkR',
      1,
      [
        [0, 0, 0],
        [0.03, 0.06, 0.01],
        [0.07, 0.11, 0.05],
        [0.08, 0.13, 0.09],
      ],
      0.8,
    ],
  ];
  for (const [role, sx, pts, k] of stalks)
    f.bone(role, 'head', [0.06 * sx, 0.07, 0.03], (b) => {
      b.loft(
        'body',
        shade(s.shell, 0.9),
        pts.map((at, i) => ({ at, r: 0.018 - i * 0.0035 })),
        { seg: 8 },
      );
      const tip = pts[pts.length - 1]!;
      b.sphere('lights', s.glow, 0.022 * k, {
        at: tip,
        seg: 8,
        blink: { mode: 'pulse', speed: 0.6 },
      });
      b.sphere('glass', s.membrane, 0.034 * k, { at: tip, seg: 10 });
      b.torus('body', s.chitin, 0.02 * k, 0.006, {
        at: [tip[0], tip[1] - 0.02 * k, tip[2]],
        seg: 8,
      });
    });
}

function hooks(f: FigureBuilder<R>, s: Scheme) {
  for (const [arm, hook, sx] of [
    ['clawL', 'hookL', -1],
    ['clawR', 'hookR', 1],
  ] as const) {
    const elbow: V3 = [0.06 * sx, 0.16, 0.1];
    f.bone(arm, 'body', [0.15 * sx, -0.04, 0.24], (b) => {
      b.sphere('body', shade(s.shell, 0.8), 0.05, { seg: 8 });
      b.loft(
        'body',
        s.chitin,
        [
          { at: [0, 0, 0], r: 0.045 },
          { at: [elbow[0] * 0.5, elbow[1] * 0.5, elbow[2] * 0.5], r: 0.042 },
          { at: elbow, r: 0.032 },
        ],
        { seg: 8 },
      );
      b.cone('body', s.bone, 0.016, 0.07, {
        at: [elbow[0] * 0.6, elbow[1] * 0.6 + 0.02, elbow[2] * 0.6],
        rot: [-0.8, 0, -0.6 * sx],
        seg: 4,
      });
    });
    f.bone(hook, arm, elbow, (b) => {
      b.sphere('body', s.shell, 0.034, { seg: 8 });
      // A sickle blade folded forward and down, serrated on its inner edge.
      const side = (pts: [number, number][]) => pts.map(([z, y]) => [-z, y] as [number, number]);
      b.plate(
        'body',
        s.bone,
        side([
          [-0.02, 0.025],
          [0.07, 0.01],
          [0.19, -0.1],
          [0.24, -0.22],
          [0.19, -0.16],
          [0.08, -0.06],
          [-0.02, -0.025],
        ]),
        0.024,
        { rot: [0, PI / 2, 0] },
      );
      for (let i = 0; i < 4; i++)
        b.cone('body', '#f3ecda', 0.008, 0.03, {
          at: [0, -0.06 - i * 0.035, 0.08 + i * 0.03],
          rot: [-2.3, 0, 0],
          seg: 4,
        });
      b.plate(
        'glass',
        s.membrane,
        side([
          [0.0, -0.02],
          [0.08, -0.06],
          [0.16, -0.14],
          [0.04, -0.12],
        ]),
        0.006,
        { at: [0.012 * sx, 0, 0], rot: [0, PI / 2, 0] },
      );
    });
  }
}

function legs(f: FigureBuilder<R>, s: Scheme, fins: boolean) {
  LEGS.forEach(([sx, z, yaw], i) => {
    const [hip, knee, foot] = LEG_ROLES[i]!;
    const kneeAt: V3 = [0.25 * sx, 0.11, 0];
    const ankleAt: V3 = [0.17 * sx, -0.33, 0];
    const front = yaw > 0;
    const x = (v: number) => v * sx;
    f.bone(
      hip,
      'body',
      [0.17 * sx, -0.06, z],
      (b) => {
        b.sphere('body', shade(s.shell, 0.8), 0.064, { seg: 10, scale: [1, 0.85, 1] });
        b.loft(
          'body',
          s.chitin,
          [
            { at: [0, 0, 0], r: 0.058 },
            { at: [x(0.1), 0.07, 0], r: [0.056, 0.05] },
            { at: [x(0.2), 0.11, 0], r: [0.044, 0.04] },
            { at: [kneeAt[0] * 0.98, kneeAt[1], 0], r: 0.036 },
          ],
          { seg: 9, hint: [0, 0, 1] },
        );
        // Shell bands and a spur on top of the thigh.
        for (const [a, c2] of [
          [0.06, 0.11],
          [0.15, 0.19],
        ] as const)
          b.loft(
            'body',
            shade(s.shell, 0.95),
            [
              { at: [x(a), a * 0.65, 0], r: 0.068 - a * 0.1 },
              { at: [x(c2), c2 * 0.62, 0], r: 0.064 - c2 * 0.1 },
            ],
            { seg: 10, hint: [0, 0, 1] },
          );
        b.cone('body', s.bone, 0.016, 0.09, {
          at: [x(0.13), 0.12, 0],
          rot: [0, 0, -0.7 * sx],
          seg: 4,
        });
      },
      { rot: [0, -sx * yaw, 0] },
    );
    f.bone(knee, hip, kneeAt, (b) => {
      b.sphere('body', s.shell, 0.042, { seg: 9 });
      b.sphere('lights', s.glow, 0.015, {
        at: [x(0.012), 0.035, 0],
        seg: 6,
        blink: { mode: 'pulse', speed: 0.6, phase: i * 0.11 },
      });
      b.loft(
        'body',
        s.chitin,
        [
          { at: [0, 0, 0], r: 0.038 },
          { at: [x(0.07), -0.08, 0], r: [0.044, 0.038] },
          { at: [x(0.15), -0.22, 0], r: [0.03, 0.027] },
          { at: [ankleAt[0], ankleAt[1], 0], r: 0.02 },
        ],
        { seg: 9, hint: [0, 0, 1] },
      );
      b.loft(
        'body',
        s.shell,
        [
          { at: [x(0.025), -0.03, 0], r: 0.05 },
          { at: [x(0.075), -0.09, 0], r: [0.052, 0.046] },
          { at: [x(0.11), -0.15, 0], r: 0.038 },
        ],
        { seg: 10, hint: [0, 0, 1] },
      );
      // Spines down the outer edge of the shin.
      spines(
        b,
        s.bone,
        [
          [x(0.12), -0.17, 0],
          [x(0.14), -0.22, 0],
          [x(0.155), -0.27, 0],
        ],
        0.01,
        0.055,
        [0, 0, -1.5 * sx],
      );
      if (fins && front)
        b.plate(
          'glass',
          s.membrane,
          (
            [
              [0, 0],
              [0.15, -0.22],
              [0.07, -0.17],
              [0.02, -0.06],
            ] as [number, number][]
          ).map(([px, py]) => [px * sx, py] as [number, number]),
          0.005,
          { at: [x(0.03), -0.02, -0.02] },
        );
    });
    f.bone(foot, knee, ankleAt, (b) => {
      b.sphere('body', shade(s.shell, 0.85), 0.025, { seg: 7 });
      // A curved claw: out, then hooking back in to the ground.
      b.loft(
        'body',
        s.bone,
        [
          { at: [0, 0, 0], r: 0.02 },
          { at: [x(0.045), -0.07, 0], r: 0.016 },
          { at: [x(0.05), -0.13, 0], r: 0.011 },
          { at: [x(0.03), -0.175, 0], r: 0.003 },
        ],
        { seg: 7, hint: [0, 0, 1] },
      );
      b.cone('body', s.bone, 0.008, 0.045, {
        at: [x(0.02), -0.06, 0],
        rot: [0, 0, 1.4 * sx],
        seg: 4,
      });
    });
  });
}

function buildBrood() {
  const rig = new RigBuilder<R>(ROLES, 913);
  BROOD.forEach(({ at, s, scheme }, i) =>
    rig.figure('root', at, s, (f) => {
      const sch = SCHEMES[scheme]!;
      const left = i % 2 === 1;
      hull(f, sch, left);
      headParts(f, sch, left);
      hooks(f, sch);
      legs(f, sch, i !== 3);
    }),
  );
  return rig.build();
}

// ---------------------------------------------------------------------------------------------
// Clips

/**
 * Six legs in a tripod gait at phase `ph` (a small ripple from front to back on top): `amp`
 * swings a leg fore and aft, `lift` raises the stepping leg at the hip and tucks its knee.
 */
function gait(p: P, ph: number, amp: number, lift: number) {
  LEGS.forEach(([sx], i) => {
    const [hip, knee, foot] = LEG_ROLES[i]!;
    const q = ph + (TRIPOD_A.has(i) ? 0 : PI) - (i % 3) * 0.25;
    const swing = amp * Math.cos(q);
    const up = Math.pow(Math.max(0, -Math.sin(q)), 1.4);
    p.addRot(hip, 0, -sx * swing, sx * (lift * up - 0.04 * Math.max(0, Math.sin(q))))
      .addRot(knee, 0, 0, -sx * lift * 0.9 * up)
      .addRot(foot, 0, 0, sx * lift * 0.6 * up);
  });
  p.addOff('body', 0, 0.012 * Math.cos(2 * ph), 0)
    .addRot('body', 0.02 * Math.sin(2 * ph), 0.05 * Math.sin(ph), 0.04 * Math.sin(ph))
    .addRot(
      'abdomen',
      0.04 * Math.sin(2 * ph - 0.9),
      -0.1 * Math.sin(ph - 0.7),
      -0.05 * Math.sin(ph - 0.7),
    )
    .addRot('head', -0.02 * Math.sin(2 * ph), -0.06 * Math.sin(ph), 0)
    .addRot('stalkL', 0.12 * Math.sin(2 * ph - 1.2), 0, 0.05 * Math.sin(ph))
    .addRot('stalkR', 0.12 * Math.sin(2 * ph - 1.5), 0, 0.05 * Math.sin(ph + 1));
}

/** The jaw halves opened sideways by `k` (0 shut), with a nervous chitter on top. */
function jaws(p: P, c: ClipCtx, k: number, chitter = 1) {
  const tw = chitter * 0.22 * Math.pow(Math.max(0, Math.sin(c.time * 5.3 + c.seed * 20)), 10);
  const open = Math.max(0, k + tw + 0.03 * Math.sin(c.time * 31 + c.seed * 5) * chitter);
  p.addRot('jawL', 0, -0.9 * open, -0.2 * open).addRot('jawR', 0, 0.9 * open, 0.2 * open);
}

/** All legs folded up (`k` 1, a crouch) or splayed out and down (`k` -1). */
function crouch(p: P, k: number) {
  LEGS.forEach(([sx], i) => {
    const [hip, knee, foot] = LEG_ROLES[i]!;
    p.addRot(hip, 0, 0, sx * 0.45 * k)
      .addRot(knee, 0, 0, -sx * 0.25 * k)
      .addRot(foot, 0, 0, -sx * 0.25 * k);
  });
}

/** The sensory stalks scanning on their own (each at its own pace). */
function stalks(p: P, c: ClipCtx, k = 1) {
  p.addRot(
    'stalkL',
    0.25 * k * wobble(c.time * 0.7, c.seed + 1),
    0,
    0.3 * k * wobble(c.time * 0.5, c.seed + 2),
  ).addRot(
    'stalkR',
    0.25 * k * wobble(c.time * 0.8, c.seed + 4),
    0,
    0.3 * k * wobble(c.time * 0.6, c.seed + 6),
  );
}

function breathe(p: P, c: ClipCtx, k = 1) {
  const br = Math.sin(c.time * 1.25 + c.seed * 7);
  p.addOff('body', 0, 0.01 * br * k, 0)
    .addRot('abdomen', 0.05 * br * k)
    .scale('sac', 1 + 0.08 * br * k);
}

function personal(p: P, c: ClipCtx) {
  p.rot('root', 0, (c.seed - 0.5) * 0.8);
}

function clip(fn: (p: P, c: ClipCtx) => void) {
  return (p: P, c: ClipCtx) => {
    personal(p, c);
    fn(p, c);
  };
}

const idle = clip((p, c) => {
  breathe(p, c);
  stalks(p, c);
  p.addRot(
    'head',
    0.1 * wobble(c.time * 0.5, c.seed + 2),
    0.3 * wobble(c.time * 0.35, c.seed),
    0.15 * wobble(c.time * 0.3, c.seed + 9),
  )
    .addRot('clawL', 0.08 * Math.sin(c.time * 0.8 + c.seed * 3))
    .addRot('clawR', 0.08 * Math.sin(c.time * 0.8 + c.seed * 3 + 1.2))
    .addRot('hookL', 0.1 * Math.max(0, Math.sin(c.time * 1.9 + c.seed * 8)))
    .addRot('hookR', 0.1 * Math.max(0, Math.sin(c.time * 1.7 + c.seed * 5)));
  jaws(p, c, 0.05);
  // Now and then one leg lifts and taps, or shifts its footing.
  const n = c.time * 0.6 + c.seed * 6;
  const k = Math.floor(n) % 6;
  const tap = Math.pow(Math.max(0, Math.sin((n % 1) * PI)), 2);
  const [sx] = LEGS[k]!;
  const [hip, knee] = LEG_ROLES[k]!;
  p.addRot(hip, 0, -sx * 0.12 * tap, sx * 0.3 * tap).addRot(knee, 0, 0, -sx * 0.3 * tap);
});

/**
 * Ground covered per gait cycle by a leg swinging `amp` radians at the hip (meters, figure size
 * 1): each tripod pushes the body over 2 * amp * reach during its half cycle.
 */
const gaitCycle = (amp: number) => 4 * amp * LEG_REACH;

const MAP_AMP = 0.5;
const BATTLE_AMP = 0.58;

const walkMap = clip((p, c) => {
  // The step phase follows the ground covered, so the planted feet never slide.
  gait(p, (2 * PI * c.dist) / gaitCycle(MAP_AMP) + c.seed * 2, MAP_AMP, 0.48);
  p.addRot('clawL', -0.12).addRot('clawR', -0.12);
  jaws(p, c, 0.05);
  breathe(p, c, 0.5);
});

const walkBattle = clip((p, c) => {
  const ph = (2 * PI * c.dist) / gaitCycle(BATTLE_AMP) + c.seed * 2;
  gait(p, ph, BATTLE_AMP, 0.55);
  crouch(p, 0.25);
  p.addOff('body', 0, -0.06, 0)
    .addRot('body', 0.1)
    .addRot('head', -0.12)
    .addRot('clawL', -0.4, 0, 0.1)
    .addRot('clawR', -0.4, 0, -0.1)
    .addRot('hookL', 0.1 * Math.sin(ph))
    .addRot('hookR', 0.1 * Math.sin(ph + PI))
    .addRot('stalkL', -0.35)
    .addRot('stalkR', -0.35);
  jaws(p, c, 0.25);
});

/**
 * Coil back and rear up with the hooks raised and the jaw spread, lunge forward at `impact`:
 * hooks slam down, the jaw snaps shut in a bite, then pull back.
 */
function lunge(p: P, c: ClipCtx, impact: number, len: number) {
  const t = c.t - c.seed * 0.12;
  const coil = ramp(t, 0, impact - 0.12) * (1 - ramp(t, impact - 0.1, impact));
  const strike = ramp(t, impact - 0.12, impact) * (1 - ramp(t, impact + 0.18, len - 0.1));
  const bite = ramp(t, impact - 0.03, impact + 0.04);
  const open = coil + strike * (1 - bite);
  const shake = strike * (1 - ramp(t, impact, impact + 0.3)) * Math.sin(t * 60) * 0.04;
  p.addOff('root', 0, 0, -0.1 * coil + 0.42 * strike)
    .addOff('body', 0, -0.06 * coil + 0.04 * strike, 0)
    .addRot('body', -0.32 * coil + 0.25 * strike + shake, 0, 0)
    .addRot('head', 0.25 * coil - 0.2 * strike, shake * 3, 0)
    .addRot('clawL', -1.0 * coil + 0.9 * strike, 0.2 * coil)
    .addRot('clawR', -1.0 * coil + 0.9 * strike, -0.2 * coil)
    .addRot('hookL', -0.6 * coil + 0.7 * strike)
    .addRot('hookR', -0.6 * coil + 0.7 * strike)
    .addRot('abdomen', 0.3 * coil - 0.25 * strike)
    .addRot('stalkL', -0.5 * coil - 0.3 * strike)
    .addRot('stalkR', -0.5 * coil - 0.3 * strike)
    .scale('sac', 1 + 0.25 * coil);
  crouch(p, 0.35 * coil - 0.15 * strike);
  gait(p, t * 28, 0.1 * strike, 0.2 * strike);
  jaws(p, c, 0.95 * open, 0.2);
}

const attackMap = clip((p, c) => lunge(p, c, 0.5, 1.5));
const attackBattle = clip((p, c) => lunge(p, c, 0.5, 1.3));

const hurt = clip((p, c) => {
  const t = c.t - c.seed * 0.06;
  const e = Math.exp(-Math.max(0, t) * 4.5) * ramp(t, 0, 0.04);
  const side = c.seed < 0.5 ? -1 : 1;
  const shudder = e * Math.sin(t * 55) * 0.06;
  p.addOff('root', 0.05 * side * e, 0, -0.16 * e)
    .addRot('body', -0.2 * e, 0.15 * side * e, 0.3 * side * e + shudder)
    .addRot('head', -0.35 * e, 0.35 * side * e, 0)
    .addRot('clawL', -0.6 * e)
    .addRot('clawR', -0.5 * e)
    .addRot('hookL', -0.4 * e)
    .addRot('hookR', -0.4 * e)
    .addRot('abdomen', 0.35 * e, -0.2 * side * e)
    .addRot('stalkL', -0.8 * e)
    .addRot('stalkR', -0.8 * e)
    .scale('sac', 1 + 0.35 * e);
  crouch(p, -0.4 * e);
  jaws(p, c, 0.9 * e);
  breathe(p, c, 0.5);
});

const block = clip((p, c) => {
  // Hunker under the shells: hooks crossed over the head, stalks flat, legs braced wide.
  const e = envelope(c.t - c.seed * 0.05, 0.12, 0.8);
  p.addRot('body', 0.25 * e)
    .addOff('body', 0, -0.1 * e, 0)
    .addRot('head', 0.35 * e)
    .addRot('clawL', -0.9 * e, -0.5 * e)
    .addRot('clawR', -0.9 * e, 0.5 * e)
    .addRot('hookL', 0.8 * e)
    .addRot('hookR', 0.8 * e)
    .addRot('abdomen', -0.3 * e)
    .addRot('stalkL', -1.1 * e)
    .addRot('stalkR', -1.1 * e)
    .scale('sac', 1 - 0.15 * e);
  crouch(p, -0.3 * e);
  jaws(p, c, 0, 0.2);
});

const cover = clip((p, c) => {
  // Pressed low behind the cover, legs folded high; now and then it rises to look over it.
  const cyc = (c.time * 0.18 + c.seed * 4.3) % 1;
  const peek = envelope(cyc * 5, 0.4, 1.6);
  breathe(p, c, 0.6);
  crouch(p, 1 - 0.5 * peek);
  p.addOff('body', 0, -0.2 + 0.1 * peek, 0)
    .addRot('body', 0.05 - 0.12 * peek)
    .addRot('clawL', 0.35)
    .addRot('clawR', 0.35)
    .addRot('head', 0.05, 0.4 * wobble(c.time * 0.3, c.seed) * (1 - peek))
    .addRot('stalkL', -0.4 + 0.5 * peek)
    .addRot('stalkR', -0.4 + 0.5 * peek)
    .scale('sac', 0.9);
  stalks(p, c, 0.6);
  jaws(p, c, 0.03, 0.5);
});

const death = clip((p, c) => {
  const t = Math.max(0, c.t - c.seed * 0.1);
  const side = c.seed < 0.5 ? -1 : 1;
  // A spasm, then it rolls over onto its back while the legs curl in, twitching less and less.
  const spasm = Math.exp(-t * 7) * ramp(t, 0, 0.04);
  const flip = ramp(t, 0.12, 0.6);
  const curl = ramp(t, 0.2, 0.9);
  const twitch = (1 - ramp(t, 0.5, 1.4)) * Math.sin(t * 34 + c.seed * 9);
  p.addRot('body', -0.4 * spasm, 0, side * 2.75 * flip)
    .addOff('body', 0, 0.16 * Math.sin(PI * flip) - 0.3 * flip, 0)
    .addRot('head', 0.4 * curl, 0.3 * side * spasm, 0)
    .addRot('clawL', 1.0 * curl)
    .addRot('clawR', 1.0 * curl)
    .addRot('hookL', 1.0 * curl)
    .addRot('hookR', 1.0 * curl)
    .addRot('abdomen', 0.4 * curl + 0.1 * twitch)
    .addRot('stalkL', 0.8 * curl)
    .addRot('stalkR', 0.9 * curl)
    .scale('sac', 1 + 0.3 * spasm - 0.55 * curl);
  crouch(p, 1.25 * curl + 0.18 * twitch);
  jaws(p, c, 0.6 * curl + 0.5 * spasm, 0);
  const gone = ramp(t, 1.5, 2.15);
  p.addOff('root', 0, -0.3 * gone).scale('root', 1 - gone);
});

const CLIPS: ClipSet<R> = {
  idle,
  walkMap,
  walkBattle,
  attackMap,
  attackBattle,
  hurt,
  block,
  cover,
  death,
};

export const CRAWLER_MODEL = defineUnitModel<R>({
  roles: ROLES,
  build: buildBrood,
  base: () => {},
  clips: CLIPS,
  colors: 'fauna',
  size: 0.72,
  hit: [1.7, 1.2],
  fx: {
    hurt: {
      kind: 'mist',
      at: [0, 0.55, 0.2],
      size: 0.12,
      grow: 0.6,
      spread: 0.55,
      rise: 0.6,
      gravity: 1.1,
      opacity: 0.95,
      count: 26,
      rate: 1.4,
      color: ICHOR,
      color2: '#1d7a62',
    },
    attack: {
      kind: 'dust',
      at: [0, 0.05, 0.8],
      size: 0.28,
      spread: 0.6,
      rise: 0.25,
      count: 14,
      rate: 0.9,
    },
    death: {
      kind: 'mist',
      at: [0, 0.4, 0],
      size: 0.14,
      grow: 0.8,
      spread: 0.7,
      rise: 0.45,
      gravity: 0.8,
      opacity: 0.9,
      count: 22,
      rate: 0.9,
      color: ICHOR,
      color2: '#145c4a',
    },
    walk: {
      kind: 'dust',
      at: [0, 0.03, -0.3],
      size: 0.22,
      spread: 0.8,
      rise: 0.15,
      count: 12,
      rate: 0.8,
      opacity: 0.3,
    },
  },
});
