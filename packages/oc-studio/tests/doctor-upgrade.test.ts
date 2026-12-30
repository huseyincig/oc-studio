import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, describe, expect, it } from "vitest";
import { autoFixableDoctorTargets, buildDoctorChoices } from "../src/doctor/doctor-choices.js";
import { buildDoctorCommandText } from "../src/doctor/doctor-command.js";
import { parseJsonc } from "../src/doctor/doctor-config-patch.js";
import { applyDoctor } from "../src/doctor/doctor-installers.js";
import { findJsonProperty, insertJsonArrayItemsAfter, scanJsonObject } from "../src/doctor/doctor-jsonc.js";
import { applyOcStudioModels, probeOcStudioModels } from "../src/doctor/doctor-models.js";
import { runDoctor } from "../src/doctor/doctor-probes-env.js";
import {
  OC_DOCTOR_APPLY_INPUT_SCHEMA, formatDoctorReport, registerDoctorTools,
} from "../src/doctor/doctor-tools.js";
import type { DoctorToolDefinitionLike } from "../src/doctor/doctor-tools.js";
import type { DoctorApplyResult, DoctorDeps, DoctorItem, DoctorReport } from "../src/doctor/doctor-types.js";
import { STUDIO_MCP_PATTERNS, STUDIO_SKILL_PATTERNS } from "../src/studio-allowlist.js";
import type { ModelInfoLike } from "../src/variants.js";
import { cleanupTempDirs, makeRepoFixture } from "./doctor-fixtures.js";

afterEach(cleanupTempDirs);

const presetPath = join(dirname(fileURLToPath(import.meta.url)), "..", "examples", "oc-studio.opencode-go.json");
const MUSE = "opencode-go/muse-ember-1.1";
const DEEPSEEK = "opencode-go/deepseek-v4.1-flash";
const HY4 = "opencode-go/hy4-flash";
const MIMO = "opencode-go/mimo-v2.6-flash";

const catalog = (refs = [MUSE, DEEPSEEK, HY4, MIMO]): ModelInfoLike[] =>
  refs.map((ref) => {
    const [providerID, modelID] = ref.split("/") as [string, string];
    const variants = ref === MIMO ? [] : ["none", "low", "medium", "high", "xhigh", "max"];
    return { providerID, id: modelID, modelID, variants: variants.map((id) => ({ id })) };
  });

type Doc = { global?: Record<string, unknown>; roles: Record<string, Record<string, unknown>> };

function models(project?: unknown, listModels: () => unknown = () => catalog()) {
  const fx = makeRepoFixture({ listModels: async () => listModels() });
  mkdirSync(join(fx.packageRoot, "examples"), { recursive: true });
  writeFileSync(join(fx.packageRoot, "examples", "oc-studio.opencode-go.json"), readFileSync(presetPath));
  const path = join(fx.workspaceDir, ".opencode", "oc-studio.json");
  mkdirSync(dirname(path), { recursive: true });
  if (project !== undefined) writeFileSync(path, JSON.stringify(project));
  const read = () => JSON.parse(readFileSync(path, "utf8")) as Doc;
  const apply = async (overwriteModels?: boolean, deps: DoctorDeps = fx.deps) =>
    (await applyDoctor(deps, {
      confirm: true, targets: ["oc-studio-models"], scope: "project",
      ...(overwriteModels ? { overwriteModels } : {}),
    })).actions[0]!;
  return { ...fx, path, read, apply };
}

const presetRoles = (): Record<string, Record<string, unknown>> =>
  (JSON.parse(readFileSync(presetPath, "utf8")) as Doc).roles;

