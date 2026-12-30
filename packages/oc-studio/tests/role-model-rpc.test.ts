import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { loadConfig } from "../src/config.js";
import { applyOcStudioModels } from "../src/doctor/doctor-models.js";
import { createDoctorDeps } from "../src/doctor/doctor-types.js";
import { EffortStateManager } from "../src/effort-state.js";
import { OcStudioRpc } from "../src/rpc.js";
import type { ListModelsOutput, SetRoleModelOutput } from "../src/rpc.js";
import { createServerHandlers } from "../src/server-handlers.js";
import { loadModelCatalog } from "../src/variants.js";
import type { ModelInfoLike } from "../src/variants.js";

const packageRoot = join(dirname(fileURLToPath(import.meta.url)), "..");

const EMBER = "opencode-go/muse-ember-1.1";
const DEEPSEEK = "opencode-go/deepseek-v4.1-flash";
const CATALOG: ModelInfoLike[] = [
  { providerID: "opencode-go", id: "muse-ember-1.1", variants: ["low", "medium", "high", "xhigh"] },
  { providerID: "opencode-go", id: "deepseek-v4.1-flash", variants: ["low", "high"] },
  { providerID: "openai", id: "plain-model" },
];

const tempDirs: string[] = [];
let workspace = "";
let globalPath = "";
let projectPath = "";

