import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, isAbsolute, join } from "node:path";
import { fileURLToPath } from "node:url";
import { isDeepStrictEqual } from "node:util";
import { afterEach, describe, expect, it } from "vitest";
import { loadConfig } from "../src/config.js";
import { buildDoctorChoices } from "../src/doctor/doctor-choices.js";
import { ROLE_EFFORT_EXCEPTIONS } from "../src/doctor/doctor-models-preset.js";
import { buildDoctorCommandText } from "../src/doctor/doctor-command.js";
import { applyDoctor } from "../src/doctor/doctor-installers.js";
import { withCapabilityInventory } from "../src/doctor/doctor-inventory.js";
import {
  MODEL_PROFILE_IDS, loadOcStudioModelProfile, loadOcStudioModelsPreset, probeOcStudioModels,
} from "../src/doctor/doctor-models.js";
import type { ModelProfileId } from "../src/doctor/doctor-models.js";
import { runDoctor } from "../src/doctor/doctor-probes-env.js";
import {
  OC_DOCTOR_APPLY_INPUT_SCHEMA, formatDoctorReport, registerDoctorTools,
} from "../src/doctor/doctor-tools.js";
import type { DoctorToolDefinitionLike } from "../src/doctor/doctor-tools.js";
import {
  DOCTOR_ALL_TARGETS,
  DOCTOR_TARGET_IDS,
  createDoctorDeps,
  doctorTargetTitle,
} from "../src/doctor/doctor-types.js";
import type { DoctorApplyResult, DoctorDeps, DoctorReport } from "../src/doctor/doctor-types.js";
import type { ModelInfoLike } from "../src/variants.js";
import { cleanupTempDirs, listTree, makeRepoFixture } from "./doctor-fixtures.js";

const packageRoot = join(dirname(fileURLToPath(import.meta.url)), "..");
const presetPath = join(packageRoot, "examples", "oc-studio.opencode-go.json");
const examplePath = join(packageRoot, "examples", "oc-studio.example.json");

interface PresetRole {
  model: string;
  defaultEffort?: string;
  variantsByEffort?: Record<string, string>;
  fallback?: { model: string; variantsByEffort?: Record<string, string> };
}

interface PresetShape {
  global: {
    defaultEffort: string;
    directorId: string;
    creativeLab: { models: string[]; variantsByModel: Record<string, Record<string, string>> };
  };
  roles: Record<string, PresetRole>;
}

interface WrittenDoc {
  global?: Record<string, unknown>;
  creativeLab?: unknown;
  defaultEffort?: string;
  directorId?: string;
  roles: Record<string, Record<string, unknown>>;
}

const preset = JSON.parse(readFileSync(presetPath, "utf8")) as PresetShape;
const ADVERTISED_VARIANTS = ["low", "medium", "high", "xhigh", "max"];
const NO_OVERRIDES_SUMMARY =
  "No role-specific model overrides configured; roles inherit the active session model.";

const MUSE = "opencode-go/muse-ember-1.1";
const DEEPSEEK = "opencode-go/deepseek-v4.1-flash";
const HY4 = "opencode-go/hy4-flash";
const MIMO = "opencode-go/mimo-v2.6-flash";

/** Variant lists shaped like the OpenCode Go models; MiMo stays as a live but unrecommended model. */
const LIVE_VARIANTS: Record<string, string[]> = {
  [MUSE]: ["low", "medium", "high", "xhigh", "max"],
  [DEEPSEEK]: ["low", "high", "max"],
  [HY4]: ["none", "low", "high"],
  [MIMO]: [],
};

afterEach(cleanupTempDirs);

function catalogEntry(ref: string, variants: readonly string[]): ModelInfoLike {
  const slash = ref.indexOf("/");
  const providerID = ref.slice(0, slash);
  const modelID = ref.slice(slash + 1);
  return { providerID, id: modelID, modelID, variants: variants.map((id) => ({ id })) };
}

const liveCatalog = (refs: readonly string[] = Object.keys(LIVE_VARIANTS)): ModelInfoLike[] =>
  refs.map((ref) => catalogEntry(ref, LIVE_VARIANTS[ref]!));

const buildCatalog = (variants: readonly string[]): ModelInfoLike[] =>
  Object.keys(LIVE_VARIANTS).map((ref) => catalogEntry(ref, variants));

function filterTiers(
  raw: Record<string, string> | undefined,
  variants: readonly string[],
): Record<string, string> | undefined {
  const filtered: Record<string, string> = {};
  for (const tier of ["low", "balanced", "deep"]) {
    const value = raw?.[tier];
    if (value && variants.includes(value)) filtered[tier] = value;
  }
  return Object.keys(filtered).length > 0 ? filtered : undefined;
}

function expectedRole(roleId: string, variants: readonly string[]): Record<string, unknown> {
  const role = preset.roles[roleId]!;
  const own = filterTiers(role.variantsByEffort, variants);
  const backup = filterTiers(role.fallback?.variantsByEffort, variants);
  return {
    model: role.model,
    defaultEffort: role.defaultEffort,
    ...(own ? { variantsByEffort: own } : {}),
    ...(role.fallback
      ? { fallback: { model: role.fallback.model, ...(backup ? { variantsByEffort: backup } : {}) } }
      : {}),
  };
}

function expectedLab(variants: readonly string[]) {
  const entries = Object.entries(preset.global.creativeLab.variantsByModel).flatMap(([key, raw]) => {
    const filtered = filterTiers(raw, variants);
    return filtered ? [[key, filtered] as const] : [];
  });
  return {
    models: preset.global.creativeLab.models,
    ...(entries.length > 0 ? { variantsByModel: Object.fromEntries(entries) } : {}),
  };
}

function makeModelsFixture(
  options: {
    listModels?: (() => Promise<unknown> | unknown) | null;
    existingProject?: unknown;
    existingRawProject?: string;
  } = {},
) {
  const overrides = options.listModels === null
    ? {}
    : {
        listModels:
          options.listModels ?? (async () => buildCatalog(ADVERTISED_VARIANTS)),
      };
  const fx = makeRepoFixture(overrides);
  const examplesDir = join(fx.packageRoot, "examples");
  mkdirSync(examplesDir, { recursive: true });
  writeFileSync(
    join(examplesDir, "oc-studio.opencode-go.json"),
    readFileSync(presetPath, "utf8"),
    "utf8",
  );
  const projectPath = join(fx.workspaceDir, ".opencode", "oc-studio.json");
  if (options.existingRawProject !== undefined) {
    mkdirSync(dirname(projectPath), { recursive: true });
    writeFileSync(projectPath, options.existingRawProject, "utf8");
  } else if (options.existingProject !== undefined) {
    mkdirSync(dirname(projectPath), { recursive: true });
    writeFileSync(projectPath, `${JSON.stringify(options.existingProject, null, 2)}\n`, "utf8");
  }
  const globalPath = join(fx.homeDir, ".config", "opencode", "oc-studio.json");
  return { fx, projectPath, globalPath };
}

