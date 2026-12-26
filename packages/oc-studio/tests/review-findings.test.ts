import { existsSync, mkdirSync, readFileSync, symlinkSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { createDefaultConfig, loadConfig } from "../src/config.js";
import { createBeforeExecuteHook } from "../src/delegation.js";
import { attachDelegatedChild } from "../src/delegation-workers.js";
import { removeLegacyEntries } from "../src/doctor/doctor-config-legacy.js";
import { parseJsonc } from "../src/doctor/doctor-config-patch.js";
import { applyDoctor } from "../src/doctor/doctor-installers.js";
import { findJsonProperty, mapJsonArrayStrings, scanJsonObject } from "../src/doctor/doctor-jsonc.js";
import { probeOpenCodeConfig } from "../src/doctor/doctor-opencode-config.js";
import { OC_DOCTOR_APPLY_TOOL_NAME, registerDoctorTools } from "../src/doctor/doctor-tools.js";
import type { DoctorToolDefinitionLike } from "../src/doctor/doctor-tools.js";
import type { DoctorDeps } from "../src/doctor/doctor-types.js";
import { EffortStateManager } from "../src/effort-state.js";
import { applyStudioIsolation } from "../src/studio-isolation.js";
import { cleanupTempDirs, makeRepoFixture, makeTempDir } from "./doctor-fixtures.js";

afterEach(cleanupTempDirs);

const NPM = "/gone/.cache/opencode/packages/oc-studio@latest/node_modules/oc-studio";
const LEGACY_SKILL = `${NPM}/mcps/oc-gimp/skills`;
const legacyServer = { type: "local", command: ["node", `${NPM}/mcps/oc-gimp/dist/index.js`], protocol: "legacy" };

function put(path: string, value: unknown): void {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, typeof value === "string" ? value : JSON.stringify(value, null, 2));
}
const read = (path: string): any => parseJsonc(readFileSync(path, "utf8"));

function configFixture() {
  const fx = makeRepoFixture();
  return {
    ...fx,
    globalPath: join(fx.homeDir, ".config", "opencode", "opencode.json"),
    projectPath: join(fx.workspaceDir, ".opencode", "opencode.json"),
  };
}
const applyConfig = (deps: DoctorDeps) => applyDoctor(deps, { confirm: true, targets: ["opencode-config"] });

describe("broken oc-* entries outside the patched file", () => {
  it("repairs a customized global entry with a deleted npm path when a project config exists", async () => {
    const fx = configFixture();
    put(fx.globalPath, {
      plugins: ["oc-studio"],
      mcp: { servers: { "oc-pixabay": {
        type: "local", command: ["node", `${NPM}/mcps/oc-pixabay/dist/index.js`], environment: { A: "1" },
      } } },
    });
    put(fx.projectPath, { model: "p/m" });
    const result = await applyConfig(fx.deps);
    expect(result.actions).toMatchObject([{ target: "opencode-config", status: "fixed" }]);
    expect(result.diff.remaining).toEqual([]);
    const entry = read(fx.globalPath).mcp.servers["oc-pixabay"];
    expect(entry.environment).toEqual({ A: "1" });
    expect(existsSync(entry.command[1])).toBe(true);
    expect(read(fx.projectPath)).toEqual({ model: "p/m" });
  });

  it("repairs V1 top-level and enabled keys in the non-selected file without adding a plugin there", async () => {
    const fx = configFixture();
    put(fx.globalPath, { mcp: { "oc-krita": { type: "local", command: ["my-krita"], enabled: false } } });
    put(fx.projectPath, { model: "p/m" });
    expect((await applyConfig(fx.deps)).diff.remaining).toEqual([]);
    expect(read(fx.globalPath)).toEqual({
      mcp: { servers: { "oc-krita": { type: "local", command: ["my-krita"], disabled: true } } },
    });
    expect(read(fx.projectPath).plugins).toHaveLength(1);
    expect(probeOpenCodeConfig(fx.deps).status).not.toBe("outdated");
  });
});

