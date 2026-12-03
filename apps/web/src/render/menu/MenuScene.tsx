import { PerspectiveCamera } from '@react-three/drei';
import { useFrame, useThree } from '@react-three/fiber';
import { useEffect, useMemo, useRef } from 'react';
import * as THREE from 'three';

/*
 * The main menu backdrop: a procedural planet (shader-only: oceans, continents, mountains,
 * polar ice, ocean glint), a cloud shell, an atmosphere rim, a moon, a star field and, every
 * few seconds, a lander streaking down onto the planet. Visual only; nothing here touches the
 * sim. Everything is a handful of draw calls on one canvas, so the menu stays cheap.
 */

/** Direction towards the sun (upper left, a bit behind the planet): the lit limb faces the menu. */
const SUN = new THREE.Vector3(-0.78, 0.5, -0.38).normalize();
const CAMERA_Z = 9;
/** Where the camera waits while the intro plays; it glides in to CAMERA_Z on reveal. */
const CAMERA_Z_INTRO = 12.5;

/*
 * Shared uniforms, advanced once per frame (the same pattern as MODEL_TIME in models/Model.tsx):
 * the materials hold these objects, so updating them needs no per-material writes.
 */
const MENU_TIME: THREE.IUniform<number> = { value: 0 };
const STAR_PIXEL: THREE.IUniform<number> = { value: 1 };
const LANDER_FADE: THREE.IUniform<number> = { value: 0 };
const FOV = 35;

const NOISE = /* glsl */ `
  float hash3(vec3 p) {
    p = fract(p * 0.3183099 + 0.1);
    p *= 17.0;
    return fract(p.x * p.y * p.z * (p.x + p.y + p.z));
  }
  float vnoise(vec3 x) {
    vec3 i = floor(x);
    vec3 f = fract(x);
    f = f * f * (3.0 - 2.0 * f);
    return mix(
      mix(mix(hash3(i), hash3(i + vec3(1, 0, 0)), f.x),
          mix(hash3(i + vec3(0, 1, 0)), hash3(i + vec3(1, 1, 0)), f.x), f.y),
      mix(mix(hash3(i + vec3(0, 0, 1)), hash3(i + vec3(1, 0, 1)), f.x),
          mix(hash3(i + vec3(0, 1, 1)), hash3(i + vec3(1, 1, 1)), f.x), f.y),
      f.z);
  }
  float fbm(vec3 p, int octaves) {
    float a = 0.5;
    float s = 0.0;
    for (int i = 0; i < 7; i++) {
      if (i >= octaves) break;
      s += a * vnoise(p);
      p = p * 2.03 + vec3(1.7, 9.2, 3.1);
      a *= 0.5;
    }
    return s;
  }
`;

const SURFACE_VERT = /* glsl */ `
  varying vec3 vObj;
  varying vec3 vNormalW;
  varying vec3 vPosW;
  void main() {
    vObj = position;
    vNormalW = normalize(mat3(modelMatrix) * normal);
    vec4 w = modelMatrix * vec4(position, 1.0);
    vPosW = w.xyz;
    gl_Position = projectionMatrix * viewMatrix * w;
  }
`;