describe("model states", () => {
  it("warns about a configured model the live catalog lacks, custom roles included", async () => {
    const fx = models({
      roles: {
        ...presetRoles(),
        helper: { model: "gone/model", instructions: "x" },
        parked: { model: "gone/other", disabled: true },
      },
    });
    const item = await probeOcStudioModels(fx.deps, "project");
    expect(item).toMatchObject({ status: "warning", fixable: false });
    expect(item.summary).toContain("helper (gone/model)");
    expect(item.summary).not.toContain("parked");
  });

  it.each([
    ["empty", () => []],
    ["failing", () => { throw new Error("offline"); }],
  ])("never claims a model is missing when the catalog is %s", async (_name, listModels) => {
    const fx = models({ roles: { ...presetRoles(), helper: { model: "gone/model", instructions: "x" } } }, listModels);
    expect(await probeOcStudioModels(fx.deps, "project")).toMatchObject({ status: "ok", fixable: false });
  });

  it("notes differences from the preset in the hint, ignoring defaultEffort and null fallback", async () => {
    const roles = presetRoles();
    roles.copywriter = { ...roles.copywriter, model: MIMO };
    roles["art-director"] = { ...roles["art-director"], defaultEffort: "deep" };
    roles["brand-guardian"] = { ...roles["brand-guardian"], fallback: null };
    const fx = models({ roles });
    const item = await probeOcStudioModels(fx.deps, "project");
    expect(item).toMatchObject({ status: "ok", fixable: false });
    expect(item.hint).toContain("differs from current preset");
    expect(item.hint).toContain(`copywriter model ${MIMO} -> ${MUSE}`);
    expect(item.hint).toContain("overwriteModels: true");
    expect(item.hint).not.toContain("art-director");
    expect(item.hint).not.toContain("brand-guardian");
    expect(formatDoctorReport(await runDoctor(fx.deps, { scope: "project" }))).toContain(`${MIMO} -> ${MUSE}`);
  });

  it("adds no hint when the configuration matches the preset", async () => {
    const fx = models();
    await fx.apply();
    expect((await probeOcStudioModels(fx.deps, "project")).hint).toBeUndefined();
  });
});

