import { existsSync, mkdirSync, readFileSync, symlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { buildClientSubfolderCommandText, buildInitCommandText } from "../src/client-workspace.js";
import { createDefaultConfig, loadConfig } from "../src/config.js";
import { createBeforeExecuteHook } from "../src/delegation.js";
import { parseJsonc } from "../src/doctor/doctor-config-patch.js";
import { applyDoctor } from "../src/doctor/doctor-installers.js";
import { findJsonProperty, prependJsonArrayItems, scanJsonObject } from "../src/doctor/doctor-jsonc.js";
import { DOCTOR_ALL_TARGETS, DOCTOR_TARGET_IDS } from "../src/doctor/doctor-types.js";
import type { DoctorDeps } from "../src/doctor/doctor-types.js";
import { STUDIO_MCP_PATTERNS, STUDIO_SKILL_PATTERNS, matchesStudioPattern } from "../src/studio-allowlist.js";
import { cleanupTempDirs, makeRepoFixture, makeTempDir } from "./doctor-fixtures.js";

afterEach(cleanupTempDirs);

type Policy = { action: string; resource: string; effect: string };

describe("studio allowlist", () => {
  it("covers every skill and MCP server the studio uses", () => {
    const skills = [
      "oc-inkscape-core", "hyperframes", "hyperframes-cli", "media-use", "reverse-any-video",
      "style-sampling", "remotion-to-hyperframes", "makemyclip", "editor", "browser",
    ];
    for (const id of skills) expect(matchesStudioPattern(id, STUDIO_SKILL_PATTERNS)).toBe(true);
    for (const id of ["oc-gimp", "makemyclip-editor", "browse"]) {
      expect(matchesStudioPattern(id, STUDIO_MCP_PATTERNS)).toBe(true);
    }
    for (const id of ["ae-sqlite-durability", "editor-pro", "xoc-gimp"]) {
      expect(matchesStudioPattern(id, STUDIO_SKILL_PATTERNS)).toBe(false);
    }
  });
});

describe("HyperFrames craft skills", () => {
  it("are allowed under studio scope while foreign skills stay denied", async () => {
    const workspaceDir = makeTempDir("oc-craft-");
    const config = loadConfig({
      workspaceDir, packageRoot: workspaceDir, userConfigDir: workspaceDir,
      pluginOptions: { global: { skillScope: { mode: "studio" } } },
    }).config;
    const hook = createBeforeExecuteHook({ ctx: {}, config, effortState: {} });
    const load = async (id: string) => hook({ tool: "skill", agent: "motion-designer", sessionID: "s", input: { id } });
    for (const id of ["motion-doctrine", "seam-craft"]) await expect(load(id)).resolves.toBeUndefined();
    for (const id of ["foreign", "motion-doctrine-pro", "seam"]) await expect(load(id)).rejects.toThrow(id);
  });
});

describe("prependJsonArrayItems", () => {
  it.each(['{"a":[]}', '{"a":[1]}', '{\n  "a": [\n    // keep\n    1\n  ]\n}', '{"a":[ // only\n]}'])(
    "puts items first in %j", (text) => {
      const scan = scanJsonObject(text, 0);
      const result = prependJsonArrayItems(text, findJsonProperty(scan, "a")!, ["x", "y"], []);
      const before = (parseJsonc(text) as { a: unknown[] }).a;
      expect((parseJsonc(result) as { a: unknown[] }).a).toEqual(["x", "y", ...before]);
      if (text.includes("//")) expect(result).toContain(text.includes("keep") ? "// keep" : "// only");
    });
});

describe("studio-isolation doctor target", () => {
  const configPath = (dir: string): string => join(dir, ".opencode", "opencode.json");
  const policiesOf = (path: string): Policy[] => (parseJsonc(readFileSync(path, "utf8")) as { policies: Policy[] }).policies;
  const apply = async (deps: DoctorDeps, scope: "all" | "global" = "all") =>
    (await applyDoctor(deps, { confirm: true, targets: ["studio-isolation"], scope })).actions[0]!;
  const lastMatch = (rules: Policy[], action: string, id: string): string | undefined =>
    rules.filter((rule) => rule.action === action && matchesStudioPattern(id, [rule.resource])).at(-1)?.effect;

  it("is explicit-only", () => {
    expect(DOCTOR_TARGET_IDS).toContain("studio-isolation");
    expect(DOCTOR_ALL_TARGETS).not.toContain("studio-isolation");
  });

  it.each(["all", "global"] as const)("writes only the project config for scope %s, once", async (scope) => {
    const fx = makeRepoFixture();
    expect(await apply(fx.deps, scope)).toMatchObject({ status: "fixed" });
    const rules = policiesOf(configPath(fx.workspaceDir));
    expect(lastMatch(rules, "skill.use", "oc-gimp-core")).toBe("allow");
    expect(lastMatch(rules, "skill.use", "foreign")).toBe("deny");
    expect(lastMatch(rules, "mcp.use", "browse")).toBe("allow");
    expect(lastMatch(rules, "mcp.use", "foreign")).toBe("deny");
    expect(rules.some((rule) => rule.action === "plugin.use")).toBe(false);
    expect(existsSync(join(fx.homeDir, ".config", "opencode", "opencode.json"))).toBe(false);
    const written = readFileSync(configPath(fx.workspaceDir), "utf8");
    expect(await apply(fx.deps, scope)).toMatchObject({ status: "already_ok" });
    expect(readFileSync(configPath(fx.workspaceDir), "utf8")).toBe(written);
  });

  it("keeps existing user rules last so they still win", async () => {
    const fx = makeRepoFixture();
    mkdirSync(join(fx.workspaceDir, ".opencode"));
    const mine = { action: "skill.use", resource: "mine", effect: "allow" };
    writeFileSync(configPath(fx.workspaceDir), `{\n  // why\n  "policies": [${JSON.stringify(mine)}]\n}\n`);
    expect(await apply(fx.deps)).toMatchObject({ status: "fixed" });
    expect(policiesOf(configPath(fx.workspaceDir)).at(-1)).toEqual(mine);
    expect(readFileSync(configPath(fx.workspaceDir), "utf8")).toContain("// why");
  });

  it("refuses the home directory, the global config directory, and symlinks", async () => {
    const fx = makeRepoFixture();
    const globalDir = join(fx.homeDir, ".config", "opencode");
    mkdirSync(globalDir, { recursive: true });
    for (const workspaceDir of [fx.homeDir, globalDir]) {
      const action = await apply({ ...fx.deps, workspaceDir });
      expect(action).toMatchObject({ status: "failed", errorCode: "config-io-error" });
    }
    const outside = makeTempDir("oc-outside-");
    symlinkSync(outside, join(fx.workspaceDir, ".opencode"));
    expect(await apply(fx.deps)).toMatchObject({ status: "failed" });
    expect(existsSync(join(outside, "opencode.json"))).toBe(false);
  });

  it("is offered by /oc-init and /oc-client", () => {
    const base = { workspaceRoot: "/w", created: [], skipped: [] };
    expect(buildInitCommandText(base)).toContain('targets: ["studio-isolation"]');
    const client = buildClientSubfolderCommandText({ ...base, targetDir: "/w/acme", relativeDir: "acme", slug: "acme" });
    expect(client).toContain('targets: ["studio-isolation"]');
  });
});

describe("skill scope", () => {
  const run = async (skillScope: unknown, agent: string, tool: string, input: unknown) => {
    const workspaceDir = makeTempDir("oc-scope-");
    const config = loadConfig({
      workspaceDir, packageRoot: workspaceDir, userConfigDir: workspaceDir,
      pluginOptions: { global: { ...(skillScope ? { skillScope } : {}) } },
    }).config;
    await createBeforeExecuteHook({ ctx: {}, config, effortState: {} })({ tool, agent, sessionID: "s", input });
  };
  const studio = { mode: "studio", extraAllowed: ["team-*"] };

  it("is unrestricted unless enabled", async () => {
    expect(createDefaultConfig().global.skillScope).toBeUndefined();
    await expect(run(undefined, "copywriter", "skill", { id: "foreign" })).resolves.toBeUndefined();
    await expect(run({ mode: "all" }, "copywriter", "skill", {})).resolves.toBeUndefined();
  });

  it("limits studio roles to the allowlist, their defaults, and extras", async () => {
    for (const input of [{ id: "oc-advertising-copywriting" }, { name: "team-tone" }, { skill: "hyperframes" }]) {
      await expect(run(studio, "copywriter", "skill", input)).resolves.toBeUndefined();
    }
    await expect(run(studio, "copywriter", "skill", { id: "foreign" })).rejects.toThrow(/foreign/);
    await expect(run(studio, "copywriter", "skill", {})).rejects.toThrow(/skill/);
  });

  it("never restricts build, plan, or other agents", async () => {
    for (const agent of ["build", "plan", "someone", ""]) {
      await expect(run(studio, agent, "skill", { id: "foreign" })).resolves.toBeUndefined();
    }
  });

  it("validates delegated skills against the target role", async () => {
    const input = { agent: "copywriter", description: "d", prompt: "p", skills: ["foreign"] };
    await expect(run(studio, "creative-director", "oc_delegate", input)).rejects.toThrow(/foreign/);
    await expect(run(studio, "creative-director", "oc_delegate", { ...input, skills: ["team-a"] })).resolves.toBeUndefined();
  });
});