const PLANET_FRAG = /* glsl */ `
  uniform vec3 uSun;
  varying vec3 vObj;
  varying vec3 vNormalW;
  varying vec3 vPosW;
  ${NOISE}
  void main() {
    vec3 p = normalize(vObj);
    vec3 q = p + 0.3 * (vec3(fbm(p * 2.2 + 3.0, 3), fbm(p * 2.2 + 7.0, 3), fbm(p * 2.2 + 11.0, 3)) - 0.5);
    float e = fbm(q * 2.3, 7) + 0.25 * (fbm(q * 6.5 + 5.0, 4) - 0.5) - 0.53;
    float m = fbm(q * 3.4 + 20.0, 4);
    float detail = fbm(p * 40.0, 3);
    float lat = abs(p.y);

    vec3 deep = vec3(0.008, 0.03, 0.07);
    vec3 shallow = vec3(0.03, 0.18, 0.24);
    vec3 ocean = mix(deep, shallow, smoothstep(-0.1, 0.0, e));

    vec3 sand = vec3(0.55, 0.47, 0.33);
    vec3 desert = vec3(0.50, 0.37, 0.23);
    vec3 grass = vec3(0.22, 0.29, 0.13);
    vec3 forest = vec3(0.09, 0.16, 0.07);
    vec3 rock = vec3(0.33, 0.30, 0.27);
    vec3 snow = vec3(0.86, 0.9, 0.94);
    vec3 lc = mix(desert, grass, smoothstep(0.40, 0.52, m + lat * 0.25));
    lc = mix(lc, forest, smoothstep(0.54, 0.66, m));
    lc = mix(sand, lc, smoothstep(0.0, 0.02, e));
    lc = mix(lc, rock, smoothstep(0.08, 0.15, e + (detail - 0.5) * 0.1));
    lc = mix(lc, snow, smoothstep(0.17, 0.22, e + (detail - 0.5) * 0.08 + lat * 0.12));
    lc *= 0.75 + 0.5 * detail;

    float land = smoothstep(-0.003, 0.003, e);
    vec3 col = mix(ocean, lc, land);
    float ice = smoothstep(0.86, 0.9, lat + 0.08 * (fbm(p * 7.0, 3) - 0.5));
    col = mix(col, snow, ice);

    // Relief shading from the screen-space slope of the land height (light from upper left).
    float hgt = max(e, 0.0) * land + (detail - 0.5) * 0.015 * land;
    float relief = clamp((-dFdx(hgt) + dFdy(hgt)) * 90.0, -0.6, 0.6);
    col *= 1.0 + relief;

    vec3 n = normalize(vNormalW);
    vec3 v = normalize(cameraPosition - vPosW);
    float ndl = dot(n, uSun);
    float day = smoothstep(-0.1, 0.3, ndl);
    vec3 lit = col * (0.015 + 1.15 * max(ndl, 0.0));

    vec3 h = normalize(uSun + v);
    float water = (1.0 - land) * (1.0 - ice);
    lit += vec3(1.0, 0.88, 0.7) * pow(max(dot(n, h), 0.0), 120.0) * water * day * 0.4;

    float fres = pow(1.0 - max(dot(n, v), 0.0), 2.2);
    lit = mix(lit, vec3(0.32, 0.62, 1.0) * day, fres * 0.55);
    lit += vec3(0.55, 0.22, 0.06) * smoothstep(0.22, 0.0, abs(ndl - 0.03)) * 0.1;
    gl_FragColor = vec4(lit, 1.0);
    #include <colorspace_fragment>
  }
`;

const CLOUD_FRAG = /* glsl */ `
  uniform vec3 uSun;
  uniform float uTime;
  varying vec3 vObj;
  varying vec3 vNormalW;
  varying vec3 vPosW;
  ${NOISE}
  void main() {
    vec3 p = normalize(vObj);
    vec3 w = p + 0.4 * (vec3(fbm(p * 2.0 + uTime * 0.01, 3), fbm(p * 2.0 + 4.0, 3), fbm(p * 2.0 + 9.0, 3)) - 0.5);
    float c = fbm(w * vec3(4.0, 8.0, 4.0), 6);
    float lat = abs(p.y);
    float a = smoothstep(0.55, 0.75, c) * (0.45 + 0.55 * smoothstep(0.0, 0.3, abs(lat - 0.5)));
    a *= 0.85;
    vec3 n = normalize(vNormalW);
    float ndl = dot(n, uSun);
    float light = smoothstep(-0.15, 0.5, ndl);
    gl_FragColor = vec4(vec3(0.95, 0.97, 1.0) * (0.02 + light), a * (0.15 + 0.85 * light));
    #include <colorspace_fragment>
  }
`;

