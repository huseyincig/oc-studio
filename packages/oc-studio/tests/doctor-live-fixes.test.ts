import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { createDefaultConfig } from "../src/config.js";
import { createContextHook } from "../src/delegation.js";
import { buildDoctorCommandText } from "../src/doctor/doctor-command.js";
import { applyDoctor } from "../src/doctor/doctor-installers.js";
import { applyOcStudioModels, probeOcStudioModels } from "../src/doctor/doctor-models.js";
import { runDoctor } from "../src/doctor/doctor-probes-env.js";
import { probeRepoUpdate } from "../src/doctor/doctor-repo-probe.js";
import {
  OC_DOCTOR_APPLY_INPUT_SCHEMA, OC_DOCTOR_APPLY_TOOL_NAME, formatDoctorReport, registerDoctorTools,
} from "../src/doctor/doctor-tools.js";
import type { DoctorToolDefinitionLike } from "../src/doctor/doctor-tools.js";
import type { DoctorApplyResult, DoctorItem, DoctorTargetId } from "../src/doctor/doctor-types.js";
import { buildLanguageInstallPlan } from "../src/doctor/language-plan.js";
import { cleanupTempDirs, execResult, makeRepoFixture, makeTempDir } from "./doctor-fixtures.js";

afterEach(cleanupTempDirs);

describe("Fix A: oc_doctor_apply visibility", () => {
  const visible = (agent: string): string[] => {
    const tools = { oc_doctor_apply: {}, oc_delegate: {} };
    createContextHook(createDefaultConfig())({ agent, tools });
    return Object.keys(tools);
  };

  it("is hidden only from studio subagents", () => {
    for (const agent of ["", "copywriter", "art-director", "brand-guardian"]) expect(visible(agent)).toEqual([]);
    for (const agent of ["build", "plan", "my-agent"]) expect(visible(agent)).toEqual(["oc_doctor_apply"]);
    expect(visible("creative-director")).toEqual(["oc_doctor_apply", "oc_delegate"]);
  });
});

describe("Fix B: unset production languages are prompted", () => {
  it("adds the choice line to the report itself and keeps /oc-doctor explicit outside the markers", async () => {
    const report = await runDoctor(makeRepoFixture().deps);
    expect(formatDoctorReport(report)).toMatch(/Turkish.*English.*German.*productionLanguages/);
    const configured = { ...report, languagePlan: { ...report.languagePlan!, configured: true } };
    expect(formatDoctorReport(configured)).not.toContain("productionLanguages");
    const outside = buildDoctorCommandText(report).split("<<<OC_DOCTOR_REPORT_BEGIN>>>")[0];
    expect(outside).toContain("- Production languages (multi-select");
  });
});

