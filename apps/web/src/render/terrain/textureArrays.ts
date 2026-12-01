/**
 * Packs the ground photos into two texture arrays (color and normal), one layer per variant, so
 * the globe shader can blend any of them with just two samplers.
 */
import { useLoader } from '@react-three/fiber';
import { useEffect, useMemo } from 'react';
import {
  DataArrayTexture,
  ImageLoader,
  LinearMipmapLinearFilter,
  NoColorSpace,
  RepeatWrapping,
  SRGBColorSpace,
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

const packedCache = new WeakMap<HTMLImageElement, GroundTextures>();

/** Loads every variant (suspends until loaded) and returns the packed arrays. */
export function useGroundTextures(): GroundTextures {
  const urls = useMemo(
    () => TEXTURE_LAYERS.flatMap((l) => [textureUrl(l.id, 'diff'), textureUrl(l.id, 'nor')]),
    [],
  );
  // Plain images (not textures): only the packed arrays go to the GPU.
  const images = useLoader(ImageLoader, urls) as HTMLImageElement[];
  const arrays = useMemo(() => {
    // Loads are cached by URL, so a remounted globe reuses the packed arrays.
    const cached = packedCache.get(images[0] as HTMLImageElement);
    if (cached) return cached;
    const packed = {
      color: pack(
        images.filter((_, i) => i % 2 === 0),
        true,
      ),
      normal: pack(
        images.filter((_, i) => i % 2 === 1),
        false,
      ),
    };
    packedCache.set(images[0] as HTMLImageElement, packed);
    return packed;
  }, [images]);
  // Frees the GPU copies; the arrays keep their data and upload again when used again.
  useEffect(
    () => () => {
      arrays.color.dispose();
      arrays.normal.dispose();
    },
    [arrays],
  );
  return arrays;
}