const ATMO_VERT = /* glsl */ `
  varying float vIntensity;
  varying float vDay;
  uniform vec3 uSun;
  void main() {
    vec3 nv = normalize(normalMatrix * normal);
    vIntensity = pow(max(0.74 - dot(nv, vec3(0.0, 0.0, 1.0)), 0.0), 4.0);
    vDay = smoothstep(-0.35, 0.55, dot(normalize(mat3(modelMatrix) * normal), uSun));
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  }
`;

const ATMO_FRAG = /* glsl */ `
  varying float vIntensity;
  varying float vDay;
  void main() {
    vec3 c = mix(vec3(0.25, 0.55, 1.0), vec3(0.55, 0.85, 1.0), vDay);
    gl_FragColor = vec4(c * vIntensity * (0.12 + vDay), 1.0);
  }
`;

const MOON_FRAG = /* glsl */ `
  uniform vec3 uSun;
  varying vec3 vObj;
  varying vec3 vNormalW;
  varying vec3 vPosW;
  ${NOISE}
  void main() {
    vec3 p = normalize(vObj);
    float m = fbm(p * 3.0, 5);
    float crater = smoothstep(0.62, 0.7, fbm(p * 9.0 + 2.0, 3));
    vec3 col = mix(vec3(0.32, 0.3, 0.29), vec3(0.62, 0.6, 0.57), m) * (1.0 - crater * 0.35);
    float ndl = max(dot(normalize(vNormalW), uSun), 0.0);
    gl_FragColor = vec4(col * (0.01 + 1.2 * ndl), 1.0);
    #include <colorspace_fragment>
  }
`;

const STAR_VERT = /* glsl */ `
  attribute float aSize;
  attribute float aPhase;
  attribute vec3 aColor;
  uniform float uTime;
  uniform float uPixel;
  varying vec3 vColor;
  varying float vTwinkle;
  void main() {
    vColor = aColor;
    vTwinkle = 0.6 + 0.4 * sin(uTime * (0.6 + aPhase * 0.25) + aPhase * 6.2831);
    gl_PointSize = aSize * uPixel;
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  }
`;

const STAR_FRAG = /* glsl */ `
  varying vec3 vColor;
  varying float vTwinkle;
  void main() {
    float d = length(gl_PointCoord - 0.5);
    float a = smoothstep(0.5, 0.0, d);
    a *= a;
    gl_FragColor = vec4(vColor * vTwinkle, a);
  }
`;

const STREAK_FRAG = /* glsl */ `
  uniform float uFade;
  varying vec2 vUv;
  void main() {
    float along = vUv.y;
    float across = abs(vUv.x - 0.5) * 2.0;
    float a = pow(along, 3.0) * (1.0 - across * across);
    vec3 c = mix(vec3(1.0, 0.6, 0.25), vec3(1.0, 0.97, 0.85), pow(along, 6.0));
    gl_FragColor = vec4(c * a * uFade * 1.6, 1.0);
  }
`;

const STREAK_VERT = /* glsl */ `
  varying vec2 vUv;
  void main() {
    vUv = uv;
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  }
`;

function surfaceMaterial(frag: string, extra: Record<string, THREE.IUniform> = {}) {
  return new THREE.ShaderMaterial({
    vertexShader: SURFACE_VERT,
    fragmentShader: frag,
    uniforms: { uSun: { value: SUN }, ...extra },
  });
}