async function applyTo(
  options: { catalog?: ModelInfoLike[]; existingProject?: unknown; existingGlobal?: unknown } = {},
) {
  const catalog = options.catalog ?? liveCatalog();
  const fixture = makeModelsFixture({
    listModels: async () => catalog,
    existingProject: options.existingProject,
  });
  if (options.existingGlobal !== undefined) {
    mkdirSync(dirname(fixture.globalPath), { recursive: true });
    writeFileSync(fixture.globalPath, JSON.stringify(options.existingGlobal), "utf8");
  }
  const apply = () =>
    applyDoctor(fixture.fx.deps, { confirm: true, targets: ["oc-studio-models"], scope: "project" });
  const result = await apply();
  const read = () => JSON.parse(readFileSync(fixture.projectPath, "utf8")) as WrittenDoc;
  return { ...fixture, apply, result, read };
}

describe("declarative role model preset", () => {
  it("parses cleanly through loadConfig with zero warnings and syncs example skills", () => {
    const fx = makeRepoFixture();
    const loaded = loadConfig({
      workspaceDir: fx.workspaceDir,
      packageRoot: fx.packageRoot,
      userConfigDir: join(fx.homeDir, "config"),
      pluginOptions: preset,
    });
    expect(loaded.warnings).toEqual([]);
    for (const [roleId, role] of Object.entries(preset.roles)) {
      expect(loaded.config.roles[roleId]?.model).toBe(role.model);
      expect(loaded.config.roles[roleId]?.defaultEffort).toBe("balanced");
      expect(loaded.config.roles[roleId]?.fallback).toEqual(role.fallback);
    }
    expect(loaded.config.global.creativeLab).toEqual(preset.global.creativeLab);
    const example = JSON.parse(readFileSync(examplePath, "utf8")) as {
      global: { creativeLab: Record<string, unknown> };
      roles: Record<string, { defaultSkills?: string[]; defaultEffort?: string; fallback?: unknown }>;
    };
    expect(example.global.creativeLab).toEqual({ models: [], variantsByModel: {} });
    for (const role of Object.values(example.roles)) {
      expect(role.defaultEffort).toBe("balanced");
      expect(role.fallback).toBeNull();
    }
    for (const roleId of ["motion-designer", "brand-guardian"]) {
      expect(example.roles[roleId]?.defaultSkills).toContain("oc-ffmpeg-production");
      expect(example.roles[roleId]?.defaultSkills).toContain("oc-voiceover-captions");
    }
    for (const roleId of ["brand-strategist", "copywriter", "motion-designer"]) {
      expect(example.roles[roleId]?.defaultSkills).toContain("oc-social-growth-research");
    }
    expect(example.roles["art-director"]?.defaultSkills).toContain("oc-local-image-prep");
  });

  it("pins the recommended model distribution", () => {
    const museTiers = { low: "low", balanced: "high", deep: "xhigh" };
    const deepseekTiers = { low: "low", balanced: "high", deep: "max" };
    const hy4Tiers = { low: "none", balanced: "high", deep: "high" };
    const museBackup = { model: MUSE, variantsByEffort: museTiers };
    const deepseekBackup = { model: DEEPSEEK, variantsByEffort: deepseekTiers };
    const role = (model: string, extra: Record<string, unknown>) => ({ model, defaultEffort: "balanced", ...extra });
    expect(preset).toEqual({
      global: {
        defaultEffort: "auto",
        directorId: "creative-director",
        creativeLab: {
          models: [MUSE, DEEPSEEK, HY4],
          variantsByModel: {
            [MUSE]: museTiers,
            [DEEPSEEK]: deepseekTiers,
            [HY4]: hy4Tiers,
          },
        },
      },
      roles: {
        "creative-director": role(MUSE, { variantsByEffort: museTiers, fallback: deepseekBackup }),
        "brand-strategist": role(DEEPSEEK, { variantsByEffort: deepseekTiers, fallback: museBackup }),
        copywriter: role(MUSE, {
          variantsByEffort: { low: "low", balanced: "medium", deep: "high" },
          fallback: { model: HY4, variantsByEffort: hy4Tiers },
        }),
        "art-director": role(DEEPSEEK, {
          variantsByEffort: deepseekTiers, fallback: { model: HY4, variantsByEffort: hy4Tiers },
        }),
        "motion-designer": role(DEEPSEEK, { variantsByEffort: deepseekTiers, fallback: museBackup }),
        "brand-guardian": role(MUSE, { variantsByEffort: museTiers, fallback: deepseekBackup }),
      },
    });
    expect(JSON.stringify(preset).toLowerCase()).not.toContain("mimo");
  });
});

