import { useEffect, useMemo } from 'react';
import { CanvasTexture, LinearFilter, SRGBColorSpace } from 'three';

interface Props {
  text: string;
  color?: string;
  /** World-space height of the label. */
  height?: number;
  position?: [number, number, number];
  bold?: boolean;
}

/** Camera-facing text label rendered to a canvas texture (no DOM overlay, no font download). */
export function TextSprite({
  text,
  color = '#cbd5e1',
  height = 0.6,
  position = [0, 0, 0],
  bold = false,
}: Props) {
  const { texture, aspect } = useMemo(() => {
    const fontPx = 48;
    const font = `${bold ? '700' : '500'} ${fontPx}px system-ui, sans-serif`;
    const canvas = document.createElement('canvas');
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('2D canvas unavailable');
    ctx.font = font;
    const width = Math.ceil(ctx.measureText(text).width) + 16;
    canvas.width = width;
    canvas.height = fontPx + 16;
    ctx.font = font;
    ctx.textBaseline = 'middle';
    ctx.shadowColor = '#000';
    ctx.shadowBlur = 8;
    ctx.fillStyle = color;
    ctx.fillText(text, 8, canvas.height / 2);
    const tex = new CanvasTexture(canvas);
    tex.colorSpace = SRGBColorSpace;
    tex.minFilter = LinearFilter;
    return { texture: tex, aspect: canvas.width / canvas.height };
  }, [text, color, bold]);

  useEffect(() => () => texture.dispose(), [texture]);

  return (
    <sprite position={position} scale={[height * aspect, height, 1]} raycast={() => null}>
      <spriteMaterial map={texture} transparent depthWrite={false} />
    </sprite>
  );
}