/** A small seeded PRNG for decorative placement (fixed seed: the same sky every time). */
function prng(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function starGeometry(count: number): THREE.BufferGeometry {
  const rand = prng(1337);
  const pos = new Float32Array(count * 3);
  const size = new Float32Array(count);
  const phase = new Float32Array(count);
  const color = new Float32Array(count * 3);
  const tint = [
    [0.8, 0.88, 1.0],
    [1.0, 0.95, 0.85],
    [1.0, 0.82, 0.6],
    [0.75, 0.85, 1.0],
  ];
  for (let i = 0; i < count; i++) {
    // Uniform on a sphere around the camera.
    const u = rand() * 2 - 1;
    const t = rand() * Math.PI * 2;
    const r = Math.sqrt(1 - u * u);
    pos.set([r * Math.cos(t) * 80, u * 80, r * Math.sin(t) * 80 - 20], i * 3);
    size[i] = 1.4 + rand() ** 5 * 4;
    phase[i] = rand();
    const c = tint[Math.floor(rand() * tint.length)] as number[];
    const b = 0.35 + rand() * 0.65;
    color.set([(c[0] as number) * b, (c[1] as number) * b, (c[2] as number) * b], i * 3);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  g.setAttribute('aSize', new THREE.BufferAttribute(size, 1));
  g.setAttribute('aPhase', new THREE.BufferAttribute(phase, 1));
  g.setAttribute('aColor', new THREE.BufferAttribute(color, 3));
  return g;
}

function Stars({ count = 4000 }: { count?: number }) {
  const dpr = useThree((s) => s.viewport.dpr);
  const { geometry, material } = useMemo(() => {
    const g = starGeometry(count);
    const m = new THREE.ShaderMaterial({
      vertexShader: STAR_VERT,
      fragmentShader: STAR_FRAG,
      uniforms: { uTime: MENU_TIME, uPixel: STAR_PIXEL },
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
    });
    return { geometry: g, material: m };
  }, [count]);
  useEffect(
    () => () => {
      geometry.dispose();
      material.dispose();
    },
    [geometry, material],
  );
  useFrame(() => {
    STAR_PIXEL.value = dpr;
  });
  return <points geometry={geometry} material={material} />;
}

/** The lander: a bright streak falling onto the planet every few seconds. */
function Lander({ target, radius }: { target: THREE.Vector3; radius: number }) {
  const mesh = useRef<THREE.Mesh>(null);
  const material = useMemo(
    () =>
      new THREE.ShaderMaterial({
        vertexShader: STREAK_VERT,
        fragmentShader: STREAK_FRAG,
        uniforms: { uFade: LANDER_FADE },
        transparent: true,
        depthWrite: false,
        blending: THREE.AdditiveBlending,
      }),
    [],
  );
  useEffect(() => () => material.dispose(), [material]);
  const tmp = useMemo(
    () => ({
      a: new THREE.Vector3(),
      b: new THREE.Vector3(),
      dir: new THREE.Vector3(),
      up: new THREE.Vector3(0, 1, 0),
      offset: new THREE.Vector3(-3.2, 4.2, 1.5),
    }),
    [],
  );
  useFrame(({ clock }) => {
    const m = mesh.current;
    if (!m) return;
    const period = 9;
    const t = (clock.elapsedTime + 3) % period;
    const dur = 1.6;
    const fade = LANDER_FADE;
    if (t > dur) {
      fade.value = 0;
      m.visible = false;
      return;
    }
    m.visible = true;
    const k = t / dur;
    // From high up and to the left towards a point on the lit limb.
    const end = tmp.b.copy(target).addScaledVector(SUN, radius * 0.98);
    const start = tmp.a.copy(end).add(tmp.offset);
    const eased = k * k * (3 - 2 * k);
    m.position.lerpVectors(start, end, eased);
    m.quaternion.setFromUnitVectors(tmp.up, tmp.dir.subVectors(end, start).normalize());
    m.scale.set(1, 0.4 + 1.6 * Math.sin(Math.PI * k), 1);
    fade.value = Math.sin(Math.PI * Math.min(k * 1.3, 1)) * (k > 0.92 ? (1 - k) / 0.08 : 1);
  });
  return (
    <mesh ref={mesh} material={material}>
      <planeGeometry args={[0.035, 0.9, 1, 1]} />
    </mesh>
  );
}

/** Planet framing: big at the lower right on wide screens, lower on narrow ones. */
function useLayout() {
  const aspect = useThree((s) => s.size.width / Math.max(1, s.size.height));
  const halfH = CAMERA_Z * Math.tan(THREE.MathUtils.degToRad(FOV / 2));
  const halfW = halfH * aspect;
  const wide = aspect > 1.1;
  const radius = wide ? halfH * 0.98 : halfW * 0.95;
  const center = new THREE.Vector3(
    wide ? halfW * 0.56 : 0,
    wide ? -halfH * 0.62 : -halfH * 1.05,
    0,
  );
  return { radius, center, halfW, halfH };
}

function Scene({ revealed }: { revealed: boolean }) {
  const { radius, center, halfW, halfH } = useLayout();
  const spin = useRef<THREE.Group>(null);
  const clouds = useRef<THREE.Mesh>(null);
  const moon = useRef<THREE.Mesh>(null);
  const pointer = useRef({ x: 0, y: 0 });

  const mats = useMemo(
    () => ({
      planet: surfaceMaterial(PLANET_FRAG),
      clouds: (() => {
        const m = surfaceMaterial(CLOUD_FRAG, { uTime: MENU_TIME });
        m.transparent = true;
        m.depthWrite = false;
        return m;
      })(),
      moon: surfaceMaterial(MOON_FRAG),
      atmo: new THREE.ShaderMaterial({
        vertexShader: ATMO_VERT,
        fragmentShader: ATMO_FRAG,
        uniforms: { uSun: { value: SUN } },
        side: THREE.BackSide,
        transparent: true,
        depthWrite: false,
        blending: THREE.AdditiveBlending,
      }),
    }),
    [],
  );
  useEffect(() => () => Object.values(mats).forEach((m) => m.dispose()), [mats]);

  useEffect(() => {
    const onMove = (e: PointerEvent) => {
      pointer.current.x = (e.clientX / window.innerWidth) * 2 - 1;
      pointer.current.y = (e.clientY / window.innerHeight) * 2 - 1;
    };
    window.addEventListener('pointermove', onMove);
    return () => window.removeEventListener('pointermove', onMove);
  }, []);

  useFrame(({ clock, camera }, dt) => {
    const t = clock.elapsedTime;
    MENU_TIME.value = t;
    if (spin.current) spin.current.rotation.y = t * 0.018;
    if (clouds.current) clouds.current.rotation.y = t * 0.006;
    if (moon.current) {
      const a = t * 0.03;
      moon.current.position.set(
        halfW * 0.62 + Math.cos(a) * halfW * 0.08,
        halfH * 0.62 + Math.sin(a) * halfH * 0.04,
        -3,
      );
      moon.current.rotation.y = t * 0.05;
    }
    // Gentle parallax towards the pointer.
    const k = 1 - Math.exp(-dt * 2);
    camera.position.x += (pointer.current.x * 0.35 - camera.position.x) * k;
    camera.position.y += (-pointer.current.y * 0.22 - camera.position.y) * k;
    const zk = 1 - Math.exp(-dt * 1.6);
    camera.position.z += ((revealed ? CAMERA_Z : CAMERA_Z_INTRO) - camera.position.z) * zk;
    camera.lookAt(0, 0, 0);
  });

  return (
    <>
      <Stars />
      <group position={center} rotation={[0.08, 0, 0.32]}>
        <group ref={spin}>
          <mesh material={mats.planet} scale={radius}>
            <sphereGeometry args={[1, 128, 96]} />
          </mesh>
        </group>
        <mesh ref={clouds} material={mats.clouds} scale={radius * 1.012}>
          <sphereGeometry args={[1, 96, 64]} />
        </mesh>
        <mesh material={mats.atmo} scale={radius * 1.07}>
          <sphereGeometry args={[1, 96, 64]} />
        </mesh>
      </group>
      <mesh ref={moon} material={mats.moon} scale={Math.min(halfW, halfH) * 0.07}>
        <sphereGeometry args={[1, 48, 32]} />
      </mesh>
      <Lander target={center} radius={radius} />
    </>
  );
}

/**
 * Camera and scene of the menu backdrop (mounted inside its own `<Canvas>`). The camera starts
 * back and glides in once `revealed` (straight away when the menu opens without the intro).
 */
export function MenuScene({ revealed = true }: { revealed?: boolean }) {
  return (
    <>
      <PerspectiveCamera
        makeDefault
        fov={FOV}
        position={[0, 0, CAMERA_Z_INTRO]}
        near={0.1}
        far={200}
      />
      <Scene revealed={revealed} />
    </>
  );
}