describe("overwriteModels", () => {
  const custom = {
    global: { defaultEffort: "deep", creativeLab: { models: [] }, extra: 1 },
    roles: {
      copywriter: {
        model: "old/copy", defaultEffort: "low", promptFile: "p.md", permissions: { shell: "deny" },
        unknown: true, fallback: null, variantsByEffort: { low: "x" },
      },
      "brand-strategist": { model: "old/brand", variantsByEffort: { deep: "stale" }, fallback: { model: "old/back" } },
      "art-director": { model: "old/art", disabled: true },
      helper: { model: "old/helper" },
    },
  };

  it("replaces preset roles only, keeping user settings, and reports old -> new", async () => {
    const fx = models(custom);
    expect((await fx.apply()).status).toBe("fixed");
    expect(fx.read().roles.copywriter?.model).toBe("old/copy");
    const action = await fx.apply(true);
    expect(action.status).toBe("fixed");
    expect(action.message).toContain(`copywriter model old/copy -> ${MUSE}`);
    expect(action.message).toContain(`brand-strategist model old/brand -> ${DEEPSEEK}`);
    const written = fx.read();
    expect(written.roles.copywriter).toEqual({
      ...custom.roles.copywriter,
      model: MUSE,
      variantsByEffort: { low: "low", balanced: "medium", deep: "high" },
    });
    expect(written.roles["brand-strategist"]).toEqual({
      model: DEEPSEEK,
      variantsByEffort: { low: "low", balanced: "high", deep: "max" },
      fallback: { model: MUSE, variantsByEffort: { low: "low", balanced: "high", deep: "xhigh" } },
    });
    expect(written.roles["art-director"]).toEqual(custom.roles["art-director"]);
    expect(written.roles.helper).toEqual(custom.roles.helper);
    expect(written.global).toEqual(custom.global);
    const after = readFileSync(fx.path, "utf8");
    expect((await fx.apply(true)).status).toBe("already_ok");
    expect(readFileSync(fx.path, "utf8")).toBe(after);
  });

  it("leaves a role alone when its preset model is not in the catalog", async () => {
    const fx = models({ roles: { copywriter: { model: "old/copy" } } }, () => catalog([HY4]));
    await fx.apply(true);
    expect(fx.read().roles.copywriter).toEqual({ model: "old/copy" });
  });

  it("warns when another config layer still overrides the written file", async () => {
    const fx = models({ roles: { copywriter: { model: "old/copy" } } });
    const deps = { ...fx.deps, pluginOptions: { roles: { copywriter: { model: "pinned/model" } } } };
    const action = await fx.apply(true, deps);
    expect(action.message).toMatch(/another config layer still overrides.*copywriter/);
  });

  it("recommends the project scope and keeps warning while the project file overrides", async () => {
    const fx = models({ roles: { copywriter: { model: MIMO }, "art-director": { model: HY4 } } });
    const item = await probeOcStudioModels(fx.deps, "all");
    expect(item.hint).toContain('scope: "project"');
    expect(item.replaceScope).toBe("project");
    const project = readFileSync(fx.path, "utf8");
    const apply = () => applyOcStudioModels(fx.deps, "all", { overwriteModels: true });

    const first = await apply();
    expect(first.status).toBe("fixed");
    const second = await apply();
    expect(second.status).toBe("already_ok");
    for (const action of [first, second]) {
      expect(action.message).toMatch(/another config layer still overrides/);
      expect(action.message).toContain(fx.path);
      expect(action.message).toContain('scope: "project"');
      expect(action.message).toContain("copywriter");
    }
    expect(readFileSync(fx.path, "utf8")).toBe(project);

    await applyOcStudioModels(fx.deps, "project", { overwriteModels: true });
    expect((await apply()).message).not.toContain("overrides");
  });

  it("does not rewrite an unchanged file when only the project keeps stale variants", async () => {
    const fx = models({ roles: { "brand-strategist": { variantsByEffort: { deep: "max" } } } });
    const apply = () => applyOcStudioModels(fx.deps, "all", { overwriteModels: true });
    await apply();
    const second = await apply();
    expect(second.status).toBe("already_ok");
    expect(second.message).toContain('scope: "project"');
  });

  it("recommends the global scope for global drift, and no scope for plugin options", async () => {
    const fx = models();
    const globalPath = join(fx.homeDir, ".config", "opencode", "oc-studio.json");
    mkdirSync(dirname(globalPath), { recursive: true });
    writeFileSync(globalPath, JSON.stringify({ roles: { ...presetRoles(), copywriter: { model: MIMO } } }));
    const item = await probeOcStudioModels(fx.deps, "all");
    expect(item.replaceScope).toBe("global");
    expect(item.hint).toContain('scope: "global"');

    writeFileSync(globalPath, JSON.stringify({ roles: presetRoles() }));
    const pinned = { ...fx.deps, pluginOptions: { roles: { copywriter: { model: MIMO } } } };
    const fromOptions = await probeOcStudioModels(pinned, "all");
    expect(fromOptions.replaceScope).toBeUndefined();
    expect(fromOptions.hint).toContain("plugin options");
    const action = await applyOcStudioModels(pinned, "all", { overwriteModels: true });
    expect(action.message).toMatch(/another config layer still overrides.*plugin options.*copywriter/);
  });

  function tool() {
    const fx = models({ roles: { copywriter: { model: "old/copy" } } });
    const tools: DoctorToolDefinitionLike[] = [];
    registerDoctorTools({ add: (entry) => { tools.push(entry); } }, {
      workspaceDir: fx.workspaceDir, packageRoot: fx.packageRoot, deps: fx.deps,
    });
    const run = async (input: unknown) =>
      (await tools.find((entry) => entry.name === "oc_doctor_apply")!.execute(input)).output as DoctorApplyResult;
    return { ...fx, run };
  }

  it("is validated strictly and passed through by the tool", async () => {
    expect(OC_DOCTOR_APPLY_INPUT_SCHEMA.properties).toHaveProperty("overwriteModels.type", "boolean");
    const fx = tool();
    const base = { confirm: true, scope: "project" };
    await expect(fx.run({ ...base, targets: ["oc-studio-models"], overwriteModels: "true" }))
      .rejects.toThrow(/overwriteModels/);
    for (const targets of [["all"], ["gimp"]]) {
      await expect(fx.run({ ...base, targets, overwriteModels: true })).rejects.toThrow(/oc-studio-models/);
    }
    expect(fx.read().roles.copywriter?.model).toBe("old/copy");
    await fx.run({ ...base, targets: ["oc-studio-models"], overwriteModels: true });
    expect(fx.read().roles.copywriter?.model).toBe(MUSE);
  });
});

