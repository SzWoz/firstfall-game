import { useFrame, useThree } from '@react-three/fiber';
import { useRef } from 'react';

/**
 * Canvas pixel ratio range: the screen's ratio, at most 1.5. On a retina (2x) screen that is
 * 56% of the pixels for a barely softer image; the planet's shaders are fill-rate bound, and a
 * fixed ratio keeps the frame time steady (no resolution steps while playing). With 4x MSAA.
 */
const CANVAS_DPR: [number, number] = [1, 1.5];

/** Lowest ratio of the one-time fallback below. */
const FALLBACK_DPR = 1;
/** Frames ignored after the view appears (shader warm-up, uploads), then frames sampled. */
const WARMUP_FRAMES = 90;
const SAMPLE_FRAMES = 120;
/** Median frame time (ms) above which the fallback kicks in: under ~45 fps. */
const SLOW_FRAME_MS = 22;
/** Longer gaps (hidden or throttled page, a stall) say nothing about rendering speed. */
const IGNORE_FRAME_MS = 200;

/** Decided once per page load, kept for every later canvas and view. */
let decided = false;
let fellBack = false;

/** Pixel ratio range for the game canvas (see `CANVAS_DPR` and the fallback below). */
export function canvasDpr(): number | [number, number] {
  return fellBack ? FALLBACK_DPR : CANVAS_DPR;
}

/**
 * One-time resolution fallback for slow GPUs: after warm-up, samples the frame times once; if
 * the median says the GPU can't keep up even at 1.5x, drops to 1x for good. It never raises the
 * ratio again and never runs a second time, so the resolution can't oscillate. Visual only.
 */
export function AdaptiveResolution() {
  const setDpr = useThree((s) => s.setDpr);
  const samples = useRef(new Float32Array(SAMPLE_FRAMES));
  const state = useRef({ frame: 0, count: 0 });
  useFrame(({ viewport }, dt) => {
    if (decided) return;
    const s = state.current;
    if (s.frame++ < WARMUP_FRAMES) return;
    const ms = dt * 1000;
    if (ms <= 0 || ms > IGNORE_FRAME_MS || document.visibilityState !== 'visible') return;
    samples.current[s.count++] = ms;
    if (s.count < SAMPLE_FRAMES) return;
    decided = true;
    const sorted = samples.current.slice().sort();
    const median = sorted[SAMPLE_FRAMES >> 1] as number;
    if (median > SLOW_FRAME_MS && viewport.dpr > FALLBACK_DPR) {
      fellBack = true;
      setDpr(FALLBACK_DPR);
    }
  });
  return null;
}
