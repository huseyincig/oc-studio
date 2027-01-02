import { existsSync, mkdirSync, readFileSync, symlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { buildClientSubfolderCommandText, buildInitCommandText } from "../src/client-workspace.js";
import { createDefaultConfig, loadConfig } from "../src/config.js";
import { createBeforeExecuteHook, createContextHook } from "../src/delegation.js";
import { attachDelegatedChild } from "../src/delegation-workers.js";
import { EffortStateManager } from "../src/effort-state.js";
import { parseJsonc } from "../src/doctor/doctor-config-patch.js";
import { applyDoctor } from "../src/doctor/doctor-installers.js";
import { findJsonProperty, prependJsonArrayItems, scanJsonObject } from "../src/doctor/doctor-jsonc.js";
import { DOCTOR_ALL_TARGETS, DOCTOR_TARGET_IDS } from "../src/doctor/doctor-types.js";
import type { DoctorDeps } from "../src/doctor/doctor-types.js";
import { assertSkillScope } from "../src/skill-scope.js";
import { STUDIO_MCP_PATTERNS, STUDIO_SKILL_PATTERNS, matchesStudioPattern } from "../src/studio-allowlist.js";
import { cleanupTempDirs, makeRepoFixture, makeTempDir } from "./doctor-fixtures.js";

afterEach(cleanupTempDirs);

type Policy = { action: string; resource: string; effect: string };

describe("studio allowlist", () => {
  it("covers every skill and MCP server the studio uses", () => {
    const skills = [
      "oc-inkscape-core", "hyperframes", "hyperframes-cli", "media-use", "reverse-any-video",
      "style-sampling", "remotion-to-hyperframes", "makemyclip", "editor", "browser", "browse", "open-pencil",
      "slideshow",
    ];
    for (const id of skills) expect(matchesStudioPattern(id, STUDIO_SKILL_PATTERNS)).toBe(true);
    for (const id of ["oc-gimp", "makemyclip-editor", "browse"]) {
      expect(matchesStudioPattern(id, STUDIO_MCP_PATTERNS)).toBe(true);
    }
    for (const id of ["ae-sqlite-durability", "editor-pro", "xoc-gimp", "browser-use", "browse-extra", "open-pencil-x", "slideshow-evil", "figma"]) {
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
    expect(lastMatch(rules, "skill.use", "browse")).toBe("allow");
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

  it("judges a skill by its canonical id", async () => {
    for (const id of ["slideshow", "SlideShow", "hyperframes:slideshow", " a:b:Slideshow "]) {
      await expect(run(studio, "motion-designer", "skill", { id })).resolves.toBeUndefined();
    }
    for (const id of ["slideshow-evil", "figma", "ns:figma", "oc-x:figma", "team-x:foreign"]) {
      await expect(run(studio, "motion-designer", "skill", { id })).rejects.toThrow(id);
    }
  });

  it("canonicalizes extraAllowed without widening a namespace wildcard", async () => {
    const extras = (extraAllowed: string[]) => ({ mode: "studio", extraAllowed });
    await expect(run(extras(["Acme:Tone"]), "copywriter", "skill", { id: "tone" })).resolves.toBeUndefined();
    await expect(run(extras(["acme:*"]), "copywriter", "skill", { id: "Acme:tone" })).resolves.toBeUndefined();
    for (const id of ["foreign", "other:foreign"]) {
      await expect(run(extras(["acme:*"]), "copywriter", "skill", { id })).rejects.toThrow(id);
    }
  });

  it("keeps the namespace of every namespaced wildcard", async () => {
    const scope = { mode: "studio", extraAllowed: ["Acme:team-*"] };
    await expect(run(scope, "copywriter", "skill", { id: "acme:team-a" })).resolves.toBeUndefined();
    for (const id of ["foreign:team-evil", "team-evil", "acme:other"]) {
      await expect(run(scope, "copywriter", "skill", { id })).rejects.toThrow(id);
    }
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

describe("Creative Lab skill ownership", () => {
  const chairSkill = "oc-creative-lab";
  const seatSkills = ["oc-creative-ideation", "oc-creative-critique"];
  const labSkills = [chairSkill, ...seatSkills];
  const production = [
    "motion-designer", "copywriter", "art-director", "brand-strategist", "brand-guardian", "sound-designer",
  ];
  const modes: Array<[string, Record<string, unknown> | undefined]> = [
    ["default", undefined],
    ["all", { mode: "all", extraAllowed: labSkills }],
    ["studio", { mode: "studio", extraAllowed: labSkills }],
  ];

  const setup = (skillScope?: Record<string, unknown>, directorId?: string) => {
    const workspaceDir = makeTempDir("oc-lab-");
    const config = loadConfig({
      workspaceDir, packageRoot: workspaceDir, userConfigDir: workspaceDir,
      pluginOptions: { global: { ...(skillScope ? { skillScope } : {}), ...(directorId ? { directorId } : {}) } },
    }).config;
    config.roles["sound-designer"] = {};
    for (const role of Object.values(config.roles)) role.defaultSkills = labSkills;
    const effortState = new EffortStateManager();
    const hook = createBeforeExecuteHook({ ctx: {}, config, effortState });
    const load = (agent: string | undefined, input: unknown, sessionID = "s") =>
      hook({ tool: "skill", sessionID, input, ...(agent === undefined ? {} : { agent }) });
    const delegate = (agent: string, skills: string[], caller = directorId ?? "creative-director") =>
      hook({ tool: "oc_delegate", sessionID: "s", agent: caller, input: { agent, description: "d", prompt: "p", skills } });
    return { config, effortState, hook, load, delegate };
  };

  describe.each(modes)("in %s mode", (_mode, skillScope) => {
    it.each(production)("rejects every Lab skill for %s", async (role) => {
      const { load } = setup(skillScope);
      for (const id of labSkills) {
        for (const input of [{ id }, { name: id }, { skill: ` ${id} ` }]) {
          await expect(load(role, input)).rejects.toThrow(id);
        }
      }
    });

    it.each([undefined, "chief-director"])("gives the chair only the chair skill (directorId %s)", async (directorId) => {
      const { load } = setup(skillScope, directorId);
      const chair = directorId ?? "creative-director";
      await expect(load(chair, { id: chairSkill })).resolves.toBeUndefined();
      for (const id of seatSkills) await expect(load(chair, { id })).rejects.toThrow(id);
      if (directorId) await expect(load("creative-director", { id: chairSkill })).rejects.toThrow(chairSkill);
    });

    it.each(production)("rejects Lab skills delegated to %s", async (role) => {
      const { delegate } = setup(skillScope);
      for (const id of labSkills) await expect(delegate(role, [id])).rejects.toThrow(id);
    });
  });

  it.each([
    { id: chairSkill, skill: 1 },
    { id: 1, name: chairSkill },
    { id: "", skill: chairSkill },
    { id: "oc-gimp-core", name: chairSkill },
  ])("rejects a Lab skill behind any alias (%o)", async (input) => {
    await expect(setup({ mode: "all" }).load("copywriter", input)).rejects.toThrow(chairSkill);
  });

  const disguised = [
    "OC-Creative-Lab", "OC-Creative-Ideation", " Oc-Creative-Critique ",
    "oc-studio:oc-creative-lab", "a:b:OC-CREATIVE-CRITIQUE",
  ];

  it.each(disguised)("sees through the spelling %j on skill and oc_delegate", async (id) => {
    const { load, delegate } = setup();
    await expect(load("copywriter", { id })).rejects.toThrow(/Creative Lab/);
    await expect(delegate("copywriter", [id])).rejects.toThrow(/Creative Lab/);
  });

  it("enforces ownership with the default roles when there is no config", () => {
    const load = (agent: string, id: string) => () => assertSkillScope({ tool: "skill", input: { id } }, undefined, agent);
    for (const id of labSkills) expect(load("copywriter", id)).toThrow(id);
    for (const id of seatSkills) expect(load("creative-director", id)).toThrow(id);
    expect(load("creative-director", chairSkill)).not.toThrow();
    expect(load("build", chairSkill)).not.toThrow();
    const delegation = { tool: "oc_delegate", input: { agent: "copywriter", skills: [chairSkill] } };
    expect(() => assertSkillScope(delegation, undefined, "creative-director")).toThrow(chairSkill);
  });

  it("leaves non-studio agents unrestricted", async () => {
    const { load } = setup();
    for (const agent of ["build", "plan", "someone", "", undefined]) {
      for (const id of labSkills) await expect(load(agent, { id })).resolves.toBeUndefined();
    }
  });

  it("holds a tracked studio child to its role when the event omits the agent", async () => {
    const { effortState, hook, load } = setup();
    const launch = {
      tool: "oc_delegate", sessionID: "lab-root", agent: "creative-director", id: "lab-call",
      input: { agent: "copywriter", description: "d", prompt: "p" },
    };
    await hook(launch);
    attachDelegatedChild(effortState, launch, "lab-tracked-child");
    await expect(load(undefined, { id: chairSkill }, "lab-tracked-child")).rejects.toThrow(chairSkill);
  });

  it("holds a remembered studio subagent to its role after the worker is gone", async () => {
    const { config, load } = setup();
    createContextHook(config)({ agent: "copywriter", sessionID: "lab-remembered-child", tools: {} });
    for (const agent of [undefined, ""]) {
      await expect(load(agent, { id: chairSkill }, "lab-remembered-child")).rejects.toThrow(chairSkill);
    }
  });
});