describe("Fix C: recommended targets", () => {
  const item = (extra: Partial<DoctorItem>): DoctorItem => ({
    id: "tesseract", target: "tesseract", title: "t", status: "ok", summary: "", fixable: true, ...extra,
  });

  it("recommends tesseract only when installed but lacking language packs", () => {
    const plan = buildLanguageInstallPlan(["tr"], undefined, [item({ path: "/usr/bin/tesseract" })]);
    expect(plan.recommendedTargets).toContain("tesseract");
    expect(plan.upfrontDownloads.find((entry) => entry.target === "tesseract")?.label).toMatch(/Tesseract.*tur/);
    for (const items of [[item({})], [item({ path: "/usr/bin/tesseract", fixable: false })], []]) {
      expect(buildLanguageInstallPlan(["tr"], undefined, items).recommendedTargets).not.toContain("tesseract");
    }
  });

  function toolFixture() {
    const fx = makeRepoFixture();
    const tools: DoctorToolDefinitionLike[] = [];
    registerDoctorTools({ add: (tool) => { tools.push(tool); } }, {
      workspaceDir: fx.workspaceDir, packageRoot: fx.packageRoot, deps: fx.deps,
    });
    const apply = async (input: unknown): Promise<DoctorApplyResult> =>
      (await tools.find((tool) => tool.name === OC_DOCTOR_APPLY_TOOL_NAME)!.execute(input)).output as DoctorApplyResult;
    return { ...fx, apply };
  }
  const RECOMMENDED: DoctorTargetId[] = ["seslen-tts", "cmudict"];

  it("accepts \"recommended\" in the schema and installs the language targets in one call", async () => {
    expect(OC_DOCTOR_APPLY_INPUT_SCHEMA.properties.targets.items.enum).toContain("recommended");
    for (const targets of [["recommended"], ["all"]]) {
      const result = await toolFixture().apply({ confirm: true, targets, productionLanguages: ["tr"] });
      expect(result.requested).toEqual(expect.arrayContaining(RECOMMENDED));
    }
  });

  it("keeps a plain \"all\" free of optional recommendations", async () => {
    const fx = makeRepoFixture();
    const result = await applyDoctor(fx.deps, { confirm: true, targets: ["all"] });
    expect(result.requested).not.toContain("cmudict");
    const saved = join(fx.homeDir, ".config", "opencode", "oc-studio.json");
    mkdirSync(dirname(saved), { recursive: true });
    writeFileSync(saved, '{"global":{"productionLanguages":["tr"]}}');
    const included = await applyDoctor(fx.deps, { confirm: true, targets: ["all"], includeRecommended: true });
    expect(included.requested).toContain("cmudict");
  });
});

describe("Fix D: role model presets default to the global config", () => {
  function fixture() {
    const fx = makeRepoFixture({ listModels: () => [{ providerID: "p", id: "m", variants: [] }] });
    const preset = join(fx.packageRoot, "examples", "oc-studio.opencode-go.json");
    mkdirSync(dirname(preset), { recursive: true });
    writeFileSync(preset, JSON.stringify({ roles: { copywriter: { model: "p/m", defaultEffort: "balanced" } } }));
    return {
      ...fx,
      globalPath: join(fx.homeDir, ".config", "opencode", "oc-studio.json"),
      projectPath: join(fx.workspaceDir, ".opencode", "oc-studio.json"),
    };
  }

  it.each(["all", "global", "project"] as const)("writes the %s scope target", async (scope) => {
    const fx = fixture();
    const target = scope === "project" ? fx.projectPath : fx.globalPath;
    expect((await probeOcStudioModels(fx.deps, scope)).path).toBe(target);
    expect(await applyOcStudioModels(fx.deps, scope)).toMatchObject({ status: "fixed" });
    expect(JSON.parse(readFileSync(target, "utf8")).roles.copywriter.model).toBe("p/m");
  });
});

describe("Fix E: repo-update outside a git checkout", () => {
  const deps = (packageRoot: string) => makeRepoFixture({ packageRoot }).deps;

  it("reports an npm install as ok with its version and update command", async () => {
    const packageRoot = join(makeTempDir("oc-npm-"), "node_modules", "oc-studio");
    mkdirSync(packageRoot, { recursive: true });
    writeFileSync(join(packageRoot, "package.json"), '{"version":"9.9.9"}');
    expect(await probeRepoUpdate(deps(packageRoot))).toMatchObject({
      status: "ok", fixable: false, version: "9.9.9", path: packageRoot,
      summary: "Installed via npm (oc-studio@9.9.9); update with: opencode plugin update.",
    });
    const result = await applyDoctor(deps(packageRoot), { confirm: true, targets: ["repo-update"] });
    expect(result.actions[0]).toMatchObject({ status: "skipped", errorCode: "not-a-checkout" });
  });

  it("names a source checkout without .git", async () => {
    const fx = makeRepoFixture({ exec: async (file, args) => execResult(file, args) });
    const item = await probeRepoUpdate(fx.deps);
    expect(item.status).toBe("ok");
    expect(item.summary).toMatch(/Source checkout without \.git/);
  });
});