describe("oc-studio-models doctor target", () => {
  it("registers explicit-only target metadata and command guidance", () => {
    expect(DOCTOR_TARGET_IDS).toContain("oc-studio-models");
    expect(DOCTOR_ALL_TARGETS).not.toContain("repo-update");
    expect(DOCTOR_ALL_TARGETS).not.toContain("oc-studio-models");
    for (const target of ["yt-dlp", "realesrgan", "rembg"] as const) {
      expect(DOCTOR_ALL_TARGETS).toContain(target);
    }
    expect(doctorTargetTitle("oc-studio-models")).toBe("Role Model & Variant Preset");
    expect(doctorTargetTitle("realesrgan")).toBe("Real-ESRGAN NCNN Vulkan");
    const text = buildDoctorCommandText({
      ok: true,
      platform: "linux",
      scope: "all",
      workspaceDir: "/ws",
      items: [],
      missing: [],
      outdated: [],
      warnings: [],
    });
    expect(text).toContain("oc-studio-models");
    expect(text).toContain("explicit-only");
    expect(text).toContain(".opencode/oc-studio.json");
    expect(text).toContain("~/.config/opencode/oc-studio.json");
    expect(text).toContain("repo-update and oc-studio-models");
  });

  it("suggests catalog-verified presets, preserves existing config, filters variants, and is idempotent", async () => {
    const customRoleName = "release-coordinator";
    const preservedRoleId = "art-director";
    const preservedModel = "example-vendor/custom-model#high";
    const { fx, projectPath } = makeModelsFixture({
      // The custom role's model must be offered, or it is reported as missing from the catalog.
      listModels: async () => [
        ...buildCatalog(ADVERTISED_VARIANTS),
        catalogEntry("example-vendor/custom-role", []),
      ],
      existingProject: {
        global: {
          defaultEffort: "deep",
          directorId: "creative-director",
          assetDirs: ["assets", "custom-dir"],
          extraSetting: true,
        },
        roles: {
          [preservedRoleId]: {
            model: preservedModel,
            defaultEffort: "low",
            disabled: true,
            customField: "keep",
          },
          [customRoleName]: { model: "example-vendor/custom-role", defaultEffort: "balanced" },
        },
      },
    });
    const report = await runDoctor(fx.deps, { scope: "project" });
    const item = report.items.find((entry) => entry.target === "oc-studio-models");
    expect(item?.status).toBe("warning");
    expect(item?.fixable).toBe(true);
    expect(item?.summary).toContain("Recommended");
    expect(item?.detail).toContain(
      `creative-director -> ${preset.roles["creative-director"]!.model}`,
    );
    expect(item?.detail).toContain("low=low");
    expect(item?.detail).toContain(`fallback ${DEEPSEEK}`);
    expect(item?.detail).toContain("creativeLab ->");
    expect(item?.detail).not.toContain(`${preservedRoleId} ->`);
    expect(item?.hint).toContain("explicit-only");
    expect(item?.hint).toContain("oc_doctor_apply");
    expect(item?.hint).toContain('targets: ["oc-studio-models"]');
    expect(item?.hint).toContain("confirm: true");
    expect(item?.hint).toContain("project");
    expect(item?.hint).toContain("global");

    const result = await applyDoctor(fx.deps, {
      confirm: true,
      targets: ["oc-studio-models"],
      scope: "project",
    });
    expect(result.requested).toEqual(["oc-studio-models"]);
    expect(result.actions[0]).toMatchObject({ target: "oc-studio-models", status: "fixed" });
    expect(result.actions[0]?.message).toContain(projectPath);
    expect(result.actions[0]?.message).toContain("creative-director");
    expect(result.actions[0]?.message).not.toContain(preservedRoleId);
    expect(result.ok).toBe(true);
    expect(result.diff.fixed).toContain("oc-studio-models");
    expect(existsSync(projectPath)).toBe(true);
    expect(listTree(fx.workspaceDir).some((entry) => entry.includes(".bak") || entry.endsWith(".tmp"))).toBe(false);

    const written = JSON.parse(readFileSync(projectPath, "utf8")) as WrittenDoc;
    expect(written.global).toEqual({
      defaultEffort: "deep",
      directorId: "creative-director",
      assetDirs: ["assets", "custom-dir"],
      extraSetting: true,
      creativeLab: expectedLab(ADVERTISED_VARIANTS),
    });
    expect(written.roles[preservedRoleId]).toMatchObject({
      model: preservedModel,
      defaultEffort: "low",
      disabled: true,
      customField: "keep",
    });
    expect(written.roles[preservedRoleId]).not.toHaveProperty("fallback");
    expect(written.roles[customRoleName]).toMatchObject({
      model: "example-vendor/custom-role",
      defaultEffort: "balanced",
    });
    for (const roleId of ["copywriter", "creative-director", "brand-guardian"]) {
      expect(written.roles[roleId]).toEqual(expectedRole(roleId, ADVERTISED_VARIANTS));
    }
    const backup = written.roles.copywriter?.fallback as { variantsByEffort: Record<string, string> };
    expect(backup.variantsByEffort.low).toBeUndefined();

    const after = await runDoctor(fx.deps, { scope: "project" });
    const afterItem = after.items.find((entry) => entry.target === "oc-studio-models");
    expect(afterItem?.status).toBe("ok");
    expect(afterItem?.fixable).toBe(false);
    expect(afterItem?.summary).toBe("All agency roles have explicit model assignments.");

    const contentBefore = readFileSync(projectPath, "utf8");
    const again = await applyDoctor(fx.deps, {
      confirm: true,
      targets: ["oc-studio-models"],
      scope: "project",
    });
    expect(again.actions[0]?.status).toBe("already_ok");
    expect(readFileSync(projectPath, "utf8")).toBe(contentBefore);
  });

  it("writes to global oc-studio.json when scope is global", async () => {
    const { fx, projectPath, globalPath } = makeModelsFixture();
    const result = await applyDoctor(fx.deps, {
      confirm: true,
      targets: ["oc-studio-models"],
      scope: "global",
    });
    expect(result.actions[0]).toMatchObject({ target: "oc-studio-models", status: "fixed" });
    expect(result.actions[0]?.message).toContain(globalPath);
    expect(existsSync(globalPath)).toBe(true);
    expect(existsSync(projectPath)).toBe(false);
    const written = JSON.parse(readFileSync(globalPath, "utf8")) as WrittenDoc;
    expect(written.global).toEqual({
      defaultEffort: "auto",
      directorId: "creative-director",
      creativeLab: expectedLab(ADVERTISED_VARIANTS),
    });
    for (const roleId of Object.keys(preset.roles)) {
      expect(written.roles[roleId]).toEqual(expectedRole(roleId, ADVERTISED_VARIANTS));
    }
    const again = await applyDoctor(fx.deps, {
      confirm: true,
      targets: ["oc-studio-models"],
      scope: "global",
    });
    expect(again.actions[0]?.status).toBe("already_ok");
  });

  it("never recommends or applies unavailable preset models without a matching catalog", async () => {
    const catalog = [
      { providerID: "example-provider", id: "unrelated-model", modelID: "unrelated-model", variants: [{ id: "high" }] },
    ];
    const { fx, projectPath } = makeModelsFixture({ listModels: async () => catalog });
    const report = await runDoctor(fx.deps, { scope: "project" });
    const item = report.items.find((entry) => entry.target === "oc-studio-models");
    expect(item?.status).toBe("ok");
    expect(item?.fixable).toBe(false);
    expect(item?.summary).toBe(NO_OVERRIDES_SUMMARY);
    expect(item?.hint).toContain("examples/oc-studio.example.json");
    expect(item?.hint).toContain("examples/oc-studio.opencode-go.json");
    const serialized = JSON.stringify(item);
    for (const role of Object.values(preset.roles)) {
      expect(serialized).not.toContain(role.model);
    }

    const result = await applyDoctor(fx.deps, {
      confirm: true,
      targets: ["oc-studio-models"],
      scope: "project",
    });
    expect(result.actions[0]).toMatchObject({
      target: "oc-studio-models",
      status: "failed",
      errorCode: "not-found",
    });
    expect(result.actions[0]?.message).toContain("active OpenCode catalog");
    expect(result.actions[0]?.message).toContain("examples/oc-studio.example.json");
    expect(existsSync(projectPath)).toBe(false);
    expect(result.ok).toBe(false);

    const noListFixture = makeModelsFixture({ listModels: null });
    const noListItem = await probeOcStudioModels(noListFixture.fx.deps, "project");
    expect(noListItem.status).toBe("ok");
    expect(noListItem.fixable).toBe(false);
    expect(noListItem.summary).toBe(NO_OVERRIDES_SUMMARY);
    expect(noListItem.hint).toContain("examples/oc-studio.opencode-go.json");
  });

  it("never includes or modifies oc-studio-models when targets is all", async () => {
    const { fx, projectPath } = makeModelsFixture();
    const result = await applyDoctor(fx.deps, { confirm: true, targets: ["all"], scope: "project" });
    expect(result.requested).not.toContain("oc-studio-models");
    expect(result.actions.some((action) => action.target === "oc-studio-models")).toBe(false);
    expect(existsSync(projectPath)).toBe(false);
  });

  it("preserves existing user defaultEffort and variantsByEffort when filling missing models", async () => {
    const { fx, projectPath } = makeModelsFixture({
      existingProject: {
        roles: {
          copywriter: {
            defaultEffort: "low",
            variantsByEffort: { deep: "custom-high" },
            instructions: "keep",
          },
          "art-director": { defaultEffort: "deep" },
        },
      },
    });
    const result = await applyDoctor(fx.deps, {
      confirm: true,
      targets: ["oc-studio-models"],
      scope: "project",
    });
    expect(result.actions[0]).toMatchObject({ target: "oc-studio-models", status: "fixed" });
    const written = JSON.parse(readFileSync(projectPath, "utf8")) as WrittenDoc;
    expect(written.roles.copywriter).toEqual({
      model: preset.roles.copywriter!.model,
      defaultEffort: "low",
      variantsByEffort: { deep: "custom-high" },
      instructions: "keep",
      fallback: expectedRole("copywriter", ADVERTISED_VARIANTS).fallback,
    });
    expect(written.roles["art-director"]?.model).toBe(preset.roles["art-director"]!.model);
    expect(written.roles["art-director"]?.defaultEffort).toBe("deep");
    expect(written.roles["art-director"]?.variantsByEffort).toEqual(
      expectedRole("art-director", ADVERTISED_VARIANTS).variantsByEffort,
    );
  });

  it("fails closed without overwriting invalid JSON or non-object target config", async () => {
    const invalid = '{"global": {"defaultEffort": "auto"}, "roles": {';
    const first = makeModelsFixture({ existingRawProject: invalid });
    const invalidResult = await applyDoctor(first.fx.deps, {
      confirm: true,
      targets: ["oc-studio-models"],
      scope: "project",
    });
    expect(invalidResult.actions[0]).toMatchObject({
      target: "oc-studio-models",
      status: "failed",
      errorCode: "config-invalid",
    });
    expect(invalidResult.actions[0]?.message).toContain(first.projectPath);
    expect(readFileSync(first.projectPath, "utf8")).toBe(invalid);

    const nonObject = "[]\n";
    const second = makeModelsFixture({ existingRawProject: nonObject });
    const nonObjectResult = await applyDoctor(second.fx.deps, {
      confirm: true,
      targets: ["oc-studio-models"],
      scope: "project",
    });
    expect(nonObjectResult.actions[0]).toMatchObject({
      target: "oc-studio-models",
      status: "failed",
      errorCode: "config-invalid",
    });
    expect(readFileSync(second.projectPath, "utf8")).toBe(nonObject);
  });
});

