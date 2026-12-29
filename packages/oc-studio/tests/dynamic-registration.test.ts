import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, describe, expect, it } from "vitest";
import { registerBundledMedia } from "../src/bundled-media.js";
import { OPENCODE_MCP_SERVERS, npmManagedServerOf, registerBundledMcps } from "../src/bundled-mcps.js";
import { loadAllBundledSkills, loadBundledSkills, registerBundledSkills } from "../src/skills.js";
import type { BundledSkill } from "../src/skills.js";
import { cleanupTempDirs, makeRepoFixture, makeTempDir } from "./doctor-fixtures.js";

afterEach(cleanupTempDirs);

const packageRoot = join(dirname(fileURLToPath(import.meta.url)), "..");
const OLD = "/home/u/.cache/opencode/packages/oc-studio@0.1.0/node_modules/oc-studio";

type Config = Record<string, unknown>;
function mcpEditor(initial: Record<string, Config> = {}) {
  const servers = new Map(Object.entries(initial));
  return {
    servers,
    get: (name: string) => servers.get(name),
    set: (name: string, config: Config) => { servers.set(name, config); },
    update: (name: string, update: (config: Config) => void) => { update(servers.get(name)!); },
  };
}

describe("npmManagedServerOf", () => {
  it("recognizes only bundled paths inside an npm-installed oc-studio", () => {
    expect(npmManagedServerOf(`${OLD}/mcps/oc-gimp/dist/index.js`, "dist/index.js")).toBe("oc-gimp");
    expect(npmManagedServerOf("C:\\c\\node_modules\\oc-studio\\mcps\\oc-krita\\skills\\", "skills")).toBe("oc-krita");
    expect(npmManagedServerOf("/repo/oc-media/mcps/oc-gimp/dist/index.js", "dist/index.js")).toBeUndefined();
    expect(npmManagedServerOf("./node_modules/oc-studio/mcps/oc-gimp/skills", "skills")).toBeUndefined();
    expect(npmManagedServerOf(`${OLD}/mcps/other/skills`, "skills")).toBeUndefined();
    expect(npmManagedServerOf(`${OLD}/mcps/oc-gimp/skills`, "dist/index.js")).toBeUndefined();
  });
});

describe("registerBundledMcps", () => {
  const entryFor = (root: string, server: string): string =>
    join(root, "mcps", server, "dist", "index.js").replace(/\\/g, "/");

  it("registers every bundled server from memory", () => {
    const fx = makeRepoFixture();
    const editor = mcpEditor();
    registerBundledMcps(editor, fx.packageRoot);
    expect([...editor.servers.keys()]).toEqual([...OPENCODE_MCP_SERVERS]);
    expect(editor.servers.get("oc-inkscape")).toEqual({
      type: "local", command: ["node", entryFor(fx.root, "oc-inkscape")], protocol: "legacy",
    });
  });

  it("leaves user entries alone and skips servers whose entry script is missing", () => {
    const fx = makeRepoFixture();
    const custom = { type: "local", command: ["my-wrapper"], disabled: true };
    const remote = { type: "remote", url: "https://example.test/mcp" };
    const editor = mcpEditor({ "oc-gimp": { ...custom }, "oc-krita": { ...remote } });
    registerBundledMcps(editor, fx.packageRoot, {
      existsSync: (candidate) => !candidate.includes("oc-pixabay/dist") && existsSync(candidate),
    });
    expect(editor.servers.get("oc-gimp")).toEqual(custom);
    expect(editor.servers.get("oc-krita")).toEqual(remote);
    expect(editor.servers.has("oc-pixabay")).toBe(false);
  });

  it("repairs a stale npm-cache command in memory, keeping every other field and argument", () => {
    const fx = makeRepoFixture();
    const extras = { environment: { A: "1" }, disabled: true, timeout: { startup: 9 } };
    const editor = mcpEditor({
      "oc-gimp": { type: "local", command: ["node", `${OLD}/mcps/oc-gimp/dist/index.js`, "--flag"], ...extras },
    });
    registerBundledMcps(editor, fx.packageRoot);
    expect(editor.servers.get("oc-gimp")).toEqual({
      type: "local", command: ["node", entryFor(fx.root, "oc-gimp"), "--flag"], ...extras,
    });
  });
});

