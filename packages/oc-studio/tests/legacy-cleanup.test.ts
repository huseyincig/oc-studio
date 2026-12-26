import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { findLegacyEntries, removeLegacyEntries } from "../src/doctor/doctor-config-legacy.js";
import { parseJsonc, patchOpenCodeConfigText } from "../src/doctor/doctor-config-patch.js";
import { applyDoctor } from "../src/doctor/doctor-installers.js";
import { inspectOpenCodeConfig, probeOpenCodeConfig } from "../src/doctor/doctor-opencode-config.js";
import { cleanupTempDirs, makeRepoFixture } from "./doctor-fixtures.js";

afterEach(cleanupTempDirs);

const NPM = "C:/Users/u/.cache/opencode/packages/oc-studio@latest/node_modules/oc-studio";
const server = (name: string, extra: Record<string, unknown> = {}) =>
  ({ type: "local", command: ["node", `${NPM}/mcps/${name}/dist/index.js`], protocol: "legacy", ...extra });
const skill = (name: string): string => `${NPM}/mcps/${name}/skills`;

function put(path: string, value: unknown): void {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, typeof value === "string" ? value : JSON.stringify(value, null, 2));
}
const read = (path: string): Record<string, unknown> => parseJsonc(readFileSync(path, "utf8")) as Record<string, unknown>;

describe("legacy 0.1.0 entries", () => {
  it("removes only untouched npm-managed defaults and keeps comments", () => {
    const kept = {
      "oc-gimp": server("oc-gimp", { environment: { A: "1" } }),
      "oc-krita": server("oc-krita", { disabled: true }),
      "oc-pixabay": server("oc-pixabay", { enabled: false }),
      "oc-inkscape": server("oc-inkscape", { timeout: { startup: 5 } }),
    };
    for (const [name, entry] of Object.entries(kept)) {
      expect(findLegacyEntries({ mcp: { servers: { [name]: entry } } })).toEqual([]);
    }
    for (const extra of [{ cwd: "/x" }, { codemode: false }, { protocol: "auto" }]) {
      expect(findLegacyEntries({ mcp: { servers: { "oc-gimp": server("oc-gimp", extra) } } })).toEqual([]);
    }
    const longer = { type: "local", command: [...server("oc-gimp").command, "--flag"] };
    expect(findLegacyEntries({ mcp: { servers: { "oc-gimp": longer } } })).toEqual([]);

    const source = `{
  // top
  "mcp": { "servers": {
      // mine
      "mine": { "type": "remote", "url": "https://example.test" },
      // about gimp
      "oc-gimp": ${JSON.stringify(server("oc-gimp", { enabled: true }))}
  } },
  "skills": ["${skill("oc-gimp")}", // my skills
    "/home/u/skills"]
}`;
    const { content, removed } = removeLegacyEntries(source);
    expect(removed).toHaveLength(2);
    for (const comment of ["// top", "// mine", "// about gimp", "// my skills"]) expect(content).toContain(comment);
    expect(parseJsonc(content)).toEqual({
      mcp: { servers: { mine: { type: "remote", url: "https://example.test" } } },
      skills: ["/home/u/skills"],
    });
    expect(removeLegacyEntries(content)).toEqual({ content, removed: [] });
  });

  it("drops containers only when the cleanup emptied them", () => {
    const emptied = removeLegacyEntries(JSON.stringify({
      plugins: ["oc-studio"], mcp: { servers: { "oc-gimp": server("oc-gimp") } }, skills: { paths: [skill("oc-gimp")] },
    }));
    expect(parseJsonc(emptied.content)).toEqual({ plugins: ["oc-studio"] });
    const untouched = '{ "mcp": { "servers": {} }, "skills": [] }';
    expect(removeLegacyEntries(untouched)).toEqual({ content: untouched, removed: [] });
    const other = removeLegacyEntries(JSON.stringify({ mcp: { timeout: 5, servers: { "oc-gimp": server("oc-gimp") } } }));
    expect(parseJsonc(other.content)).toEqual({ mcp: { timeout: 5 } });
  });
});

