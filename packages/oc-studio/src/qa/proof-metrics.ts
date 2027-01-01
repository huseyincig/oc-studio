/** Luminance measurements on stored pixel values (WCAG 2.1 relative luminance, sRGB assumed). */
import type { Raster } from "./proof-png.js";
import { createRaster } from "./proof-raster.js";
import type { Sheet } from "./proof-sheets.js";
import type { Region } from "./proof-types.js";

const LINEAR = Array.from({ length: 256 }, (_, value) => {
  const channel = value / 255;
  return channel <= 0.04045 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4;
});

const round = (value: number, digits = 4): number => Math.round(value * 10 ** digits) / 10 ** digits;

/** Transparent pixels are measured as they would sit on white. */
function luminanceOf(data: Buffer, at: number): number {
  const alpha = data[at + 3]! / 255;
  const over = (value: number): number => LINEAR[Math.round(value * alpha + 255 * (1 - alpha))]!;
  return 0.2126 * over(data[at]!) + 0.7152 * over(data[at + 1]!) + 0.0722 * over(data[at + 2]!);
}

/** sRGB transfer curve: linear luminance back to gamma-encoded 0..1. */
const encode = (value: number): number =>
  value <= 0.0031308 ? value * 12.92 : 1.055 * value ** (1 / 2.4) - 0.055;

const percentile = (sorted: ArrayLike<number>, share: number): number =>
  sorted[Math.min(sorted.length - 1, Math.floor(share * sorted.length))]!;

export function valueProof(source: Raster): Sheet {
  const pixels = source.width * source.height;
  const values = new Float32Array(pixels);
  const image = createRaster(source.width, source.height);
  let sum = 0;
  for (let index = 0; index < pixels; index += 1) {
    const value = luminanceOf(source.data, index * 4);
    values[index] = value;
    sum += value;
    const gray = Math.min(255, Math.max(0, Math.round(encode(value) * 255)));
    image.data.set([gray, gray, gray, 255], index * 4);
  }
  values.sort();
  const p5 = round(percentile(values, 0.05));
  const p95 = round(percentile(values, 0.95));
  return {
    image,
    metrics: {
      min: round(values[0]!), max: round(values[pixels - 1]!), mean: round(sum / pixels),
      p5, p95, dynamicRange: round(p95 - p5),
    },
    notes: ["Luminance is linear relative luminance from 0 to 1; transparency is composited onto white."],
  };
}

const ratio = (a: number, b: number): number => (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);

/** Otsu's threshold over 256 bins of gamma-encoded luminance, which keeps dark tones apart. */
function threshold(values: Float32Array): number {
  const bins = new Array<number>(256).fill(0);
  for (const value of values) bins[Math.round(value * 255)]! += 1;
  const total = bins.reduce((sum, count, bin) => sum + count * bin, 0);
  let below = 0;
  let belowSum = 0;
  let best = -1;
  let cut = 0;
  for (let bin = 0; bin < 255; bin += 1) {
    below += bins[bin]!;
    belowSum += bins[bin]! * bin;
    const above = values.length - below;
    if (below === 0 || above === 0) continue;
    const spread = below * above * (belowSum / below - (total - belowSum) / above) ** 2;
    if (spread > best) {
      best = spread;
      cut = bin;
    }
  }
  return (cut + 0.5) / 255;
}

const RIM = 2;
const RING_END = 8;
const FAR = RING_END + 1;

/** Chebyshev distance to the nearest text pixel, capped just past the ring. */
function textDistance(isText: (index: number) => boolean, width: number, height: number): Uint8Array {
  const distance = new Uint8Array(width * height);
  for (let index = 0; index < distance.length; index += 1) distance[index] = isText(index) ? 0 : FAR;
  const sweep = (step: 1 | -1): void => {
    for (let i = 0; i < distance.length; i += 1) {
      const index = step === 1 ? i : distance.length - 1 - i;
      const col = index % width;
      const row = (index - col) / width;
      for (const [dx, dy] of [[-1, 0], [-1, -1], [0, -1], [1, -1]] as const) {
        const cx = col + dx * step;
        const cy = row + dy * step;
        if (cx < 0 || cy < 0 || cx >= width || cy >= height) continue;
        distance[index] = Math.min(distance[index]!, distance[cy * width + cx]! + 1);
      }
    }
  };
  sweep(1);
  sweep(-1);
  return distance;
}

