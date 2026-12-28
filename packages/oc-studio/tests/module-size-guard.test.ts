import { readFileSync, readdirSync, statSync } from "node:fs";
import { dirname, join, relative, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const REPO = resolve(dirname(fileURLToPath(import.meta.url)), "../../..");

/**
 * Existing cycles broken at load time by a require() inside a function body.
 * Remove an entry once its edge is gone; do not add new ones.
 */
const DEFERRED_CYCLE_EDGES: ReadonlyArray<readonly [from: string, to: string]> = [
  [
    "packages/oc-studio/gui-experimental/shell/embed-surface.js",
    "packages/oc-studio/gui-experimental/shell/studio-registry-redact.js",
  ],
];

function sourceFiles(root: string): string[] {
  return readdirSync(root, { withFileTypes: true }).flatMap((entry) => {
    if (entry.name === "node_modules" || entry.name === "dist") return [];
    const path = join(root, entry.name);
    if (entry.isDirectory()) return sourceFiles(path);
    return /\.(?:ts|js|mjs)$/.test(entry.name) ? [path] : [];
  });
}

const posix = (path: string): string => relative(REPO, path).split(sep).join("/");

const ESM_EDGE =
  /^\s*(?:import|export)\s+(?!type\b)(?:[^'";]*?\s+from\s+)?["'](\.{1,2}\/[^'"]+)["']|\bimport\(\s*["'](\.{1,2}\/[^'"]+)["']\s*\)(?!\.[A-Z])/gm;
const CJS_EDGE = /\brequire\(\s*["'](\.{1,2}\/[^'"]+)["']\s*\)/g;

/** Relative runtime imports of one module (type-only ones are erased). */
function runtimeImports(path: string): string[] {
  const text = readFileSync(path, "utf8");
  const typescript = path.endsWith(".ts");
  return [...text.matchAll(typescript ? ESM_EDGE : CJS_EDGE)].map((match) => {
    const specifier = (match[1] ?? match[2])!;
    return resolve(dirname(path), typescript ? specifier.replace(/\.js$/, ".ts") : specifier);
  });
}

const mcpRoots = readdirSync(join(REPO, "mcps"))
  .filter((name) => name.startsWith("oc-"))
  .map((name) => `mcps/${name}/src`);

describe("module integrity and import cycles", () => {
  it.each([
    "packages/oc-studio/src",
    "packages/oc-studio/gui-experimental",
    "packages/oc-studio/skills",
    "scripts",
    ...mcpRoots,
  ])("scans at least one non-empty source file in %s", (root) => {
    const files = sourceFiles(join(REPO, root));
    expect(files.some((file) => statSync(file).size > 0)).toBe(true);
  });

  it.each([
    "packages/oc-studio/src",
    "packages/oc-studio/gui-experimental",
    ...mcpRoots,
  ])("has no runtime import cycles in %s", (root) => {
    const files = sourceFiles(join(REPO, root));
    expect(files.length).toBeGreaterThan(0);
    const graph = new Map(files.map((file) => [file, runtimeImports(file)]));
    for (const [from, to] of DEFERRED_CYCLE_EDGES) {
      if (!from.startsWith(`${root}/`)) continue;
      const source = join(REPO, from);
      const target = join(REPO, to);
      expect(graph.get(source), `stale deferred edge from ${from}`).toContain(target);
      // Column-zero declarations run at load time, which would make the cycle real.
      expect(readFileSync(source, "utf8")).not.toMatch(
        new RegExp(`^(?:var|let|const)\\b.*require\\(.*${to.split("/").pop()}`, "m"),
      );
      graph.set(source, graph.get(source)!.filter((edge) => edge !== target));
    }
    const done = new Set<string>();
    const stack: string[] = [];
    const cycles: string[] = [];
    const visit = (file: string): void => {
      if (done.has(file)) return;
      const at = stack.indexOf(file);
      if (at >= 0) {
        cycles.push([...stack.slice(at), file].map(posix).join(" -> "));
        return;
      }
      stack.push(file);
      for (const next of graph.get(file) ?? []) visit(next);
      stack.pop();
      done.add(file);
    };
    files.forEach(visit);
    // An edge that resolves to no scanned file would silently escape the check.
    const edges = [...graph.values()].flat();
    expect(edges.length).toBeGreaterThan(0);
    expect(edges.filter((edge) => !graph.has(edge)).map(posix)).toEqual([]);
    expect(cycles).toEqual([]);
  });
});
