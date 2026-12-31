import { describe, expect, it } from "vitest";
import { deflateSync } from "node:zlib";
import { PNG_SIGNATURE } from "../src/png-inspect";
import { addSilhouetteGuide, simplifyRing, traceSilhouette } from "../src/silhouette-trace";
import { findById, parseSvg } from "../src/svg-xml";

type Pixel = [number, number, number, number];
function png(width: number, height: number, pixel: (x: number, y: number) => Pixel): Buffer {
  const stride = width * 4 + 1, raw = Buffer.alloc(height * stride);
  for (let y = 0; y < height; y += 1) for (let x = 0; x < width; x += 1) raw.set(pixel(x, y), y * stride + 1 + x * 4);
  const chunk = (type: string, body: Buffer): Buffer => {
    const out = Buffer.alloc(12 + body.length);
    out.writeUInt32BE(body.length, 0); out.write(type, 4, "ascii"); body.copy(out, 8);
    return out;
  };
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0); ihdr.writeUInt32BE(height, 4); ihdr[8] = 8; ihdr[9] = 6;
  return Buffer.concat([Buffer.from(PNG_SIGNATURE), chunk("IHDR", ihdr), chunk("IDAT", deflateSync(raw)), chunk("IEND", Buffer.alloc(0))]);
}
const rounded = (left: number, top: number, right: number, bottom: number, r: number) => (x: number, y: number): boolean => {
  const px = x + 0.5, py = y + 0.5;
  if (px < left || px > right || py < top || py > bottom) return false;
  return Math.hypot(Math.max(left + r - px, px - (right - r), 0), Math.max(top + r - py, py - (bottom - r), 0)) <= r;
};
const shape = (inside: (x: number, y: number) => boolean) => (x: number, y: number): Pixel => (inside(x, y) ? [0, 0, 0, 255] : [0, 0, 0, 0]);
const OPTIONS = { alphaThreshold: 128, simplifyTolerance: 2 };
const EMPTY = `<svg xmlns="http://www.w3.org/2000/svg" width="300" height="100" viewBox="0 0 300 100"/>`;

/** Flatten the emitted M/L/C path into dense points. */
function sample(d: string): Array<[number, number]> {
  const out: Array<[number, number]> = [];
  let current: [number, number] = [0, 0];
  for (const [, command, body] of d.matchAll(/([MLC])([^MLCZ]*)/g)) {
    const n = body.trim().split(/\s+/).map(Number);
    if (command === "C") for (let step = 1; step <= 32; step += 1) {
      const t = step / 32, u = 1 - t;
      out.push([0, 1].map((axis) => u ** 3 * current[axis] + 3 * u * u * t * n[axis] + 3 * u * t * t * n[2 + axis] + t ** 3 * n[4 + axis]) as [number, number]);
    }
    else out.push([n[0], n[1]]);
    current = [n.at(-2)!, n.at(-1)!];
  }
  return out;
}
function distanceToRing(p: [number, number], ring: Array<{ x: number; y: number }>): number {
  return Math.min(...ring.map((a, i) => {
    const b = ring[(i + 1) % ring.length], dx = b.x - a.x, dy = b.y - a.y;
    const t = Math.max(0, Math.min(1, ((p[0] - a.x) * dx + (p[1] - a.y) * dy) / (dx * dx + dy * dy || 1)));
    return Math.hypot(p[0] - a.x - t * dx, p[1] - a.y - t * dy);
  }));
}

describe("silhouette smoothing", () => {
  it.each([[6], [14]])("stays near the contour of a long rounded rectangle (radius %i)", (radius) => {
    const image = png(300, 100, shape(rounded(10, 10, 290, 90, radius)));
    const source = traceSilhouette(image, { alphaThreshold: 128, simplifyTolerance: 0 });
    const simplified = traceSilhouette(image, OPTIONS);
    const guide = addSilhouetteGuide(EMPTY, simplified, { layerId: "g", smooth: true });
    const d = findById(parseSvg(guide.svg), guide.pathId)!.attrs.d;
    expect(d).toContain("C");
    expect(Math.max(...sample(d).map((point) => distanceToRing(point, source.points)))).toBeLessThan(2.5);
  });
});

describe("full-frame guard", () => {
  it.each([
    ["a photo with four distinct corners", png(40, 40, (x, y) => [x * 6, y * 6, (x + y) % 2 ? 0 : 255, 255])],
    ["tiny rounded transparent corners", png(100, 100, shape(rounded(0, 0, 100, 100, 4)))],
  ])("flags %s", (_name, image) => {
    expect(traceSilhouette(image, OPTIONS).fullFrame).toBe(true);
  });

  it("stays quiet for an isolated subject", () => {
    expect(traceSilhouette(png(40, 40, shape(rounded(10, 10, 30, 30, 2))), OPTIONS).fullFrame).toBe(false);
  });
});

describe("simplification budget", () => {
  const ring = Array.from({ length: 2000 }, (_, i) => ({ x: i, y: (i % 2) * 5 }));

  it("fails cleanly when the budget is exhausted", () => {
    expect(() => simplifyRing(ring, 0, 1000)).toThrow(/too noisy/);
  });

  it("succeeds within the default budget", () => {
    expect(simplifyRing(ring, 0).length).toBeGreaterThan(1000);
  });
});