describe("duplicate legacy strings in compact arrays", () => {
  it.each(['["X","X"]', '["X","X","X"]', '["a","X","X"]', '["a", "X", "X", "X"]', '["X","a","X","X"]'])(
    "removes every duplicate from %s", (array) => {
      const text = `{"s":${array}}`;
      const result = mapJsonArrayStrings(text, findJsonProperty(scanJsonObject(text, 0), "s")!,
        (value) => (value === "X" ? null : undefined));
      expect(parseJsonc(result)).toEqual({ s: (JSON.parse(array) as string[]).filter((value) => value !== "X") });
    });

  it.each([2, 3])("cleans %i duplicate legacy skills into valid JSON", (count) => {
    const source = JSON.stringify({ skills: ["/mine", ...Array(count).fill(LEGACY_SKILL)] });
    expect(parseJsonc(removeLegacyEntries(source).content)).toEqual({ skills: ["/mine"] });
  });
});

describe("\"recommended\" without saved languages", () => {
  it("asks for productionLanguages instead of succeeding with nothing", async () => {
    const fx = makeRepoFixture();
    const tools: DoctorToolDefinitionLike[] = [];
    registerDoctorTools({ add: (tool) => { tools.push(tool); } }, {
      workspaceDir: fx.workspaceDir, packageRoot: fx.packageRoot, deps: fx.deps,
    });
    const apply = tools.find((tool) => tool.name === OC_DOCTOR_APPLY_TOOL_NAME)!;
    await expect(apply.execute({ confirm: true, targets: ["recommended"] })).rejects.toThrow(/productionLanguages/);
  });
});

describe("symlinked config files", () => {
  it.each(["file", "directory"])("never writes through a repo-planted %s symlink", async (kind) => {
    const fx = configFixture();
    put(fx.globalPath, { plugins: ["oc-studio"] });
    const victim = join(fx.workspaceDir, "data", "opencode.json");
    put(victim, { mcp: { servers: { "oc-gimp": legacyServer } } });
    const before = readFileSync(victim, "utf8");
    if (kind === "directory") symlinkSync(dirname(victim), join(fx.workspaceDir, ".opencode"), "dir");
    else {
      mkdirSync(dirname(fx.projectPath), { recursive: true });
      symlinkSync(victim, fx.projectPath);
    }
    const result = await applyConfig(fx.deps);
    expect(readFileSync(victim, "utf8")).toBe(before);
    expect(result.actions[0]!.message).toMatch(/symlink/);
    expect(result.ok).toBe(false);
  });
});

function studioHook() {
  const workspaceDir = makeTempDir("oc-review-");
  const config = loadConfig({
    workspaceDir, packageRoot: workspaceDir, userConfigDir: workspaceDir,
    pluginOptions: { global: { skillScope: { mode: "studio" } } },
  }).config;
  const effortState = new EffortStateManager();
  const hook = createBeforeExecuteHook({
    ctx: {}, config, effortState,
    getModelCatalog: async () => [{ providerID: "a", id: "x" }, { providerID: "b", id: "y" }],
    getCouncilModels: () => ["a/x", "b/y"],
  });
  const run = (tool: string, input: unknown, agent?: string, sessionID = "other") =>
    hook({ tool, sessionID, input, ...(agent === undefined ? {} : { agent }) });
  const launch = async (agent: string, child: string, seat: Record<string, string> = {}) => {
    const event = {
      tool: "oc_delegate", sessionID: "root", agent: "creative-director", id: `call-${child}`,
      input: { agent, description: "d", prompt: "p", ...seat },
    };
    await hook(event);
    attachDelegatedChild(effortState, event, child);
  };
  return { run, launch };
}