function makeTempDir(prefix: string): string {
  const dir = mkdtempSync(join(tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}
function writeJson(path: string, value: unknown): void {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, JSON.stringify(value, null, 2), "utf8");
}
function readJson(path: string): any {
  return JSON.parse(readFileSync(path, "utf8"));
}

beforeEach(() => {
  const home = makeTempDir("oc-studio-role-home-");
  workspace = makeTempDir("oc-studio-role-ws-");
  vi.stubEnv("XDG_CONFIG_HOME", join(home, "config"));
  globalPath = join(home, "config", "opencode", "oc-studio.json");
  projectPath = join(workspace, ".opencode", "oc-studio.json");
});

afterEach(() => {
  vi.unstubAllEnvs();
  for (const dir of tempDirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

interface HarnessOptions {
  catalog?: ModelInfoLike[];
  getModelCatalog?: (refresh?: boolean) => Promise<ModelInfoLike[]>;
  pluginOptions?: Record<string, unknown>;
  agentReload?: (() => Promise<void>) | null;
  sessionDirectory?: string;
  roleModelTimeouts?: { catalogMs?: number; liveMs?: number; lockWaitMs?: number };
  syncDirectorSession?: () => Promise<undefined>;
}

function harness(options: HarnessOptions = {}) {
  const load = () => loadConfig({ workspaceDir: workspace, packageRoot, pluginOptions: options.pluginOptions });
  let loaded = load();
  const emitState = vi.fn(async () => undefined);
  const syncDirectorSession = vi.fn(options.syncDirectorSession ?? (async () => undefined));
  const reload = vi.fn(options.agentReload ?? (async () => undefined));
  const handlers = createServerHandlers({
    ctx: {
      session: {
        get: async () => (options.sessionDirectory ? { location: { directory: options.sessionDirectory } } : {}),
      },
      agent: options.agentReload === null ? {} : { reload },
    } as never,
    config: loaded.config,
    loaded,
    getConfig: () => loaded.config,
    getLoaded: () => loaded,
    effortState: new EffortStateManager(),
    getModelCatalog: options.getModelCatalog ?? (async () => options.catalog ?? CATALOG),
    workspaceDir: workspace,
    packageRoot,
    pluginOptions: options.pluginOptions,
    reloadConfig: () => { loaded = load(); },
    syncDirectorSession,
    emitState,
    emitPreview: async () => undefined,
    roleModelTimeouts: options.roleModelTimeouts,
  });
  const set = (roleId: string, model: string) =>
    handlers.setRoleModel({ sessionID: "s1", roleId, model }) as Promise<SetRoleModelOutput>;
  const revert = (roleId: string) =>
    handlers.setRoleModel({ sessionID: "s1", roleId, revert: true }) as Promise<SetRoleModelOutput>;
  return { handlers, set, revert, emitState, syncDirectorSession, reload, config: () => loaded.config };
}

describe("role model RPC contract", () => {
  it("declares the shared schemas", () => {
    const list = OcStudioRpc.methods.listModels as any;
    expect(Object.keys(list.input.properties).sort()).toEqual(["refresh", "sessionID"]);
    expect(list.input.additionalProperties).toBe(false);
    expect(list.output.required).toEqual(["models"]);
    expect(list.output.properties.models.items.required).toEqual(["id", "providerID", "modelID"]);
    const set = OcStudioRpc.methods.setRoleModel as any;
    expect(set.input.required).toEqual(["sessionID", "roleId"]);
    expect(set.input.anyOf).toEqual([
      { required: ["revert"], properties: { revert: { const: true } } },
      { required: ["model"] },
    ]);
    expect(set.input.properties.revert).toEqual({ type: "boolean" });
    expect(set.output.properties).toHaveProperty("canRevert");
    expect(set.output.properties).toHaveProperty("reverted");
    expect(list.output.properties).toHaveProperty("totalCount");
    expect(list.output.properties).toHaveProperty("truncated");
    expect(set.input.properties.roleId).toMatchObject({ minLength: 1, maxLength: 128 });
    expect(set.input.properties.model).toMatchObject({ minLength: 1, maxLength: 256 });
    expect(set.output.required).toEqual(["ok", "roleId"]);
    expect(set.output.properties.scope.enum).toEqual(["global", "project"]);
    expect(set.output.additionalProperties).toBe(false);
  });
});

describe("listModels", () => {
  it("normalizes, deduplicates, sorts and drops unusable entries", async () => {
    const { handlers } = harness({
      catalog: [
        { providerID: "zeta", id: "b", name: "B" } as ModelInfoLike,
        { providerID: "alpha", modelID: "y" },
        { providerID: "alpha", id: "x", modelID: "upstream-x" },
        { id: "zeta/b" },
        { providerID: "alpha", id: "bad#variant" },
        { providerID: "alpha", id: "has space" },
        { providerID: "__proto__", id: "m" },
        { id: "no-provider" },
      ],
    });
    const result = (await handlers.listModels({})) as ListModelsOutput;
    expect(result).toEqual({
      models: [
        { id: "alpha/x", providerID: "alpha", modelID: "x" },
        { id: "alpha/y", providerID: "alpha", modelID: "y" },
        { id: "zeta/b", providerID: "zeta", modelID: "b", name: "B" },
      ],
    });
  });

  it("caps the list at 500 entries and forwards refresh", async () => {
    const getModelCatalog = vi.fn(async () =>
      Array.from({ length: 600 }, (_, index) => ({ providerID: "p", id: `m${index}` })));
    const { handlers } = harness({ getModelCatalog });
    const result = (await handlers.listModels({ refresh: true })) as ListModelsOutput;
    expect(result.models).toHaveLength(500);
    expect(getModelCatalog).toHaveBeenCalledWith(true);
    expect(result).toMatchObject({ totalCount: 600, truncated: true });
  });

  it("reports catalog failures without throwing", async () => {
    const failing = harness({ getModelCatalog: async () => { throw new Error("catalog down"); } });
    await expect(failing.handlers.listModels({})).resolves.toMatchObject({ models: [], error: expect.stringContaining("catalog down") });
    const empty = harness({ catalog: [] });
    await expect(empty.handlers.listModels({})).resolves.toMatchObject({ models: [], error: expect.any(String) });
  });

  it("bypasses the catalog cache on refresh", async () => {
    const list = vi.fn(async () => [{ providerID: "p", id: "m" }]);
    const ctx = { model: { list } };
    await loadModelCatalog(ctx);
    await loadModelCatalog(ctx);
    expect(list).toHaveBeenCalledTimes(1);
    await loadModelCatalog(ctx, { refresh: true });
    expect(list).toHaveBeenCalledTimes(2);
  });
});

describe("setRoleModel", () => {
  it("writes the global config, preserves unrelated settings and reloads live state", async () => {
    writeJson(globalPath, {
      global: { defaultEffort: "deep", creativeLab: { models: [EMBER, DEEPSEEK] } },
      roles: {
        copywriter: {
          model: EMBER, defaultEffort: "low", defaultSkills: ["x"], fallback: { model: DEEPSEEK },
        },
        "art-director": { model: DEEPSEEK },
        custom: { disabled: true },
      },
    });
    const before = readJson(globalPath);
    const h = harness();
    const result = await h.set("copywriter", "openai/plain-model");
    expect(result).toEqual({
      ok: true, roleId: "copywriter", model: "openai/plain-model", previousModel: EMBER,
      writtenPath: globalPath, scope: "global", restartRequired: false, canRevert: true,
    });
    expect(readJson(globalPath)).toEqual({
      ...before,
      roles: { ...before.roles, copywriter: { ...before.roles.copywriter, model: "openai/plain-model" } },
    });
    expect(existsSync(projectPath)).toBe(false);
    expect(h.config().roles.copywriter!.model).toBe("openai/plain-model");
    const state = await h.handlers.getState({ sessionID: "s1" });
    expect(state.roles.find((role) => role.id === "copywriter")?.model).toBe("openai/plain-model");
    expect(h.reload).toHaveBeenCalledTimes(1);
    expect(h.emitState).toHaveBeenCalledWith("s1");
    expect(h.syncDirectorSession).not.toHaveBeenCalled();
  });

  it("creates the global file when none exists", async () => {
    const result = await harness().set("copywriter", DEEPSEEK);
    expect(result).toMatchObject({ ok: true, previousModel: "", scope: "global" });
    expect(readJson(globalPath).roles.copywriter.model).toBe(DEEPSEEK);
  });

  it("writes the project config when it defines the role model", async () => {
    writeJson(globalPath, { roles: { copywriter: { model: DEEPSEEK } } });
    writeJson(projectPath, { roles: { copywriter: { model: EMBER } } });
    const result = await harness().set("copywriter", "openai/plain-model");
    expect(result).toMatchObject({ ok: true, scope: "project", writtenPath: projectPath, previousModel: EMBER });
    expect(readJson(projectPath).roles.copywriter.model).toBe("openai/plain-model");
    expect(readJson(globalPath).roles.copywriter.model).toBe(DEEPSEEK);
  });

  it("writes global when the project config does not define this role's model", async () => {
    writeJson(projectPath, { roles: { copywriter: { defaultEffort: "low" } } });
    const result = await harness().set("copywriter", EMBER);
    expect(result).toMatchObject({ ok: true, scope: "global" });
    expect(readJson(projectPath)).toEqual({ roles: { copywriter: { defaultEffort: "low" } } });
  });

  it("warns when a session workspace write is not what the running plugin loads", async () => {
    const other = makeTempDir("oc-studio-role-session-");
    const otherPath = join(other, ".opencode", "oc-studio.json");
    writeJson(otherPath, { roles: { copywriter: { model: EMBER } } });
    const result = await harness({ sessionDirectory: other }).set("copywriter", DEEPSEEK);
    expect(result).toMatchObject({ ok: true, scope: "project", writtenPath: otherPath, warning: expect.any(String) });
  });

  it("never writes global under the running plugin's own project pin", async () => {
    writeJson(projectPath, { roles: { copywriter: { model: EMBER } } });
    const result = await harness({ sessionDirectory: makeTempDir("oc-studio-role-session-") })
      .set("copywriter", DEEPSEEK);
    expect(result).toMatchObject({ ok: true, scope: "project", writtenPath: projectPath });
    expect(existsSync(globalPath)).toBe(false);
  });

  it.each([
    ["direct", { roles: { copywriter: { model: EMBER } } }],
    ["wrapped", { config: { roles: { copywriter: { model: EMBER } } } }],
  ])("refuses a model pinned in %s plugin options", async (_name, pluginOptions) => {
    writeJson(globalPath, { roles: { copywriter: { model: DEEPSEEK } } });
    const before = readFileSync(globalPath, "utf8");
    const result = await harness({ pluginOptions }).set("copywriter", "openai/plain-model");
    expect(result).toEqual({
      ok: false, roleId: "copywriter",
      error: "This role's model is pinned in OpenCode plugin options; edit your OpenCode config to change it.",
    });
    expect(readFileSync(globalPath, "utf8")).toBe(before);
  });

  it.skipIf(process.platform === "win32")("refuses a symlinked project config", async () => {
    const outside = join(makeTempDir("oc-studio-role-outside-"), "outside.json");
    writeJson(outside, { roles: { copywriter: { model: EMBER } } });
    const before = readFileSync(outside, "utf8");
    mkdirSync(dirname(projectPath), { recursive: true });
    symlinkSync(outside, projectPath);
    const result = await harness().set("copywriter", DEEPSEEK);
    expect(result).toMatchObject({ ok: false, error: expect.stringContaining("symlinked") });
    expect(readFileSync(outside, "utf8")).toBe(before);
    expect(existsSync(globalPath)).toBe(false);
  });

  it("refuses to write when the target file is not valid JSON", async () => {
    mkdirSync(dirname(globalPath), { recursive: true });
    writeFileSync(globalPath, "{ broken", "utf8");
    const result = await harness().set("copywriter", EMBER);
    expect(result).toMatchObject({ ok: false, error: expect.stringContaining("not valid JSON") });
    expect(readFileSync(globalPath, "utf8")).toBe("{ broken");
  });

  it.each(["__proto__", "constructor", "prototype", "creative-lab-seat", "nobody", "toString"])(
    "refuses role id %s",
    async (roleId) => {
      const result = await harness().set(roleId, EMBER);
      expect(result).toMatchObject({ ok: false, roleId, error: expect.any(String) });
      expect(existsSync(globalPath)).toBe(false);
    },
  );

  it.each([
    "muse-ember-1.1", "/muse-ember-1.1", "opencode-go/", `${EMBER}#high`, `${EMBER}\n`, `${EMBER}\u007f`,
    "__proto__/m", "opencode-go/../m", "opencode-go/constructor",
    "opencode-go/unknown", "openai/muse-ember-1.1", "OPENCODE-GO/muse-ember-1.1",
  ])("refuses model %j", async (model) => {
    const result = await harness().set("copywriter", model);
    expect(result).toMatchObject({ ok: false, error: expect.any(String) });
    expect(existsSync(globalPath)).toBe(false);
  });

  it("refuses when the catalog is unavailable", async () => {
    const result = await harness({ getModelCatalog: async () => { throw new Error("down"); } })
      .set("copywriter", EMBER);
    expect(result).toMatchObject({ ok: false, error: expect.any(String) });
    expect(existsSync(globalPath)).toBe(false);
  });

  it("applies documented variants filtered by the live catalog, including role exceptions", async () => {
    writeJson(globalPath, {
      roles: { copywriter: { model: "openai/plain-model", variantsByEffort: { low: "stale" } } },
    });
    const h = harness();
    await h.set("copywriter", EMBER);
    expect(readJson(globalPath).roles.copywriter.variantsByEffort).toEqual({ low: "low", balanced: "medium", deep: "high" });
    await h.set("art-director", EMBER);
    expect(readJson(globalPath).roles["art-director"].variantsByEffort).toEqual({ low: "low", balanced: "high", deep: "xhigh" });
    // Deep is documented as "max", which this catalog entry does not offer.
    await h.set("copywriter", DEEPSEEK);
    expect(readJson(globalPath).roles.copywriter.variantsByEffort).toEqual({ low: "low", balanced: "high" });
    await h.set("copywriter", "openai/plain-model");
    expect(readJson(globalPath).roles.copywriter).not.toHaveProperty("variantsByEffort");
    expect(h.config().roles.copywriter!.variantsByEffort ?? {}).toEqual({});
  });

  it("clears stale variants that a lower layer would still supply", async () => {
    writeJson(globalPath, { roles: { copywriter: { variantsByEffort: { deep: "max" } } } });
    writeJson(projectPath, { roles: { copywriter: { model: EMBER } } });
    const h = harness();
    await h.set("copywriter", "openai/plain-model");
    expect(h.config().roles.copywriter!.variantsByEffort).toEqual({});
  });

  it("warns when a higher layer still supplies old variants", async () => {
    writeJson(projectPath, { roles: { copywriter: { variantsByEffort: { deep: "max" } } } });
    const result = await harness().set("copywriter", "openai/plain-model");
    expect(result).toMatchObject({ ok: true, scope: "global", warning: expect.stringContaining("effort") });
  });

  it("does not rewrite an unchanged model", async () => {
    mkdirSync(dirname(globalPath), { recursive: true });
    const text = `{"roles":{"copywriter":{"model":"${EMBER}","variantsByEffort":{"deep":"xhigh"}}}}`;
    writeFileSync(globalPath, text, "utf8");
    const h = harness();
    expect(await h.set("copywriter", EMBER)).toEqual({
      ok: true, roleId: "copywriter", model: EMBER, previousModel: EMBER, writtenPath: globalPath, scope: "global",
    });
    expect(readFileSync(globalPath, "utf8")).toBe(text);
    expect(h.reload).not.toHaveBeenCalled();
  });

  it("switches the director session when the director model changes", async () => {
    const h = harness();
    await h.set("creative-director", EMBER);
    expect(h.syncDirectorSession).toHaveBeenCalledWith("s1");
  });

  it.each([
    ["throws", async () => { throw new Error("no"); }],
    ["is missing", null],
  ] as const)("requires a restart when agent.reload %s", async (_name, agentReload) => {
    const result = await harness({ agentReload }).set("copywriter", EMBER);
    expect(result).toMatchObject({ ok: true, restartRequired: true });
  });

  it("serializes rapid writes so the last request wins and sibling edits survive", async () => {
    let calls = 0;
    const h = harness({
      // Earlier requests resolve later, which would reorder unserialized writes.
      getModelCatalog: async () => {
        const delay = Math.max(0, 30 - 10 * calls++);
        await new Promise((resolve) => setTimeout(resolve, delay));
        return CATALOG;
      },
    });
    const results = await Promise.all([
      h.set("copywriter", EMBER),
      h.set("art-director", DEEPSEEK),
      h.set("copywriter", DEEPSEEK),
    ]);
    expect(results.map((result) => result.ok)).toEqual([true, true, true]);
    expect(results[2]!.previousModel).toBe(EMBER);
    const roles = readJson(globalPath).roles;
    expect(roles.copywriter.model).toBe(DEEPSEEK);
    expect(roles["art-director"].model).toBe(DEEPSEEK);
  });
});

describe("setRoleModel revert", () => {
  const PLAIN = "openai/plain-model";

  it("restores a pinned variant reference verbatim", async () => {
    writeJson(globalPath, { roles: { copywriter: { model: `${EMBER}#high` } } });
    const before = readJson(globalPath);
    const h = harness();
    expect(await h.set("copywriter", PLAIN)).toMatchObject({
      ok: true, previousModel: `${EMBER}#high`, canRevert: true,
    });
    expect(await h.revert("copywriter")).toMatchObject({
      ok: true, model: `${EMBER}#high`, previousModel: PLAIN, reverted: true, canRevert: false,
    });
    expect(readJson(globalPath)).toEqual(before);
    expect(h.config().roles.copywriter!.model).toBe(`${EMBER}#high`);
    expect(await h.revert("copywriter")).toMatchObject({ ok: false, error: expect.any(String) });
  });

  it("restores custom effort variants", async () => {
    writeJson(globalPath, { roles: { copywriter: { model: EMBER, variantsByEffort: { deep: "xhigh" } } } });
    const before = readJson(globalPath);
    const h = harness();
    await h.set("copywriter", DEEPSEEK);
    expect(await h.revert("copywriter")).toMatchObject({ ok: true, model: EMBER, reverted: true });
    expect(readJson(globalPath)).toEqual(before);
  });

  it("removes the override for a role that used the session default", async () => {
    writeJson(globalPath, { roles: { "art-director": { model: DEEPSEEK } } });
    const before = readJson(globalPath);
    const h = harness();
    expect(await h.set("copywriter", EMBER)).toMatchObject({ previousModel: "", canRevert: true });
    expect(await h.revert("copywriter")).toMatchObject({ ok: true, model: "", reverted: true });
    expect(readJson(globalPath)).toEqual(before);
    expect(h.config().roles.copywriter!.model).toBeUndefined();
  });

  it("reports and restores the target file's model when the session workspace differs", async () => {
    writeJson(globalPath, { roles: { copywriter: { model: PLAIN } } });
    const other = makeTempDir("oc-studio-role-session-");
    const otherPath = join(other, ".opencode", "oc-studio.json");
    writeJson(otherPath, { roles: { copywriter: { model: EMBER } } });
    const h = harness({ sessionDirectory: other });
    expect(await h.set("copywriter", DEEPSEEK)).toMatchObject({ previousModel: EMBER, writtenPath: otherPath });
    expect(await h.revert("copywriter")).toMatchObject({ ok: true, model: EMBER, writtenPath: otherPath });
    expect(readJson(otherPath).roles.copywriter.model).toBe(EMBER);
    expect(readJson(globalPath).roles.copywriter.model).toBe(PLAIN);
  });

  it.each([
    ["model", { model: PLAIN }],
    ["effort variants", { model: DEEPSEEK, variantsByEffort: { deep: "low" } }],
  ])("never overwrites an external %s edit", async (_name, edited) => {
    writeJson(globalPath, { roles: { copywriter: { model: EMBER } } });
    const h = harness();
    await h.set("copywriter", DEEPSEEK);
    writeJson(globalPath, { roles: { copywriter: edited } });
    const text = readFileSync(globalPath, "utf8");
    expect(await h.revert("copywriter")).toMatchObject({ ok: false, error: expect.stringContaining("changed") });
    expect(readFileSync(globalPath, "utf8")).toBe(text);
  });

  it("refuses a revert without a snapshot and a save without a model", async () => {
    const h = harness();
    expect(await h.revert("copywriter")).toMatchObject({ ok: false, error: expect.stringContaining("revert") });
    expect(await h.handlers.setRoleModel({ sessionID: "s1", roleId: "copywriter" }))
      .toMatchObject({ ok: false });
    expect(existsSync(globalPath)).toBe(false);
  });

  it("keeps at most 64 snapshots", async () => {
    const ids = Array.from({ length: 65 }, (_, index) => `custom-${index}`);
    writeJson(globalPath, { roles: Object.fromEntries(ids.map((id) => [id, { model: EMBER }])) });
    const h = harness();
    for (const id of ids) await h.set(id, DEEPSEEK);
    expect(await h.revert(ids[0]!)).toMatchObject({ ok: false });
    expect(await h.revert(ids[64]!)).toMatchObject({ ok: true });
  });
});

describe("setRoleModel concurrency, deadlines and live reload", () => {
  const hang = (): Promise<never> => new Promise<never>(() => undefined);

  it("keeps a save made while the doctor preset waits for its catalog", async () => {
    let release!: (models: ModelInfoLike[]) => void;
    const pending = new Promise<ModelInfoLike[]>((resolve) => { release = resolve; });
    writeJson(globalPath, { roles: {} });
    const deps = createDoctorDeps({ workspaceDir: workspace, packageRoot, listModels: () => pending });
    const doctor = applyOcStudioModels(deps);
    const saved = await harness().set("copywriter", "openai/plain-model");
    expect(saved.ok).toBe(true);
    release(CATALOG);
    expect(await doctor).toMatchObject({ status: "fixed" });
    const roles = readJson(globalPath).roles;
    expect(roles.copywriter.model).toBe("openai/plain-model");
    expect(Object.keys(roles).length).toBeGreaterThan(1);
  });

  it.skipIf(process.platform === "win32")("refuses a symlinked project config before reading it", async () => {
    const outside = join(makeTempDir("oc-studio-role-outside-"), "outside.json");
    writeFileSync(outside, "{ broken", "utf8");
    mkdirSync(dirname(projectPath), { recursive: true });
    symlinkSync(outside, projectPath);
    expect(await harness().set("copywriter", DEEPSEEK))
      .toMatchObject({ ok: false, error: expect.stringContaining("symlinked") });
  });

  it("times out a hung model catalog and still accepts the next save", async () => {
    let calls = 0;
    const h = harness({
      getModelCatalog: () => (calls++ === 0 ? hang() : Promise.resolve(CATALOG)),
      roleModelTimeouts: { catalogMs: 30 },
    });
    const [first, second] = await Promise.all([h.set("copywriter", EMBER), h.set("art-director", DEEPSEEK)]);
    expect(first).toMatchObject({ ok: false, error: expect.stringContaining("timed out") });
    expect(second.ok).toBe(true);
  });

  it("does not let hung host calls block later saves", async () => {
    const h = harness({ agentReload: hang, syncDirectorSession: hang, roleModelTimeouts: { liveMs: 30 } });
    expect(await h.set("creative-director", EMBER)).toMatchObject({ ok: true, restartRequired: true });
    expect(await h.set("copywriter", DEEPSEEK)).toMatchObject({ ok: true, restartRequired: true });
  });

  it("rejects a queued write whose wait deadline expires, and never runs it", async () => {
    const { withConfigWriteLock } = await import("../src/doctor/config-write-lock.js");
    let release!: () => void;
    const held = withConfigWriteLock(globalPath, () => new Promise<void>((resolve) => { release = resolve; }));
    const h = harness({ roleModelTimeouts: { lockWaitMs: 30 } });
    expect(await h.set("copywriter", EMBER)).toMatchObject({ ok: false, error: expect.stringContaining("Timed out") });
    release();
    await held;
    await withConfigWriteLock(globalPath, () => undefined);
    expect(existsSync(globalPath)).toBe(false);
  });

  it("reloads an unchanged file when the running config is stale", async () => {
    const h = harness();
    writeJson(globalPath, { roles: { copywriter: { model: EMBER } } });
    const text = readFileSync(globalPath, "utf8");
    expect(await h.set("copywriter", EMBER)).toMatchObject({ ok: true, restartRequired: false });
    expect(readFileSync(globalPath, "utf8")).toBe(text);
    expect(h.reload).toHaveBeenCalledTimes(1);
    expect(h.config().roles.copywriter!.model).toBe(EMBER);
  });

  it("retries a failed agent reload on the next unchanged save", async () => {
    let calls = 0;
    const h = harness({ agentReload: async () => { if (calls++ === 0) throw new Error("no"); } });
    expect(await h.set("copywriter", EMBER)).toMatchObject({ restartRequired: true });
    expect(await h.set("copywriter", EMBER)).toMatchObject({ ok: true, restartRequired: false });
    await h.set("copywriter", EMBER);
    expect(h.reload).toHaveBeenCalledTimes(2);
  });
});