describe("oc-studio-models fallback and Creative Lab", () => {
  it("writes the exact preset for the live OpenCode Go variant lists and stays idempotent", async () => {
    const env = await applyTo();
    const tiers = { low: "low", balanced: "high", deep: "max" };
    const written = env.read();
    expect(written.roles["brand-strategist"]).toEqual({
      model: DEEPSEEK,
      defaultEffort: "balanced",
      variantsByEffort: tiers,
      fallback: { model: MUSE, variantsByEffort: { low: "low", balanced: "high", deep: "xhigh" } },
    });
    expect(written.roles.copywriter?.variantsByEffort).toEqual({ low: "low", balanced: "medium", deep: "high" });
    expect(written.roles["motion-designer"]?.fallback)
      .toEqual({ model: MUSE, variantsByEffort: { low: "low", balanced: "high", deep: "xhigh" } });
    expect(written.global?.creativeLab).toEqual(preset.global.creativeLab);
    const loaded = loadConfig({
      workspaceDir: env.fx.workspaceDir,
      packageRoot: env.fx.packageRoot,
      userConfigDir: dirname(env.globalPath),
    });
    expect(loaded.warnings).toEqual([]);

    const before = readFileSync(env.projectPath, "utf8");
    expect((await env.apply()).actions[0]?.status).toBe("already_ok");
    expect(readFileSync(env.projectPath, "utf8")).toBe(before);
  });

  it("omits a missing fallback and never promotes a fallback to primary", async () => {
    const env = await applyTo({ catalog: liveCatalog([MUSE, HY4]) });
    const written = env.read();
    expect(written.roles["creative-director"]?.model).toBe(MUSE);
    expect(written.roles["creative-director"]).not.toHaveProperty("fallback");
    expect(written.roles["motion-designer"]).toBeUndefined();
    expect(written.global?.creativeLab).toEqual({
      models: [MUSE, HY4],
      variantsByModel: {
        [MUSE]: preset.global.creativeLab.variantsByModel[MUSE],
        [HY4]: preset.global.creativeLab.variantsByModel[HY4],
      },
    });
  });

  it("does not take a fallback from another provider", async () => {
    const catalog = [...liveCatalog([MUSE]), catalogEntry("elsewhere/deepseek-v4.1-flash", ["low", "high", "max"])];
    const env = await applyTo({ catalog });
    expect(env.read().roles["creative-director"]).not.toHaveProperty("fallback");
  });

  it("filters fallback variants to the advertised ones", async () => {
    const env = await applyTo({ catalog: [...liveCatalog([DEEPSEEK]), catalogEntry(MUSE, ["high"])] });
    expect(env.read().roles["brand-strategist"]?.fallback).toEqual({
      model: MUSE,
      variantsByEffort: { balanced: "high" },
    });
  });

  it("preserves a user fallback, including null, from the target and the global layer", async () => {
    const custom = { model: "example-vendor/backup" };
    const env = await applyTo({
      existingProject: { roles: { copywriter: { fallback: null }, "art-director": { fallback: custom } } },
      existingGlobal: { roles: { "brand-guardian": { fallback: null } } },
    });
    const written = env.read();
    expect(written.roles.copywriter?.fallback).toBeNull();
    expect(written.roles["art-director"]?.fallback).toEqual(custom);
    expect(written.roles["brand-guardian"]?.model).toBe(MUSE);
    expect(written.roles["brand-guardian"]).not.toHaveProperty("fallback");
  });

  it("respects roles, fallback and Creative Lab set only in plugin options", async () => {
    const { fx, projectPath } = makeModelsFixture({ listModels: async () => liveCatalog() });
    const deps = {
      ...fx.deps,
      pluginOptions: {
        global: { creativeLab: { models: [] } },
        roles: {
          copywriter: { model: "example-vendor/custom" },
          "art-director": { fallback: { model: "example-vendor/backup" } },
          "brand-guardian": { fallback: null },
        },
      },
    };
    const item = await probeOcStudioModels(deps, "project");
    expect(item.detail).not.toContain("copywriter ->");
    expect(item.detail).not.toContain("creativeLab ->");
    expect(item.detail).toContain(`brand-guardian -> ${MUSE}`);
    expect(item.detail?.split("\n").find((line) => line.startsWith("art-director"))).not.toContain("fallback");
    expect(item.detail?.split("\n").find((line) => line.startsWith("brand-guardian"))).not.toContain("fallback");

    const result = await applyDoctor(deps, { confirm: true, targets: ["oc-studio-models"], scope: "project" });
    expect(result.actions[0]?.status).toBe("fixed");
    const written = JSON.parse(readFileSync(projectPath, "utf8")) as WrittenDoc;
    expect(written.roles.copywriter).toBeUndefined();
    expect(written.roles["art-director"]).not.toHaveProperty("fallback");
    expect(written.roles["brand-guardian"]).not.toHaveProperty("fallback");
    expect(written.global).not.toHaveProperty("creativeLab");
  });

  it("never overwrites a malformed fallback in the target file", async () => {
    const existingProject = { roles: { copywriter: { fallback: "example-vendor/backup" } } };
    const { fx } = makeModelsFixture({ listModels: async () => liveCatalog(), existingProject });
    const item = await probeOcStudioModels(fx.deps, "project");
    const line = item.detail?.split("\n").find((entry) => entry.startsWith("copywriter"));
    expect(line).toBeDefined();
    expect(line).not.toContain("fallback");
    const env = await applyTo({ existingProject });
    expect(env.read().roles.copywriter).toMatchObject({ model: MUSE, fallback: "example-vendor/backup" });
  });

  it.each([
    ["the target", { existingProject: { global: { creativeLab: { models: [] } } } }, { models: [] }],
    ["the global layer", { existingGlobal: { global: { creativeLab: { models: [] } } } }, undefined],
  ])("keeps a Creative Lab already defined by %s", async (_name, options, expected) => {
    const env = await applyTo(options);
    expect(env.result.actions[0]?.status).toBe("fixed");
    expect(env.read().global?.creativeLab).toEqual(expected);
  });

  it("skips the Creative Lab when fewer than two models are in the catalog", async () => {
    const env = await applyTo({ catalog: liveCatalog([MUSE]) });
    expect(env.read().global).toEqual({ defaultEffort: "auto", directorId: "creative-director" });
  });

  it("keeps a flat config flat and writes only the filtered Creative Lab", async () => {
    const env = await applyTo({
      catalog: [...liveCatalog([MUSE]), catalogEntry(DEEPSEEK, [])],
      existingProject: { defaultEffort: "deep" },
    });
    const written = env.read();
    expect(written.global).toBeUndefined();
    expect(written.defaultEffort).toBe("deep");
    expect(written.directorId).toBe("creative-director");
    expect(written.creativeLab).toEqual({
      models: [MUSE, DEEPSEEK],
      variantsByModel: { [MUSE]: preset.global.creativeLab.variantsByModel[MUSE] },
    });
  });

  it("preserves a flat Creative Lab and writes none when too few models match", async () => {
    const kept = await applyTo({ existingProject: { creativeLab: { models: [] } } });
    expect(kept.read().creativeLab).toEqual({ models: [] });
    const skipped = await applyTo({ catalog: liveCatalog([MUSE]), existingProject: { defaultEffort: "deep" } });
    expect(skipped.read()).not.toHaveProperty("creativeLab");
  });
});

