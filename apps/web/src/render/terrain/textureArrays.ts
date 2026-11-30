/**
 * Packs the ground photos into two texture arrays (color and normal), one layer per variant, so
 * the globe shader can blend any of them with just two samplers.
 */
import { useTexture } from '@react-three/drei';
import { useEffect, useMemo } from 'react';
import {
  DataArrayTexture,
  LinearMipmapLinearFilter,
  NoColorSpace,
  RepeatWrapping,
  SRGBColorSpace,
  type Texture,
} from 'three';
import { TEXTURE_LAYERS, textureUrl } from './looks';

const SIZE = 512;

function pack(images: readonly CanvasImageSource[], srgb: boolean): DataArrayTexture {
  const canvas = document.createElement('canvas');
  canvas.width = SIZE;
  canvas.height = SIZE;
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  if (!ctx) throw new Error('2D canvas unavailable');
  const layer = SIZE * SIZE * 4;
  const data = new Uint8Array(layer * images.length);
  images.forEach((img, i) => {
    ctx.clearRect(0, 0, SIZE, SIZE);
    ctx.drawImage(img, 0, 0, SIZE, SIZE);
    data.set(ctx.getImageData(0, 0, SIZE, SIZE).data, i * layer);
  });
  const tex = new DataArrayTexture(data, SIZE, SIZE, images.length);
  tex.wrapS = RepeatWrapping;
  tex.wrapT = RepeatWrapping;
  tex.minFilter = LinearMipmapLinearFilter;
  tex.generateMipmaps = true;
  tex.anisotropy = 8;
  tex.colorSpace = srgb ? SRGBColorSpace : NoColorSpace;
  tex.needsUpdate = true;
  return tex;
}

export interface GroundTextures {
  color: DataArrayTexture;
  normal: DataArrayTexture;
}

/** Loads every variant (suspends until loaded) and returns the packed arrays. */
export function useGroundTextures(): GroundTextures {
  const urls = useMemo(
    () => TEXTURE_LAYERS.flatMap((l) => [textureUrl(l.id, 'diff'), textureUrl(l.id, 'nor')]),
    [],
  );
  const loaded = useTexture(urls) as Texture[];
  const arrays = useMemo(() => {
    const images = loaded.map((t) => t.image as CanvasImageSource);
    return {
      color: pack(
        images.filter((_, i) => i % 2 === 0),
        true,
      ),
      normal: pack(
        images.filter((_, i) => i % 2 === 1),
        false,
      ),
    };
  }, [loaded]);
  useEffect(
    () => () => {
      arrays.color.dispose();
      arrays.normal.dispose();
    },
    [arrays],
  );
  return arrays;
}
