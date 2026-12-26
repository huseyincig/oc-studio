import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { probeSkillEngineCoexistence } from "../src/doctor/doctor-coexistence.js";
import { registerDoctorCommand } from "../src/doctor/doctor-command.js";
import { OC_DOCTOR_TOOL_NAME, registerDoctorTools } from "../src/doctor/doctor-tools.js";
import type { DoctorToolDefinitionLike } from "../src/doctor/doctor-tools.js";
import type { DoctorReport } from "../src/doctor/doctor-types.js";
import { cleanupTempDirs, makeRepoFixture } from "./doctor-fixtures.js";

afterEach(cleanupTempDirs);

const ENGINE = "opencode-lazy-skill-engine";
const withOptions = (options: Record<string, unknown>) => ({ plugins: [{ package: ENGINE, options }] });

function fixture(project?: unknown, global?: unknown) {
  const fx = makeRepoFixture();
  const write = (dir: string, value: unknown): string => {
    mkdirSync(dir, { recursive: true });
    const path = join(dir, "opencode.jsonc");
    writeFileSync(path, typeof value === "string" ? value : JSON.stringify(value));
    return path;
  };
  const projectPath = project === undefined ? undefined : write(join(fx.workspaceDir, ".opencode"), project);
  if (global !== undefined) write(join(fx.homeDir, ".config", "opencode"), global);
  return { ...fx, projectPath };
}

describe("lazy skill engine coexistence", () => {
  it.each([
    ["no config at all", undefined],
    ["unrelated plugins", { plugins: ["oc-studio", { package: "other", options: { autoBind: "on" } }] }],
    ["engine with defaults", { plugins: [ENGINE] }],
    ["native catalog preserved", withOptions({ nativeCatalog: "preserve" })],
    ["coexistence respected", withOptions({ autoBind: "on", coexistence: "respect" })],
    ["auto bind off", withOptions({ autoBind: "off" })],
    ["engine disabled later", { plugins: [{ package: ENGINE, options: { autoBind: "on" } }, `-${ENGINE}`] }],
    ["unparseable config", "{ nope"],
  ])("is ok with %s", (_name, config) => {
    const item = probeSkillEngineCoexistence(fixture(config).deps);
    expect(item).toMatchObject({ id: "skill-engine-coexistence", status: "ok", fixable: false });
  });

  it.each([
    ["hidden native catalog", withOptions({ nativeCatalog: "hide" })],
    ["auto bind on", withOptions({ autoBind: "on" })],
    ["versioned tuple entry", { plugin: [[`${ENGINE}@1.2.0`, { nativeCatalog: "hide" }]] }],
  ])("warns about %s without touching the config", (_name, config) => {
    const fx = fixture(config);
    const before = readFileSync(fx.projectPath!, "utf8");
    const item = probeSkillEngineCoexistence(fx.deps);
    expect(item.status).toBe("warning");
    expect(item.target).toBeUndefined();
    expect(item.hint).toContain('nativeCatalog: "preserve"');
    expect(item.hint).toContain('coexistence: "respect"');
    expect(item.hint).toContain('autoBind: "off"');
    expect(readFileSync(fx.projectPath!, "utf8")).toBe(before);
  });

  it("lets project options override global ones and honors the scope", () => {
    const fx = fixture(withOptions({ coexistence: "respect" }), withOptions({ autoBind: "on" }));
    expect(probeSkillEngineCoexistence(fx.deps).status).toBe("ok");
    expect(probeSkillEngineCoexistence(fx.deps, "global").status).toBe("warning");
    expect(probeSkillEngineCoexistence(fx.deps, "project").status).toBe("ok");
  });

  it("skips a config larger than 1 MiB without parsing it", () => {
    const config = { ...withOptions({ autoBind: "on" }), padding: "x".repeat(1024 * 1024) };
    expect(probeSkillEngineCoexistence(fixture(config).deps).status).toBe("ok");
  });

  it("surfaces the advisory in the /oc-doctor turn", async () => {
    const fx = fixture(withOptions({ nativeCatalog: "hide" }));
    const commands: Array<{ execute: (input: { sessionID: string }) => unknown }> = [];
    let turn = "";
    registerDoctorCommand({ add: (command) => { commands.push(command as (typeof commands)[number]); } }, {
      ctx: { session: { synthetic: (input) => { turn = input.text; } } },
      workspaceDir: fx.workspaceDir, packageRoot: fx.packageRoot, deps: fx.deps,
    });
    await commands[0]!.execute({ sessionID: "s1" });
    expect(turn).toContain('nativeCatalog: "preserve"');
  });

  it("adds a non-blocking warning to the oc_doctor report", async () => {
    const report = async (config: unknown): Promise<DoctorReport> => {
      const fx = fixture(config);
      const tools: DoctorToolDefinitionLike[] = [];
      registerDoctorTools({ add: (tool) => { tools.push(tool); } }, {
        workspaceDir: fx.workspaceDir, packageRoot: fx.packageRoot, deps: fx.deps,
      });
      const tool = tools.find((entry) => entry.name === OC_DOCTOR_TOOL_NAME)!;
      expect(tool.options).toEqual({ codemode: { pinned: true, idempotent: true } });
      return (await tool.execute({})).output as DoctorReport;
    };
    const flagged = await report(withOptions({ nativeCatalog: "hide" }));
    expect(flagged.items.filter((item) => item.id === "skill-engine-coexistence")).toHaveLength(1);
    expect(flagged.warnings.join()).toContain("skill");
    expect(flagged.outdated).not.toContain("skill-engine-coexistence");
    const clean = await report(undefined);
    expect(clean.items.some((item) => item.id === "skill-engine-coexistence")).toBe(false);
  });
});
