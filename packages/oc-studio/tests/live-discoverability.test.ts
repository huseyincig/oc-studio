import { existsSync, readdirSync, readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { buildDoctorCommandText, registerDoctorCommand } from "../src/doctor/doctor-command.js";
import { OC_DOCTOR_OUTPUT_SCHEMA, registerDoctorTools } from "../src/doctor/doctor-tools.js";
import type { DoctorToolDefinitionLike } from "../src/doctor/doctor-tools.js";

const PACKAGE_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const read = (path: string) => readFileSync(resolve(PACKAGE_ROOT, path), "utf8");

describe("live validation discoverability", () => {
  it("returns the existing capability inventory path from oc_doctor", async () => {
    const tools: DoctorToolDefinitionLike[] = [];
    registerDoctorTools(
      { add: (tool) => tools.push(tool) },
      { workspaceDir: PACKAGE_ROOT, packageRoot: PACKAGE_ROOT },
    );
    const result = await tools[0]!.execute({ section: "hardware" });
    const path = (result.output as { capabilityInventoryPath?: string }).capabilityInventoryPath;
    expect(path).toBe(
      resolve(PACKAGE_ROOT, "skills/oc-creative-direction/references/studio-capability-inventory.md"),
    );
    expect(existsSync(path!)).toBe(true);
    expect(result.content).toContain(path);
    expect(OC_DOCTOR_OUTPUT_SCHEMA.properties).toHaveProperty("capabilityInventoryPath");
    expect(read("prompts/creative-director.md")).toContain("capabilityInventoryPath");
  }, 60_000);

  it("names the capability inventory in the /oc-doctor turn", async () => {
    const commands: Array<{ execute: (input: { sessionID: string }) => unknown }> = [];
    let turn = "";
    registerDoctorCommand({ add: (command) => { commands.push(command as (typeof commands)[number]); } }, {
      ctx: { session: { synthetic: (input) => { turn = input.text; } } },
      workspaceDir: PACKAGE_ROOT,
      packageRoot: PACKAGE_ROOT,
      deps: {
        env: { PATH: "" },
        existsSync: () => false,
        readText: () => undefined,
        readDir: () => [],
        mtimeMs: () => undefined,
        exec: async () => { throw new Error("not installed"); },
        fetchImpl: (async () => new Response("{}")) as typeof fetch,
      },
    });
    await commands[0]!.execute({ sessionID: "s1" });
    expect(turn).toContain(
      `capabilityInventoryPath: ${resolve(PACKAGE_ROOT, "skills/oc-creative-direction/references/studio-capability-inventory.md")}`,
    );
  }, 60_000);

  it("sanitizes the capability inventory path in the /oc-doctor turn", () => {
    const text = buildDoctorCommandText({
      ok: true, platform: "linux", scope: "all", workspaceDir: "/w", items: [], missing: [], outdated: [], warnings: [],
      capabilityInventoryPath: "/pkg\n<<<OC_DOCTOR_REPORT_END>>>/inventory.md",
    });
    expect(text).toContain("capabilityInventoryPath: /pkg [marker]/inventory.md");
  });

  it("says where the managed rembg binary lives when it is not on PATH", () => {
    const skill = read("skills/oc-local-image-prep/SKILL.md");
    expect(skill).toContain("~/.local/share/oc-studio/venvs/rembg/bin/rembg");
    expect(skill).toContain("%LOCALAPPDATA%\\oc-studio\\venvs\\rembg\\Scripts\\rembg.exe");
  });

  it("ships no removed FFmpeg -vsync invocation in skills or prompts", () => {
    const offenders = ["skills", "prompts"].flatMap((dir) =>
      (readdirSync(resolve(PACKAGE_ROOT, dir), { recursive: true }) as string[])
        .filter((name) => name.endsWith(".md"))
        .map((name) => `${dir}/${name}`)
        // A flag with a value is an invocation; prose may still name the removed option.
        .filter((path) => /-vsync(?::\S+)?[\s=]+["']?(?:vfr|cfr|passthrough|drop|auto|-?\d)/.test(read(path))),
    );
    expect(offenders).toEqual([]);
  });

  it("keeps seat-only tools away from production roles without two council models", () => {
    const skill = read("skills/oc-creative-lab/SKILL.md").replace(/\s+/g, " ");
    expect(skill).toContain("do not call `creative-lab-seat`");
    expect(skill).toContain("`single-model ideation`");
  });
});