const profilesPath = join(packageRoot, "examples", "role-model-profiles.md");
const profilesText = readFileSync(profilesPath, "utf8");
const AGENCY_ROLES = [
  "creative-director", "brand-strategist", "copywriter", "art-director", "motion-designer", "brand-guardian",
];
const SONNET = "claude-agent/sonnet";
const OPUS = "claude-agent/opus";
const HAIKU = "claude-agent/haiku";
const GO_CLAUDE = [MUSE, DEEPSEEK, HY4, SONNET, OPUS, HAIKU];
const PROFILE_VARIANTS = ["none", "minimal", "low", "medium", "high", "xhigh", "max"];

const profileDeps = () => createDoctorDeps({ packageRoot });
const profileCatalog = (refs: readonly string[]) => refs.map((ref) => catalogEntry(ref, PROFILE_VARIANTS));
const providerOf = (ref: string) => ref.split("/")[0];

function parseText(text: string, id: ModelProfileId = "go") {
  return loadOcStudioModelProfile({ ...profileDeps(), readText: () => text }, id);
}

function profileFixture(
  refs: readonly string[],
  existingProject?: unknown,
  overrides: Partial<DoctorDeps> = {},
) {
  const catalog = profileCatalog(refs);
  const fixture = makeModelsFixture({ listModels: async () => catalog, existingProject });
  writeFileSync(join(fixture.fx.packageRoot, "examples", "role-model-profiles.md"), profilesText, "utf8");
  const deps: DoctorDeps = { ...fixture.fx.deps, ...overrides };
  const apply = async (modelProfile: ModelProfileId, overwriteModels = true) =>
    (await applyDoctor(deps, {
      confirm: true, targets: ["oc-studio-models"], scope: "project", modelProfile, overwriteModels,
    })).actions[0]!;
  const read = () => JSON.parse(readFileSync(fixture.projectPath, "utf8")) as WrittenDoc;
  const tools: DoctorToolDefinitionLike[] = [];
  registerDoctorTools({ add: (entry) => { tools.push(entry); } }, {
    workspaceDir: fixture.fx.workspaceDir, packageRoot: fixture.fx.packageRoot, deps,
    syncDirectorSession: async () => SONNET,
  });
  const run = (input: unknown) =>
    tools.find((entry) => entry.name === "oc_doctor_apply")!.execute(input, { sessionID: "ses_1" });
  return { ...fixture, deps, apply, read, run };
}