function measure(source: Raster, region: Region): Record<string, unknown> {
  const { x, y, width, height } = region;
  const values = new Float32Array(width * height);
  for (let row = 0; row < height; row += 1) {
    for (let col = 0; col < width; col += 1) {
      values[row * width + col] = luminanceOf(source.data, ((y + row) * source.width + x + col) * 4);
    }
  }
  const encoded = values.map(encode);
  const cut = threshold(encoded);
  let brighter = 0;
  for (const value of encoded) if (value > cut) brighter += 1;
  const base = { ...(region.label ? { label: region.label } : {}), x, y, width, height };
  const verdictFree = (
    worst: number, p10: number, typical: number, flat: boolean, ring = p10, spread = 0,
  ): Record<string, unknown> => ({
    ...base, worstRatio: round(worst, 2), p10Ratio: round(p10, 2), medianRatio: round(typical, 2),
    passesAA: p10 >= 4.5, passesAALarge: p10 >= 3, flat,
    localRingP25Ratio: round(ring, 2), backgroundSpread: round(spread),
  });
  if (brighter === 0 || brighter === values.length) return verdictFree(1, 1, 1, true);
  // The smaller class is taken as the lettering, the larger as what sits behind it.
  const textIsBright = brighter <= values.length / 2;
  const isText = (index: number): boolean => (encoded[index]! > cut) === textIsBright;
  const distance = textDistance(isText, width, height);
  const text: number[] = [];
  const clear: number[] = [];
  const behind: number[] = [];
  const ring: number[] = [];
  for (let index = 0; index < values.length; index += 1) {
    const value = values[index]!;
    if (isText(index)) {
      text.push(value);
      continue;
    }
    behind.push(value);
    if (distance[index]! <= RIM) continue;
    clear.push(value);
    if (distance[index]! <= RING_END) ring.push(value);
  }
  text.sort((a, b) => a - b);
  const foreground = percentile(text, 0.5);
  // Anti-aliased rims are skipped when enough clear background remains.
  const background = clear.length >= 16 ? clear : behind;
  const against = (samples: number[]): number[] =>
    samples.map((value) => ratio(foreground, value)).sort((a, b) => a - b);
  const ratios = against(background);
  const p10 = percentile(ratios, 0.1);
  background.sort((a, b) => a - b);
  return verdictFree(
    ratios[0]!, p10, percentile(ratios, 0.5), false,
    ring.length >= 16 ? percentile(against(ring), 0.25) : p10,
    percentile(background, 0.9) - percentile(background, 0.1),
  );
}

const MAX_REGION_AREA = 4_000_000;
const MAX_TOTAL_AREA = 16_000_000;

export function regionContrast(source: Raster, regions: Region[]): Record<string, unknown> {
  // Checked before any per-pixel array is allocated.
  let total = 0;
  for (const [index, { width, height }] of regions.entries()) {
    if (width * height > MAX_REGION_AREA) throw new Error(`oc_qa_proof regions[${index}] is larger than 4 MP; box the text only.`);
    total += width * height;
  }
  if (total > MAX_TOTAL_AREA) throw new Error("oc_qa_proof regions add up to more than 16 MP; split them across calls.");
  return {
    regions: regions.map((region, index) => {
      if (region.x + region.width > source.width || region.y + region.height > source.height) {
        throw new Error(`oc_qa_proof regions[${index}] lies outside the ${source.width}x${source.height} image.`);
      }
      return measure(source, region);
    }),
    method: "Otsu split per box; the smaller class is the foreground. Ratios compare its median with each background "
      + "pixel more than 2 px away. WCAG thresholds govern legibility: passesAA (4.5) and passesAALarge (3) read "
      + "p10Ratio. localRingP25Ratio reads only the ground 3-8 px around the foreground. On textured or gradient "
      + "grounds (backgroundSpread > 0.08) pair it and medianRatio with a visual check at delivery and 240 px size "
      + "before putting an opaque box over focal imagery. Verify the split visually.",
  };
}
