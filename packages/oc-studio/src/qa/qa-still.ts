/** Still-image checks: print expectations, blank exports and slide-set dimensions. */
import { readFileSync } from "node:fs";
import { readPrintMeta } from "./proof-meta.js";
import { decodePng, pngChunks } from "./proof-png.js";
import { ALPHA_PIX_FMT, blocker, inputArgs, warning } from "./qa-media.js";
import type { QaExpect, QaFileResult, QaFinding } from "./qa-types.js";

/** Channels that differ by no more than this count as one flat colour. */
const FLAT_SPREAD = 2;
/** Lossy encoders add a few levels of noise to a flat colour. */
const LOSSY_FLAT_SPREAD = 4;
/** DPI is stored per metre in PNG, so 300 reads back as 299.9994. */
const DPI_TOLERANCE = 0.5;

const flatFinding = (path: string): QaFinding =>
  warning(path, "flat-image", "The picture is a single flat colour; confirm this is not a blank export.");

export function printFindings(
  path: string, absPath: string, expected: QaExpect = {},
): { findings: QaFinding[]; incomplete: boolean } {
  const { dpi, colorProfile } = expected;
  if (dpi === undefined && colorProfile === undefined) return { findings: [], incomplete: false };
  if (!/\.(png|jpe?g)$/i.test(path)) {
    const note = warning(path, "print-unverified", "DPI and colour profile are only read from PNG and JPEG files.");
    return { findings: [note], incomplete: true };
  }
  const meta = readPrintMeta(readFileSync(absPath));
  const findings: QaFinding[] = [];
  if (dpi !== undefined) {
    const got = meta?.dpiX && meta.dpiY ? Math.min(meta.dpiX, meta.dpiY) : undefined;
    if (!(got !== undefined && got >= dpi - DPI_TOLERANCE)) {
      findings.push(blocker(path, "dpi", `Expected at least ${dpi} DPI, got ${got ?? "no DPI metadata"}.`));
    }
  }
  if (colorProfile !== undefined) {
    const key = (value: string): string => value.toLowerCase().replace(/[^a-z0-9]/g, "");
    // Only genuine gamma-encoded sRGB counts. Standard sRGB is named many
    // ways ("sRGB", "sRGB IEC61966-2.1", "sRGB-elle-V2-srgbtrc.icc",
    // "GIMP built-in sRGB", "sRGB v2", ...); when both sides name it they
    // match, even though neither string contains the other. Linear-gamma /
    // scene-referred variants and other colour spaces are rejected even
    // when the name happens to contain "srgb".
    const nonStandardSrgb = ["linear", "g10", "scrgb", "rec709", "displayp3", "adobergb", "cmyk", "fogra", "prophoto"];
    const isSrgb = (value: string): boolean => {
      const name = key(value);
      return !nonStandardSrgb.some((token) => name.includes(token)) &&
        (name.includes("srgb") || name.includes("iec6196621"));
    };
    const allNames = [meta?.colorProfile, meta?.profileDescription].filter((name): name is string => Boolean(name));
    // A PNG sRGB chunk wins over iCCP: proof-meta then reports the winning
    // colorProfile "sRGB" and keeps a foreign ICC description only as a
    // diagnostic. That description must not become an alternate passing
    // name, so an sRGB win matches on colorProfile alone.
    const srgbWins = meta?.colorProfile !== undefined && isSrgb(meta.colorProfile) &&
      meta.profileDescription !== undefined && !isSrgb(meta.profileDescription);
    const names = srgbWins && meta.colorProfile ? [meta.colorProfile] : allNames;
    const expectedIsSrgb = isSrgb(colorProfile);
    const matches = names.some((name) =>
      expectedIsSrgb ? isSrgb(name) : key(name).includes(key(colorProfile)));
    if (!matches) {
      const got = names.join(" / ") || (meta?.iccProfile ? "embedded ICC profile (unnamed)" : "no embedded profile");
      findings.push(blocker(path, "color-profile", `Expected colour profile ${colorProfile}, got ${got}.`));
    }
  }
  return { findings, incomplete: false };
}

/** Undefined when the file is a PNG that cannot be read directly, such as an interlaced one. */
export function flatPngFindings(path: string, absPath: string): QaFinding[] | undefined {
  const bytes = readFileSync(absPath);
  const raster = decodePng(bytes);
  if (!raster) return pngChunks(bytes).next().value?.type === "IHDR" ? undefined : [];
  const { data } = raster;
  // Colour under fully transparent pixels is never seen.
  const low = [255, 255, 255, 255];
  const high = [0, 0, 0, 0];
  for (let at = 0; at < data.length; at += 4) {
    const alpha = data[at + 3]!;
    for (let channel = 0; channel < 4; channel += 1) {
      const value = channel === 3 ? alpha : alpha === 0 ? 0 : data[at + channel]!;
      if (value < low[channel]!) low[channel] = value;
      if (value > high[channel]!) high[channel] = value;
      if (high[channel]! - low[channel]! > FLAT_SPREAD) return [];
    }
  }
  return [flatFinding(path)];
}

/** FFmpeg argv that logs the range of every plane of the first frame; alpha is not covered. */
export const flatStatsArgs = (absPath: string): string[] => [
  "-hide_banner", "-nostdin", "-nostats", "-v", "info", ...inputArgs(absPath),
  "-frames:v", "1", "-map", "0:V:0", "-vf", "format=yuv444p,signalstats,metadata=mode=print", "-f", "null", "-",
];

/**
 * The delivery formats measured through FFmpeg. A format with alpha may hold its picture in the alpha plane
 * alone, so it is not judged.
 */
export const canMeasureFlat = (path: string, pixFmt: string | undefined): boolean =>
  /\.(png|jpe?g|webp|bmp|tiff?)$/i.test(path) && !ALPHA_PIX_FMT.test(pixFmt ?? "");

export function flatStatsFindings(path: string, stderr: string): QaFinding[] {
  const value = (name: string): number =>
    Number(new RegExp(`lavfi\\.signalstats\\.${name}=(\\d+)`).exec(stderr)?.[1] ?? Number.NaN);
  const flat = ["Y", "U", "V"].every((plane) => value(`${plane}MAX`) - value(`${plane}MIN`) <= LOSSY_FLAT_SPREAD);
  return flat ? [flatFinding(path)] : [];
}

/** Warns on the stills whose size differs from the most common one of the set. */
export function dimensionFindings(files: QaFileResult[]): Array<{ path: string; finding: QaFinding }> {
  const stills = files.filter((file) => file.kind === "image" && file.width && file.height);
  const counts = new Map<string, number>();
  for (const file of stills) {
    const size = `${file.width}x${file.height}`;
    counts.set(size, (counts.get(size) ?? 0) + 1);
  }
  if (counts.size < 2) return [];
  // Ties go to the size seen first, which is the cover slide's.
  const [common] = [...counts].reduce((best, entry) => (entry[1] > best[1] ? entry : best));
  return stills.filter((file) => `${file.width}x${file.height}` !== common).map((file) => ({
    path: file.path,
    finding: warning(file.path, "dimension-mismatch",
      `${file.width}x${file.height} differs from the set's common ${common}; confirm this is intended.`),
  }));
}