describe("model profiles parsed from role-model-profiles.md", () => {
  it("parses all 15 profiles", () => {
    expect(MODEL_PROFILE_IDS).toHaveLength(15);
    for (const id of MODEL_PROFILE_IDS) {
      const profile = loadOcStudioModelProfile(profileDeps(), id);
      expect(profile, id).toBeDefined();
      expect(profile!.global).toEqual({ defaultEffort: "auto", directorId: "creative-director" });
      expect(Object.keys(profile!.roles)).toEqual(AGENCY_ROLES);
      expect(JSON.stringify(profile).toLowerCase()).not.toContain("mimo");
      const hybrid = id !== "go" && id.includes("-");
      for (const [roleId, role] of Object.entries(profile!.roles)) {
        expect(role.fallback, `${id} ${roleId}`).toBeDefined();
        expect(role.fallback!.model).not.toBe(role.model);
        if (hybrid) expect(providerOf(role.fallback!.model)).not.toBe(providerOf(role.model));
        expect(role.defaultEffort).toBe("balanced");
        for (const variants of [role.variantsByEffort, role.fallback!.variantsByEffort]) {
          expect(Object.keys(variants ?? {})).toEqual(["low", "balanced", "deep"]);
        }
      }
      const lab = profile!.creativeLab!;
      expect(lab.models!.length).toBeGreaterThanOrEqual(2);
      expect(Object.keys(lab.variantsByModel!)).toEqual(lab.models);
    }
  });

  it("applies the documented effort exceptions", () => {
    const go = loadOcStudioModelProfile(profileDeps(), "go")!;
    const ember = { low: "low", balanced: "medium", deep: "high" };
    expect(go.roles.copywriter!.variantsByEffort).toEqual(ember);
    expect(go.roles["creative-director"]!.variantsByEffort).toEqual({ low: "low", balanced: "high", deep: "xhigh" });
    expect(loadOcStudioModelProfile(profileDeps(), "go-claude")!.roles.copywriter!.fallback!.variantsByEffort)
      .toEqual(ember);
    expect(loadOcStudioModelProfile(profileDeps(), "claude")!.roles["brand-guardian"]!.variantsByEffort)
      .toEqual({ low: "low", balanced: "low", deep: "high" });
  });

  it("keeps the go profile identical to the Go preset file", () => {
    const go = loadOcStudioModelProfile(profileDeps(), "go");
    expect(go).toEqual(loadOcStudioModelsPreset(profileDeps()));
    expect(go!.roles).toEqual(preset.roles);
    expect(go!.creativeLab).toEqual(preset.global.creativeLab);
  });

  it("rejects unknown ids and tampered documents", () => {
    for (const id of ["__proto__", "constructor", "mimo"]) {
      expect(parseText(profilesText, id as ModelProfileId), id).toBeUndefined();
    }
    const directorRow = "| `creative-director` | `opencode-go/muse-ember-1.1` |";
    for (const bad of [
      "| `__proto__` | `opencode-go/muse-ember-1.1` |",
      "| `intruder` | `opencode-go/muse-ember-1.1` |",
      "| `creative-director` | `not-a-ref` |",
      "| `creative-director` | `__proto__/x` |",
    ]) {
      expect(parseText(profilesText.replace(directorRow, bad)), bad).toBeUndefined();
    }
    expect(parseText(profilesText.replace("| Route | Catalog efforts |", "| Route | Efforts |"))).toBeUndefined();
    expect(parseText(profilesText.replace("## 3. All 15 Profiles", "## 9. Moved"))).toBeUndefined();
    expect(parseText(profilesText.replace(/\n/g, "\r\n"))).toBeDefined();
  });
});

