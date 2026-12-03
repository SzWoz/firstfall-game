import { useEffect, useMemo } from 'react';
import type { CellId } from '@firstfall/sim/grid';
import { buildCellsGeometry } from './geometry';
import { WORLD_SCALE, type PlanetSurface } from './surface';

interface Props {
  surface: PlanetSurface;
  cells: readonly CellId[];
  color: string;
  opacity?: number;
  /** Outline ring instead of a filled cell. */
  ring?: boolean;
  /** Draw order among overlays (higher on top). */
  order?: number;
}

/** Cell markers draped over the globe (move / attack / build targets, selection, hover). */
export function CellOverlay({ surface, cells, color, opacity = 0.45, ring, order = 0 }: Props) {
  const key = cells.join(',');
  const geometry = useMemo(
    () => buildCellsGeometry(surface, cells, { ring, lift: (0.07 + order * 0.005) * WORLD_SCALE }),
    // eslint-disable-next-line react-hooks/exhaustive-deps -- `key` captures the cell list
    [surface, key, ring, order],
  );
  useEffect(() => () => geometry.dispose(), [geometry]);
  if (cells.length === 0) return null;
  return (
    <mesh geometry={geometry} raycast={() => null} renderOrder={10 + order}>
      <meshBasicMaterial
        color={color}
        transparent
        opacity={opacity}
        depthWrite={false}
        polygonOffset
        polygonOffsetFactor={-4 - order}
      />
    </mesh>
  );
}