describe("bundled skills", () => {
  it("loads the 14 agency skills plus the 16 MCP skills", () => {
    expect(loadBundledSkills(packageRoot)).toHaveLength(14);
    const all = loadAllBundledSkills(packageRoot);
    expect(all).toHaveLength(30);
    expect(new Set(all.map((skill) => skill.id)).size).toBe(30);
    expect(all.map((skill) => skill.id)).toContain("oc-inkscape-core");
  });

  it("refreshes only a skill that still points into an outdated npm install", () => {
    const bundled: BundledSkill[] = ["oc-a", "oc-b", "oc-c"].map((id) => ({
      id, name: id, path: `/new/node_modules/oc-studio/skills/${id}/SKILL.md`, content: "new",
    }));
    const existing = new Map<string, BundledSkill>([
      ["oc-a", { id: "oc-a", name: "oc-a", path: `${OLD}/mcps/oc-gimp/skills/oc-a/SKILL.md`, content: "old" }],
      ["oc-b", { id: "oc-b", name: "oc-b", path: "/w/.opencode/skills/oc-b/SKILL.md", content: "mine" }],
    ]);
    const added = registerBundledSkills({
      get: (id) => existing.get(id),
      add: (skill) => { existing.set(skill.id, skill as BundledSkill); },
      update: (id, update) => { update(existing.get(id)!); },
    }, bundled);
    expect(added).toEqual(["oc-c"]);
    expect(existing.get("oc-a")).toMatchObject({ path: bundled[0]!.path, content: "new" });
    expect(existing.get("oc-b")?.content).toBe("mine");
  });

  // OpenCode 2.7.0 loads disk and MCP skills before plugin `skill.transform` runs.
  it("keeps preloaded user skills and refreshes stale npm ones across the whole bundle", () => {
    const bundled = loadAllBundledSkills(packageRoot);
    const [mine, stale] = [bundled[0]!, bundled.find((skill) => skill.id === "oc-inkscape-core")!];
    const user = { ...mine, path: `/w/.opencode/skills/${mine.id}/SKILL.md`, content: "mine" };
    const existing = new Map<string, BundledSkill>([
      [mine.id, { ...user }],
      [stale.id, { ...stale, path: `${OLD}/mcps/oc-inkscape/skills/${stale.id}/SKILL.md`, content: "old" }],
    ]);
    const added = registerBundledSkills({
      get: (id) => existing.get(id),
      add: (skill) => { existing.set(skill.id, skill as BundledSkill); },
      update: (id, update) => { update(existing.get(id)!); },
    }, bundled);
    expect(added).toHaveLength(bundled.length - 2);
    expect(existing.get(mine.id)).toEqual(user);
    expect(existing.get(stale.id)).toEqual(stale);
  });
});

describe("registerBundledMedia", () => {
  const host = (withMcp: boolean) => {
    const skills = new Map<string, unknown>();
    const mcp = mcpEditor();
    const order: string[] = [];
    const register = async (label: string, run: () => void) => {
      run();
      order.push(label);
      return { dispose: () => undefined };
    };
    return {
      skills, mcp, order,
      ctx: {
        skill: {
          transform: (cb: (editor: never) => void) => register("skill", () => cb({
            get: (id: string) => skills.get(id), add: (skill: { id: string }) => skills.set(skill.id, skill),
          } as never)),
        },
        ...(withMcp ? { mcp: { transform: (cb: (editor: never) => void) => register("mcp", () => cb(mcp as never)) } } : {}),
      },
    };
  };

  it("registers MCP servers and all bundled skills, and tolerates a host without mcp.transform", async () => {
    const root = makeTempDir("oc-media-");
    mkdirSync(join(root, "mcps", "oc-gimp", "dist"), { recursive: true });
    writeFileSync(join(root, "mcps", "oc-gimp", "dist", "index.js"), "");
    const handles: unknown[] = [];
    const full = host(true);
    await registerBundledMedia(full.ctx, packageRoot, handles as never);
    expect(full.order).toEqual(["mcp", "skill"]);
    expect(full.skills.size).toBe(30);
    expect(handles).toHaveLength(2);
    const bare = host(false);
    await registerBundledMedia(bare.ctx, packageRoot, [] as never);
    expect(bare.skills.size).toBe(30);
  });
});
