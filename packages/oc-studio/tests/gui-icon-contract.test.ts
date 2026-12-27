import { readFileSync, readdirSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join, relative } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const testDir = dirname(fileURLToPath(import.meta.url));
const guiDir = join(testDir, "..", "gui-experimental");

function builtinIconNames(): Set<string> {
  const entry = createRequire(import.meta.url).resolve.paths("@opencode/plugin")!
    .map((root) => join(root, "@opencode/plugin/gui-experimental/opencode.d.ts"));
  for (const file of entry) {
    let source = "";
    try { source = readFileSync(file, "utf8"); } catch { continue; }
    const union = /type BuiltinIconName =([^;]*);/.exec(source)?.[1] ?? "";
    return new Set([...union.matchAll(/"([^"]+)"/g)].map((match) => match[1]));
  }
  throw new Error("@opencode/plugin GUI declarations not found");
}

/** Literal names in `icon: ...` and `ui.icon(...)`, including both ternary branches. */
function iconLiterals(source: string): string[] {
  const names: string[] = [];
  for (const match of source.matchAll(/(?:\bicon:|\bui\.icon\()\s*([^,\n{}]*)/g)) {
    const expression = match[1].trim();
    const direct = /^"([^"]*)"/.exec(expression);
    if (direct) names.push(direct[1]);
    for (const branch of expression.matchAll(/[?:]\s*"([^"]*)"/g)) names.push(branch[1]);
  }
  return names.filter(Boolean);
}

const sources = (dir: string): string[] => readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
  const path = join(dir, entry.name);
  return entry.isDirectory() ? sources(path) : entry.name.endsWith(".js") ? [path] : [];
});

describe("GUI icon contract", () => {
  it("reads literal and ternary icon names", () => {
    expect(iconLiterals(`ui.icon("a", {}); ({ icon: on ? "b" : "c" }); ui.icon(kind === "x" ? "d" : "e", {})`))
      .toEqual(["a", "b", "c", "d", "e"]);
  });

  it("only uses built-in host icon names", () => {
    const valid = builtinIconNames();
    expect(valid.has("flask")).toBe(true);
    const invalid = sources(guiDir).flatMap((file) =>
      iconLiterals(readFileSync(file, "utf8")).filter((name) => !valid.has(name)).map((name) => `${relative(guiDir, file)}: ${name}`));
    expect(invalid).toEqual([]);
  });
});