describe("studio isolation upgrades", () => {
  const rule = (action: string, resource: string, effect = "allow") => ({ action, resource, effect });
  const oldBlock = [rule("skill.use", "*", "deny"), rule("skill.use", "oc-*")];
  const mine = rule("skill.use", "hyperframes*", "deny");

  function project(policies: unknown[] | undefined, eol = "\n") {
    const fx = makeRepoFixture();
    const path = join(fx.workspaceDir, ".opencode", "opencode.json");
    mkdirSync(dirname(path), { recursive: true });
    if (policies) {
      const lines = policies.map((entry) => `    ${JSON.stringify(entry)}`).join(`,${eol}`);
      writeFileSync(path, ["{", "  // why", '  "policies": [', lines, "  ]", "}", ""].join(eol));
    }
    const itemFor = async (scope: "all" | "global" = "all") =>
      (await runDoctor(fx.deps, { scope })).items.find((entry) => entry.id === "studio-isolation");
    const apply = async () =>
      (await applyDoctor(fx.deps, { confirm: true, targets: ["studio-isolation"] })).actions[0]!;
    const rules = () => (parseJsonc(readFileSync(path, "utf8")) as { policies: unknown[] }).policies;
    return { ...fx, path, itemFor, apply, rules };
  }

  it("reports nothing without a managed block or for the global scope", async () => {
    expect(await project(undefined).itemFor()).toBeUndefined();
    expect(await project([rule("skill.use", "*", "deny")]).itemFor()).toBeUndefined();
    expect(await project([oldBlock[1], oldBlock[0]]).itemFor()).toBeUndefined();
    expect(await project(oldBlock).itemFor("global")).toBeUndefined();
  });

  it("refreshes an outdated block so later user rules still win, idempotently", async () => {
    const fx = project([...oldBlock, mine], "\r\n");
    const item = await fx.itemFor();
    expect(item).toMatchObject({ status: "outdated", fixable: true, target: "studio-isolation" });
    expect(item?.summary).toContain("media-use");
    expect(item?.summary).not.toContain("hyperframes*");

    expect((await fx.apply()).status).toBe("fixed");
    const rules = fx.rules();
    const added = STUDIO_SKILL_PATTERNS.filter((entry) => entry !== "oc-*" && entry !== "hyperframes*");
    expect(rules.filter((entry) => (entry as { action: string }).action === "skill.use"))
      .toEqual([...oldBlock, ...added.map((entry) => rule("skill.use", entry)), mine]);
    // The missing MCP block is new, so it goes first.
    expect(rules).toHaveLength(2 + added.length + 1 + 1 + STUDIO_MCP_PATTERNS.length);
    const written = readFileSync(fx.path, "utf8");
    expect(written).toContain("// why");
    expect(written.replace(/\r\n/g, "")).not.toContain("\n");
    expect(await fx.itemFor()).toMatchObject({ status: "ok", fixable: false });
    expect((await fx.apply()).status).toBe("already_ok");
    expect(readFileSync(fx.path, "utf8")).toBe(written);
  });

  it.each(['{"a":[1,2]}', '{\n  "a": [\n    1, // one\n    2 // two\n  ]\n}', '{"a":[1,2,]}'])(
    "inserts after any element of %j", (text) => {
      for (const index of [0, 1]) {
        const scan = scanJsonObject(text, 0);
        const result = insertJsonArrayItemsAfter(text, findJsonProperty(scan, "a")!, index, [7, 8]);
        const expected = [1, 2];
        expected.splice(index + 1, 0, 7, 8);
        expect((parseJsonc(result) as { a: number[] }).a).toEqual(expected);
        if (text.includes("//")) expect(result).toMatch(/1, \/\/ one\n/);
      }
    });
});

