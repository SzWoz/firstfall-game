import { PerformanceMonitor } from '@react-three/drei';
import { useThree } from '@react-three/fiber';
import { useCallback } from 'react';

/** Never render below this pixel ratio, however slow the frames are. */
const MIN_DPR = 1;
/** Above 2 the extra pixels cost a lot and show little. */
const MAX_DPR = 2;
/** Ratios are rounded to this step, so small fps swings don't resize the canvas. */
const DPR_STEP = 0.25;

/** Lower the resolution below the first fps, raise it again above the second. */
const bounds = (refreshRate: number): [number, number] => (refreshRate > 90 ? [55, 100] : [45, 57]);

/**
 * Renders at the screen's full pixel ratio (up to 2) while frames keep up, and lowers it in
 * steps when the frame rate drops (the planet's shaders are fill-rate bound: cost ~ pixels).
 * It goes back up once there is headroom again. Visual only.
 */
export function AdaptiveResolution() {
  const setDpr = useThree((s) => s.setDpr);
  const top = Math.max(MIN_DPR, Math.min(MAX_DPR, window.devicePixelRatio || 1));
  const onChange = useCallback(
    ({ factor }: { factor: number }) => {
      const dpr = MIN_DPR + (top - MIN_DPR) * factor;
      setDpr(Math.max(MIN_DPR, Math.round(dpr / DPR_STEP) * DPR_STEP));
    },
    [setDpr, top],
  );
  return (
    <PerformanceMonitor factor={1} step={0.25} flipflops={4} bounds={bounds} onChange={onChange} />
  );
}