describe("opencode-config without static oc-* entries", () => {
  it("adds only the plugin to a fresh config, or nothing when ensurePlugin is false", () => {
    const fx = makeRepoFixture();
    const fresh = patchOpenCodeConfigText("{}", { packageRoot: fx.packageRoot, pluginEntry: "oc-studio" });
    expect(parseJsonc(fresh.content)).toEqual({ plugins: ["oc-studio"] });
    const skipped = patchOpenCodeConfigText('{"a":1}', { packageRoot: fx.packageRoot, ensurePlugin: false });
    expect(skipped.changed).toBe(false);
  });

  it("creates mcp.servers for MakeMyClip, writes environment, and migrates only MAKEMYCLIP_ keys", () => {
    const fx = makeRepoFixture();
    const options = {
      packageRoot: fx.packageRoot, pluginEntry: "oc-studio",
      makeMyClip: { ffmpegPath: "/usr/bin/ffmpeg", existsSync: () => true },
    };
    const fresh = parseJsonc(patchOpenCodeConfigText("{}", options).content);
    expect(fresh).toMatchObject({
      mcp: { servers: { "makemyclip-editor": { environment: { MAKEMYCLIP_FFMPEG_PATH: "/usr/bin/ffmpeg" } } } },
    });
    const legacy = JSON.stringify({ mcp: { servers: { "makemyclip-editor": {
      type: "local", command: ["clip", "mcp"], env: { MAKEMYCLIP_WHISPER_PATH: "/w", KEEP: "1" },
    } } } });
    const migrated = parseJsonc(patchOpenCodeConfigText(legacy, options).content) as {
      mcp: { servers: { "makemyclip-editor": Record<string, unknown> } };
    };
    expect(migrated.mcp.servers["makemyclip-editor"]).toMatchObject({
      env: { KEEP: "1" },
      environment: { MAKEMYCLIP_WHISPER_PATH: "/w", MAKEMYCLIP_FFMPEG_PATH: "/usr/bin/ffmpeg" },
    });
    expect((migrated.mcp.servers["makemyclip-editor"].env as object)).not.toHaveProperty("MAKEMYCLIP_WHISPER_PATH");
  });
});

describe("doctor legacy migration across scopes", () => {
  function fixture() {
    const fx = makeRepoFixture();
    const globalPath = join(fx.homeDir, ".config", "opencode", "opencode.json");
    const projectPath = join(fx.workspaceDir, ".opencode", "opencode.json");
    put(globalPath, {
      plugins: ["oc-studio"], mcp: { servers: { "oc-gimp": server("oc-gimp") } }, skills: [skill("oc-gimp"), "/mine"],
    });
    return { ...fx, globalPath, projectPath };
  }

  it("needs no static entries once the plugin is registered", () => {
    const fx = fixture();
    put(fx.globalPath, { plugins: ["oc-studio"] });
    expect(probeOpenCodeConfig(fx.deps).status).toBe("ok");
  });

  it("reports stale global entries that a project config does not mask", () => {
    const fx = fixture();
    put(fx.projectPath, { model: "p/m" });
    expect(inspectOpenCodeConfig(fx.deps).legacyManaged).toHaveLength(2);
    expect(probeOpenCodeConfig(fx.deps)).toMatchObject({ status: "warning", fixable: true });
    expect(inspectOpenCodeConfig(fx.deps, "project").legacyManaged).toEqual([]);
  });

  it("cleans every in-scope file, never duplicates the plugin, and reloads once", async () => {
    const fx = fixture();
    put(fx.projectPath, { mcp: { servers: { "oc-krita": server("oc-krita") } } });
    const reloads = { mcp: 0, skill: 0 };
    const deps = {
      ...fx.deps,
      reloadMcp: () => { reloads.mcp += 1; },
      reloadSkill: () => { reloads.skill += 1; },
    };
    const result = await applyDoctor(deps, { confirm: true, targets: ["opencode-config"] });
    expect(result.actions).toMatchObject([{ target: "opencode-config", status: "fixed" }]);
    expect(read(fx.globalPath)).toEqual({ plugins: ["oc-studio"], skills: ["/mine"] });
    expect(read(fx.projectPath)).toEqual({});
    expect(reloads).toEqual({ mcp: 1, skill: 1 });
    expect(result.diff.fixed).toContain("opencode-config");
  });
});