describe("oc_doctor_apply modelProfile", () => {
  const stale = {
    global: {
      defaultEffort: "deep",
      creativeLab: { models: ["old/a", "old/b"], variantsByModel: { "old/a": { low: "x" } } },
    },
    roles: {
      copywriter: {
        model: "old/copy", defaultEffort: "low", instructions: "keep",
        variantsByEffort: { low: "stale" }, fallback: { model: "old/back" },
      },
      "art-director": { model: "old/art", fallback: null },
      helper: { model: "old/helper" },
    },
  };

  it("applies a profile, replaces the Lab pool and syncs the director", async () => {
    const fx = profileFixture(GO_CLAUDE, stale, { reloadAgent: async () => {} });
    const input = {
      confirm: true, targets: ["oc-studio-models"], scope: "project",
      modelProfile: "go-claude", overwriteModels: true,
    };
    const result = await fx.run(input);
    const action = (result.output as DoctorApplyResult).actions[0]!;
    expect(action.status).toBe("fixed");
    expect(action.message).toContain('model profile "go-claude"');
    expect(action.message).toContain("Switched the active Creative Director session");
    expect(action.message).not.toContain("2027-01-09");
    const expected = loadOcStudioModelProfile(profileDeps(), "go-claude")!;
    const written = fx.read();
    expect(written.global).toEqual({ defaultEffort: "deep", creativeLab: expected.creativeLab });
    expect(written.roles.copywriter).toEqual({
      model: SONNET,
      defaultEffort: "low",
      instructions: "keep",
      variantsByEffort: expected.roles.copywriter!.variantsByEffort,
      fallback: expected.roles.copywriter!.fallback,
    });
    expect(written.roles["art-director"]?.fallback).toBeNull();
    expect(written.roles.helper).toEqual({ model: "old/helper" });
    const before = readFileSync(fx.projectPath, "utf8");
    expect((await fx.apply("go-claude")).status).toBe("already_ok");
    expect(readFileSync(fx.projectPath, "utf8")).toBe(before);
  });

  it("replaces a stale Lab even when the roles already match", async () => {
    const fx = profileFixture(GO_CLAUDE);
    await fx.apply("go-claude");
    const doc = fx.read();
    doc.global = { creativeLab: { models: ["old/a", "old/b"] } };
    writeFileSync(fx.projectPath, JSON.stringify(doc));
    expect((await fx.apply("go-claude")).status).toBe("fixed");
    expect(fx.read().global?.creativeLab)
      .toEqual(loadOcStudioModelProfile(profileDeps(), "go-claude")!.creativeLab);
  });

  it("leaves a user Lab alone without overwriteModels", async () => {
    const fx = profileFixture(GO_CLAUDE, { global: { creativeLab: { models: [] } } });
    expect((await fx.apply("go-claude", false)).status).toBe("fixed");
    expect(fx.read().global?.creativeLab).toEqual({ models: [] });
    expect(fx.read().roles.copywriter?.model).toBe(SONNET);
  });

  it("keeps modelProfile in the rerun hint when configured roles differ", async () => {
    const fx = profileFixture(GO_CLAUDE);
    await fx.apply("go");
    const action = await fx.apply("go-claude", false);
    expect(action.status).toBe("already_ok");
    expect(action.message).toContain('rerun with modelProfile: "go-claude", overwriteModels: true');
  });

  it("rejects a profile without the models target or with an unknown id", async () => {
    const fx = profileFixture(GO_CLAUDE);
    const base = { confirm: true, scope: "project" };
    for (const input of [
      { ...base, targets: ["all"], modelProfile: "go" },
      { ...base, targets: ["gimp"], modelProfile: "go" },
      { ...base, targets: ["oc-studio-models"], modelProfile: "go-mimo" },
      { ...base, targets: ["oc-studio-models"], modelProfile: 7 },
    ]) {
      await expect(fx.run(input)).rejects.toThrow(/invalid-targets.*modelProfile/);
    }
    expect(existsSync(fx.projectPath)).toBe(false);
    expect(OC_DOCTOR_APPLY_INPUT_SCHEMA.properties.modelProfile.enum).toEqual([...MODEL_PROFILE_IDS]);
  });

  it("uses the single fallback temporarily and keeps roles with neither model", async () => {
    const fx = profileFixture([MUSE, DEEPSEEK], {
      roles: {
        "brand-guardian": { model: "old/guard", fallback: { model: "old/back" } },
        copywriter: { model: MUSE, fallback: { model: "old/back" } },
      },
    });
    const action = await fx.apply("go-claude");
    expect(action.status).toBe("fixed");
    expect(action.message).toMatch(new RegExp(`Temporary fallback.*brand-guardian \\(${OPUS} unavailable`));
    expect(action.message).toContain(`copywriter (${SONNET} unavailable, using ${MUSE})`);
    const written = fx.read();
    expect(written.roles["brand-guardian"]?.model).toBe(DEEPSEEK);
    expect(written.roles["brand-guardian"]).not.toHaveProperty("fallback");
    expect(written.roles.copywriter).not.toHaveProperty("fallback");

    const gap = profileFixture([SONNET, OPUS], { roles: { "motion-designer": { model: "old/motion" } } });
    const partial = await gap.apply("go");
    expect(partial.status).toBe("failed");
    expect(partial.errorCode).toBe("not-found");

    const some = profileFixture([MUSE], { roles: { "art-director": { model: "old/art" } } });
    const result = await some.apply("go");
    expect(result.status).toBe("fixed");
    expect(result.message).toContain(`art-director (${DEEPSEEK}, ${HY4})`);
    expect(some.read().roles["art-director"]).toEqual({ model: "old/art" });
  });

  it("writes nothing when the profile's subscription is not connected", async () => {
    const fx = profileFixture(["openai-paid/gpt-6.2-sol", "openrouter/sonnet"]);
    const action = await fx.apply("claude");
    expect(action).toMatchObject({ status: "failed", errorCode: "not-found" });
    expect(existsSync(fx.projectPath)).toBe(false);
  });

  it("preserves the Lab when fewer than two Lab models are available", async () => {
    const fx = profileFixture([SONNET], { global: { creativeLab: { models: ["old/a", "old/b"] } } });
    const action = await fx.apply("claude");
    expect(action.message).toContain("Creative Lab was left unchanged");
    expect(fx.read().global?.creativeLab).toEqual({ models: ["old/a", "old/b"] });
  });

  it("notes the Google pilot limits for gemini profiles", async () => {
    const fx = profileFixture(["google-ai-plan/gemini-helium", "google-ai-plan/gemini-4-neon"]);
    for (const status of ["fixed", "already_ok"]) {
      const action = await fx.apply("gemini");
      expect(action.status).toBe(status);
      expect(action.message).toContain("2027-01-09");
      expect(action.message).toContain("personal use");
    }
  });

  it("fails cleanly when the profile reference is missing", async () => {
    const { fx } = makeModelsFixture();
    const result = await applyDoctor(fx.deps, {
      confirm: true, targets: ["oc-studio-models"], scope: "project", modelProfile: "go",
    });
    expect(result.actions[0]).toMatchObject({ status: "failed", errorCode: "not-found" });
  });
});

