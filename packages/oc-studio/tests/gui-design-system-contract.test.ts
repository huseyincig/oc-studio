import { readFileSync, readdirSync } from "node:fs";
import { dirname, join, relative } from "node:path";
import { fileURLToPath } from "node:url";
import { runInNewContext } from "node:vm";
import { describe, expect, it } from "vitest";

// Architectural invariants only: layout and copy stay free to evolve.
const guiDir = join(dirname(fileURLToPath(import.meta.url)), "..", "gui-experimental");
const files = readdirSync(guiDir, { recursive: true, withFileTypes: true })
  .filter((entry) => entry.isFile())
  .map((entry) => relative(guiDir, join(entry.parentPath, entry.name)));
const read = (file: string): string => readFileSync(join(guiDir, file), "utf8");
const locale = (name: string): Record<string, string> => JSON.parse(read(join("locales", name + ".json")));
const offenders = (predicate: (source: string) => boolean): string[] => files.filter((file) => predicate(read(file)));

describe("GUI design system contract", () => {
  it("keeps every source file within 500 physical lines", () => {
    // Locale catalogs are flat data that grows with the UI, so the source cap does not apply.
    const sources = files.filter((file) => dirname(file) !== "locales");
    expect(sources.length).toBeGreaterThan(0);
    expect(sources.filter((file) => read(file).replace(/\n$/, "").split("\n").length > 500)).toEqual([]);
  });

  it("never uses the forbidden Turkish root", () => {
    const root = new RegExp(["y", "a", "r", "a", "t"].join(""), "i");
    expect(offenders((source) => root.test(source))).toEqual([]);
  });

  it("keeps the English and Turkish locales complete", () => {
    const en = locale("en"), tr = locale("tr");
    expect(Object.keys(tr).sort()).toEqual(Object.keys(en).sort());
    for (const strings of [en, tr]) {
      expect(Object.keys(strings).filter((key) => !String(strings[key]).trim())).toEqual([]);
    }
  });

  it("never wraps a live embed in a memo", () => {
    // Scans each balanced Memo( … ) call, so a sibling embed elsewhere in the file is fine.
    const memoized = (source: string): boolean => [...source.matchAll(/\bview\.Memo\s*\(/g)].some((match) => {
      const start = match.index + match[0].length;
      let depth = 1, end = start;
      for (; end < source.length && depth; end += 1) depth += source[end] === "(" ? 1 : source[end] === ")" ? -1 : 0;
      return /\bui\.embed\b/.test(source.slice(start, end));
    });
    expect(offenders(memoized)).toEqual([]);
  });

  it("exports the shared layout and formatting helpers", () => {
    const mod = { exports: {} as Record<string, unknown> };
    runInNewContext(read(join("shell", "studio-ui.js")), { module: mod, exports: mod.exports, require: () => ({}) });
    for (const name of ["usableWidth", "isWidePane", "plainExcerpt", "kvRow", "metricTile", "formatDurationClock", "typeBadgeText"]) {
      expect(typeof mod.exports[name], name).toBe("function");
    }
  });
});
