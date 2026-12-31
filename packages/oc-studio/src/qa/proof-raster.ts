/** Drawing and resampling primitives for QA proof images. */
import { MAX_PIXELS } from "./proof-png.js";
import type { Raster } from "./proof-png.js";

export type Color = readonly [number, number, number, number];

export const WHITE: Color = [255, 255, 255, 255];
export const BLACK: Color = [0, 0, 0, 255];
export const PANEL: Color = [40, 40, 44, 255];

export function createRaster(width: number, height: number, color: Color = PANEL): Raster {
  if (width * height > MAX_PIXELS) throw new Error("oc_qa_proof output would exceed 64 MP; use fewer or smaller regions.");
  const data = Buffer.alloc(width * height * 4);
  for (let at = 0; at < data.length; at += 4) data.set(color, at);
  return { width, height, data };
}

/** Source-over blend of one straight-alpha color onto a pixel. */
export function blendPixel(target: Raster, x: number, y: number, r: number, g: number, b: number, a: number): void {
  if (x < 0 || y < 0 || x >= target.width || y >= target.height || a === 0) return;
  const at = (y * target.width + x) * 4;
  const data = target.data;
  const under = (data[at + 3]! / 255) * (1 - a / 255);
  const alpha = a / 255 + under;
  data[at] = Math.round((r * (a / 255) + data[at]! * under) / alpha);
  data[at + 1] = Math.round((g * (a / 255) + data[at + 1]! * under) / alpha);
  data[at + 2] = Math.round((b * (a / 255) + data[at + 2]! * under) / alpha);
  data[at + 3] = Math.round(alpha * 255);
}

export function fillRect(target: Raster, x: number, y: number, width: number, height: number, color: Color): void {
  const [r, g, b, a] = color;
  for (let row = Math.max(0, y); row < Math.min(target.height, y + height); row += 1) {
    for (let col = Math.max(0, x); col < Math.min(target.width, x + width); col += 1) blendPixel(target, col, row, r, g, b, a);
  }
}

export function checker(target: Raster, x: number, y: number, width: number, height: number, size = 8): void {
  for (let row = 0; row < height; row += size) {
    for (let col = 0; col < width; col += size) {
      const light = (row / size + col / size) % 2 === 0;
      fillRect(target, x + col, y + row, Math.min(size, width - col), Math.min(size, height - row),
        light ? [225, 225, 225, 255] : [160, 160, 160, 255]);
    }
  }
}

export function draw(target: Raster, source: Raster, x: number, y: number): void {
  for (let row = 0; row < source.height; row += 1) {
    for (let col = 0; col < source.width; col += 1) {
      const at = (row * source.width + col) * 4;
      blendPixel(target, x + col, y + row, source.data[at]!, source.data[at + 1]!, source.data[at + 2]!, source.data[at + 3]!);
    }
  }
}

/** Area average, weighted by alpha; upscaling repeats pixels. */
export function resize(source: Raster, width: number, height: number): Raster {
  if (width === source.width && height === source.height) return source;
  // A tall strip stretched into a wide one costs far more than either image holds.
  if (Math.max(source.width, width) * Math.max(source.height, height) > MAX_PIXELS) {
    throw new Error(
      `oc_qa_proof will not resample ${source.width}x${source.height} to ${width}x${height}; the aspect ratios are too extreme.`);
  }
  const out = createRaster(width, height, [0, 0, 0, 0]);
  for (let y = 0; y < height; y += 1) {
    const top = Math.floor((y * source.height) / height);
    const bottom = Math.max(top + 1, Math.floor(((y + 1) * source.height) / height));
    for (let x = 0; x < width; x += 1) {
      const left = Math.floor((x * source.width) / width);
      const right = Math.max(left + 1, Math.floor(((x + 1) * source.width) / width));
      let r = 0;
      let g = 0;
      let b = 0;
      let a = 0;
      for (let row = top; row < bottom; row += 1) {
        for (let col = left; col < right; col += 1) {
          const at = (row * source.width + col) * 4;
          const alpha = source.data[at + 3]!;
          r += source.data[at]! * alpha;
          g += source.data[at + 1]! * alpha;
          b += source.data[at + 2]! * alpha;
          a += alpha;
        }
      }
      if (a === 0) continue;
      out.data.set([
        Math.round(r / a), Math.round(g / a), Math.round(b / a), Math.round(a / ((bottom - top) * (right - left))),
      ], (y * width + x) * 4);
    }
  }
  return out;
}

/** Scales down to fit a box, keeping the aspect ratio; small images stay as they are. */
export function fit(source: Raster, maxWidth: number, maxHeight: number): Raster {
  const scale = Math.min(1, maxWidth / source.width, maxHeight / source.height);
  return resize(source, Math.max(1, Math.round(source.width * scale)), Math.max(1, Math.round(source.height * scale)));
}

export interface Contained {
  image: Raster;
  /** Where the scaled source lies inside `image`. */
  left: number;
  top: number;
  width: number;
  height: number;
}

/** Scales uniformly to fill one side of the frame and centres on `color`; source alpha is kept. */
export function containOnto(source: Raster, width: number, height: number, color: Color): Contained {
  const scale = Math.min(width / source.width, height / source.height);
  const scaled = resize(source, Math.max(1, Math.round(source.width * scale)), Math.max(1, Math.round(source.height * scale)));
  const out = createRaster(width, height, color);
  const left = Math.floor((width - scaled.width) / 2);
  const top = Math.floor((height - scaled.height) / 2);
  for (let row = 0; row < scaled.height; row += 1) {
    const from = row * scaled.width * 4;
    scaled.data.copy(out.data, ((top + row) * width + left) * 4, from, from + scaled.width * 4);
  }
  return { image: out, left, top, width: scaled.width, height: scaled.height };
}

export function crop(source: Raster, x: number, y: number, width: number, height: number): Raster {
  const data = Buffer.alloc(width * height * 4);
  for (let row = 0; row < height; row += 1) {
    const from = ((y + row) * source.width + x) * 4;
    source.data.copy(data, row * width * 4, from, from + width * 4);
  }
  return { width, height, data };
}