describe("choice groups", () => {
  const item = (target: string, extra: Partial<DoctorItem> = {}): DoctorItem => ({
    id: target, target: target as DoctorItem["target"] & string, title: "EVIL title", status: "missing",
    summary: "EVIL summary", hint: "EVIL hint", fixable: true, ...extra,
  });
  const report = (items: DoctorItem[], configured?: boolean): DoctorReport => ({
    ok: false, platform: "linux", scope: "all", workspaceDir: "/ws", items,
    missing: [], outdated: [], warnings: [],
    ...(configured === undefined ? {} : {
      languagePlan: {
        configured, languages: [], recommendedTargets: ["cmudict"], deferredTargets: [], alreadyInstalled: [],
        ocrLanguages: [], upfrontDownloads: [], firstUseDownloads: [], notes: [],
      },
    }),
  });
  const group = (value: DoctorReport, id: string) => buildDoctorChoices(value).find((entry) => entry.id === id);
  const ids = (value: DoctorReport, id: string) => group(value, id)?.options.map((entry) => entry.id);

  it("never offers installs as a choice; only preferences remain", () => {
    const value = report([
      item("gimp"),
      item("krita", { status: "ok", fixable: false }),
      item("cmudict", { status: "missing" }),
      item("seslen-tts", { status: "outdated" }),
      item("oc-studio-models", { status: "warning" }),
    ], true);
    expect(buildDoctorChoices(value).map((entry) => entry.id)).toEqual(["models"]);
    expect(autoFixableDoctorTargets(value)).toEqual(["gimp", "cmudict", "seslen-tts"]);
    expect(JSON.stringify(buildDoctorChoices(value))).not.toContain("EVIL");
  });

  it("offers only the model group; languages and isolation are never asked", () => {
    expect(buildDoctorChoices(report([], true))).toEqual([]);
    expect(buildDoctorChoices(report([], false))).toEqual([]);
    const outdated = report([item("studio-isolation", { status: "outdated" })]);
    expect(buildDoctorChoices(outdated)).toEqual([]);
    expect(autoFixableDoctorTargets(outdated)).toEqual(["studio-isolation"]);
    const modelsGroup = group(report([item("oc-studio-models", { status: "warning" })]), "models")!;
    expect(modelsGroup.multiple).toBe(false);
    expect(modelsGroup.options.map((entry) => entry.id)).toEqual(["keep", "apply"]);
    const scoped = report([item("oc-studio-models", { status: "ok", fixable: false, replaceable: true, replaceScope: "project" })]);
    expect(formatDoctorReport(scoped)).toContain('overwriteModels: true, scope: "project" })');
  });

  it("renders guidance outside the data markers and a pointer in the report", () => {
    const value = report([item("oc-studio-models", { status: "warning" })]);
    const text = buildDoctorCommandText(value);
    const outside = text.split("<<<OC_DOCTOR_REPORT_BEGIN>>>")[0]!;
    expect(outside).toContain("`question` tool");
    expect(outside).toContain("never put the question in chat text");
    expect(outside).not.toContain("EVIL");
    expect(text.match(/\bask\b/gi)).toHaveLength(1);
    expect(formatDoctorReport(value)).toContain("`question` tool");
    expect(formatDoctorReport(report([]))).not.toContain("`question` tool");
  });
});