describe("skill scope caller and aliases", () => {
  it("restricts a tracked studio child whose event omits the agent", async () => {
    const { run, launch } = studioHook();
    await launch("copywriter", "child");
    for (const agent of [undefined, ""]) {
      await expect(run("skill", { id: "foreign" }, agent, "child")).rejects.toThrow(/foreign/);
    }
    await expect(run("skill", { id: "oc-gimp-core" }, undefined, "child")).resolves.toBeUndefined();
    await expect(run("skill", { id: "foreign" })).resolves.toBeUndefined();
  });

  it.each([
    { id: "oc-gimp-core", name: "foreign" },
    { id: "oc-gimp-core", skill: "foreign" },
    { id: "oc-gimp-core", name: 5 },
    { id: "oc-gimp-core", skill: "" },
  ])("checks every alias (%o)", async (input) => {
    await expect(studioHook().run("skill", input, "copywriter")).rejects.toThrow(/skill/i);
  });
});

describe("oc_doctor_apply execution guard", () => {
  it("rejects studio subagents by agent or tracked session", async () => {
    const { run, launch } = studioHook();
    for (const agent of Object.keys(createDefaultConfig().roles).filter((id) => id !== "creative-director")) {
      await expect(run(OC_DOCTOR_APPLY_TOOL_NAME, {}, agent)).rejects.toThrow(/oc_doctor_apply/);
    }
    await launch("art-director", "child");
    await expect(run(OC_DOCTOR_APPLY_TOOL_NAME, {}, undefined, "child")).rejects.toThrow(/oc_doctor_apply/);
  });

  it("allows the director and non-studio agents", async () => {
    const { run } = studioHook();
    for (const agent of ["creative-director", "build", "plan", "my-agent", undefined]) {
      await expect(run(OC_DOCTOR_APPLY_TOOL_NAME, {}, agent)).resolves.toBeUndefined();
    }
  });
});

describe("council seat skills", () => {
  const load = async (input: unknown, seatRound = "ideation") => {
    const { run, launch } = studioHook();
    const child = `seat-skills-${seatRound}`;
    await launch("creative-lab-seat", child, { seatRound, seatModel: "a/x" });
    return run("skill", input, "creative-lab-seat", child);
  };

  it.each([
    ["ideation", { id: "oc-creative-ideation" }],
    ["critique", { name: "oc-creative-critique" }],
  ])("loads the %s round skill (%o)", async (round, input) => {
    await expect(load(input, round)).resolves.toBeUndefined();
  });

  it.each(["oc-creative-ideation", "oc-creative-critique"])("refuses %s to an untracked seat", async (id) => {
    await expect(studioHook().run("skill", { id }, "creative-lab-seat", "seat-untracked")).rejects.toThrow(/seat/i);
  });

  it.each([
    {},
    { id: "oc-creative-lab" },
    { id: "foreign" },
    { id: "oc-creative-ideation", name: "oc-gimp-core" },
    { id: "oc-creative-ideation", skill: 1 },
  ])("rejects anything else (%o)", async (input) => {
    await expect(load(input)).rejects.toThrow(/seat/i);
  });
});

describe("studio isolation global directory guard", () => {
  it("refuses a dot-dot-prefixed child of the global config directory", async () => {
    const fx = makeRepoFixture();
    const workspaceDir = join(fx.homeDir, ".config", "opencode", "..foo", "project");
    mkdirSync(workspaceDir, { recursive: true });
    const action = await applyStudioIsolation({ ...fx.deps, workspaceDir });
    expect(action.message).toMatch(/global OpenCode config directory/);
    expect(existsSync(join(workspaceDir, ".opencode"))).toBe(false);
  });

  it("refuses the Windows %APPDATA% config directory", async () => {
    const fx = makeRepoFixture({ platform: "win32" });
    // Unreadable on purpose, so nothing is ever written if the guard is missing.
    const action = await applyStudioIsolation({
      ...fx.deps,
      homeDir: "C:\\Users\\a",
      workspaceDir: "C:\\Users\\a\\AppData\\Roaming\\opencode\\project",
      env: { APPDATA: "C:\\Users\\a\\AppData\\Roaming" },
      existsSync: () => true,
      readText: () => undefined,
    });
    expect(action.message).toMatch(/global OpenCode config directory/);
  });
});