describe("applied profiles and cross-layer containment", () => {
  const METERED = "metered/big";
  const CLAUDE_ONLY = [SONNET, OPUS, HAIKU];
  const OPENAI = ["openai/gpt-6.2-sol", "openai/gpt-6.3-astra"];

  function writeGlobal(fx: ReturnType<typeof profileFixture>, doc: unknown): void {
    mkdirSync(dirname(fx.globalPath), { recursive: true });
    writeFileSync(fx.globalPath, JSON.stringify(doc), "utf8");
  }

  function effective(fx: ReturnType<typeof profileFixture>) {
    return loadConfig({
      workspaceDir: fx.deps.workspaceDir,
      packageRoot: fx.deps.packageRoot,
      userConfigDir: dirname(fx.globalPath),
      pluginOptions: fx.deps.pluginOptions,
    }).config;
  }

  it("does not treat an applied profile as drift from the Go preset", async () => {
    const fx = profileFixture(GO_CLAUDE);
    expect((await fx.apply("go-claude")).status).toBe("fixed");
    const item = await probeOcStudioModels(fx.deps, "project");
    expect(item.status).toBe("ok");
    expect(item.replaceable).toBeFalsy();
    expect(item.hint).toContain('model profile "go-claude"');
    expect(buildDoctorChoices({
      ok: true, platform: "linux", scope: "project", workspaceDir: fx.deps.workspaceDir,
      items: [item], missing: [], outdated: [], warnings: [],
    })).toEqual([]);
  });

  it("still offers the preset when roles match no profile", async () => {
    const fx = profileFixture(GO_CLAUDE);
    await fx.apply("go-claude");
    const doc = fx.read();
    doc.roles.copywriter!.model = HY4;
    writeFileSync(fx.projectPath, JSON.stringify(doc));
    expect((await probeOcStudioModels(fx.deps, "project")).replaceable).toBe(true);
  });

  it("never seeds global settings that would outrank the user's", async () => {
    const fx = profileFixture(GO_CLAUDE);
    writeGlobal(fx, { global: { defaultEffort: "deep", directorId: "my-director" } });
    expect((await fx.apply("go-claude")).status).toBe("fixed");
    expect(effective(fx).global.defaultEffort).toBe("deep");
    expect(effective(fx).global.directorId).toBe("my-director");
    expect(Object.keys(fx.read().global!)).toEqual(["creativeLab"]);
  });

  it("does not outrank a role effort set in another layer", async () => {
    const fx = profileFixture(GO_CLAUDE);
    writeGlobal(fx, { roles: { copywriter: { defaultEffort: "deep" } } });
    expect((await fx.apply("go-claude")).status).toBe("fixed");
    expect(effective(fx).roles.copywriter?.defaultEffort).toBe("deep");
    expect(fx.read().roles.copywriter).not.toHaveProperty("defaultEffort");
    expect(fx.read().roles["art-director"]?.defaultEffort).toBe("balanced");
  });

  it("blocks an inherited out-of-profile fallback when the profile has no usable one", async () => {
    const fx = profileFixture(CLAUDE_ONLY);
    writeGlobal(fx, { roles: { "creative-director": { fallback: { model: METERED } } } });
    const action = await fx.apply("go-claude");
    expect(action.status).toBe("fixed");
    expect(action.message).toMatch(/fallback: null.*creative-director \(metered\/big\)/);
    expect(fx.read().roles["creative-director"]?.fallback).toBeNull();
    expect(fx.read().roles.copywriter).not.toHaveProperty("fallback");
    expect(effective(fx).roles["creative-director"]?.fallback).toBeNull();
    expect((await fx.apply("go-claude")).status).toBe("already_ok");
  });

  it("blocks a fallback that appears after the profile values are already written", async () => {
    const fx = profileFixture(CLAUDE_ONLY);
    await fx.apply("go-claude");
    writeGlobal(fx, { roles: { copywriter: { fallback: { model: METERED } } } });
    const action = await fx.apply("go-claude");
    expect(action.status).toBe("fixed");
    expect(effective(fx).roles.copywriter?.fallback).toBeNull();
  });

  it("names the role and layer that still supply an outside model", async () => {
    const fx = profileFixture(GO_CLAUDE, {
      roles: { copywriter: { model: "old/copy" }, "art-director": { fallback: { model: METERED } } },
    });
    const run = async () => (await applyDoctor(fx.deps, {
      confirm: true, targets: ["oc-studio-models"], scope: "global", modelProfile: "go-claude", overwriteModels: true,
    })).actions[0]!;
    for (const status of ["fixed", "already_ok"]) {
      const action = await run();
      expect(action.status).toBe(status);
      expect(action.message).toContain("copywriter model old/copy (project config)");
      expect(action.message).toContain(`art-director fallback ${METERED} (project config)`);
    }
  });

  it("reports a Lab override on the already_ok path", async () => {
    const options: Record<string, unknown> = {};
    const fx = profileFixture(GO_CLAUDE, undefined, { pluginOptions: options });
    await fx.apply("go-claude");
    options.global = { creativeLab: { models: ["old/a", "old/b"] } };
    const action = await fx.apply("go-claude");
    expect(action.status).toBe("already_ok");
    expect(action.message).toContain("creativeLab old/a, old/b (plugin options)");
  });

  it("notes that the catalog cannot tell ChatGPT sign-in from a billed OpenAI key", async () => {
    const fx = profileFixture(OPENAI);
    for (const [status, overwrite] of [["fixed", true], ["already_ok", true], ["already_ok", false]] as const) {
      const action = await fx.apply("openai", overwrite);
      expect(action.status).toBe(status);
      expect(action.message).toContain("Sign in with ChatGPT");
      expect(action.message).toContain("metered");
      expect(action.message).not.toContain("2027-01-09");
    }
  });

  it("lists temporary-fallback roles in the hint without overwriteModels", async () => {
    const roles = Object.fromEntries(AGENCY_ROLES.map((roleId) => [roleId, { model: HY4 }]));
    const fx = profileFixture([MUSE, DEEPSEEK, HY4], { roles });
    const action = await fx.apply("go-claude", false);
    expect(action.status).toBe("already_ok");
    expect(action.message).toContain(`copywriter model ${HY4} -> ${MUSE}`);
  });

  it("keeps the documented role effort exceptions in step with the parser", () => {
    const prose = [...profilesText.matchAll(/`(\w+)` \/ `(\w+)` \/ `(\w+)` for (\w+) as `([\w-]+)`/g)];
    const profiles = MODEL_PROFILE_IDS.map((id) => loadOcStudioModelProfile(profileDeps(), id)!);
    const modelNames: Record<string, string> = { Ember: MUSE, Astra: "openai/gpt-6.3-astra" };
    expect(prose.map((match) => match[4])).toEqual(["Ember", "Astra"]);
    for (const [, low, balanced, deep, name, roleId] of prose) {
      const tiers = profiles.flatMap((entry) => {
        const role = entry.roles[roleId!]!;
        return [role, role.fallback!].filter((ref) => ref.model === modelNames[name!]);
      });
      expect(tiers.length).toBeGreaterThan(0);
      for (const ref of tiers) expect(ref.variantsByEffort).toEqual({ low, balanced, deep });
    }
    for (const [key, variants] of ROLE_EFFORT_EXCEPTIONS) {
      const [roleId, model] = key.split(" ");
      expect(prose.some(([, low, balanced, deep, name, role]) => role === roleId && modelNames[name!] === model
        && isDeepStrictEqual(variants, { low, balanced, deep })), key).toBe(true);
    }
  });

  it("never calls a doctor target optional in sources, skills or prompts", () => {
    for (const root of ["src", "skills", "prompts"]) {
      for (const entry of listTree(join(packageRoot, root)).filter((path) => /\.(ts|md)$/.test(path))) {
        const path = isAbsolute(entry) ? entry : join(packageRoot, root, entry);
        const text = readFileSync(path, "utf8");
        expect(text, entry).not.toContain("optional Tesseract");
        expect(text, entry).not.toContain("optional doctor target");
        expect(text, entry).not.toContain("(optional, doctor target");
      }
    }
  });
});

describe("doctor full-setup wording", () => {
  const report: DoctorReport = {
    ok: false, platform: "linux", scope: "all", workspaceDir: "/ws", missing: ["gimp"], outdated: [], warnings: [],
    items: [{ id: "gimp", target: "gimp", title: "GIMP 3", status: "missing", summary: "missing", fixable: true }],
  };
  const directive =
    "All 36 environment tools are standard full-setup components — never describe or skip any missing tool as optional or 'installed on demand'.";

  it("exposes the profile reference path and never calls tools add-ons", () => {
    const withPaths = withCapabilityInventory(report);
    expect(withPaths.modelProfilesPath).toBe(profilesPath);
    expect(formatDoctorReport(withPaths)).toContain(`modelProfilesPath: ${profilesPath}`);
    const tools: DoctorToolDefinitionLike[] = [];
    registerDoctorTools({ add: (entry) => { tools.push(entry); } }, { workspaceDir: "/ws", packageRoot });
    const description = tools.find((entry) => entry.name === "oc_doctor")!.description;
    expect(description).not.toContain("add-on");
    expect(description).toContain("all 36 managed environment apps, CLIs, libraries, skills, and local models");
  });

  it("forbids calling missing tools optional", () => {
    expect(buildDoctorCommandText(report)).toContain(directive);
    expect(buildDoctorCommandText({ ...report, items: [] })).toContain(directive);
    expect(formatDoctorReport(report)).toContain(directive);
  });
});
