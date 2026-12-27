import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { OPENCODE_MCP_SERVERS } from "../src/bundled-mcps.js";
import { DEFAULT_ROLES } from "../src/default-roles.js";
import { DOCTOR_OPTIONAL_TARGETS, DOCTOR_TARGET_IDS } from "../src/doctor/doctor-types.js";
import { upstream } from "../src/doctor/upstream-manifest.js";
import { loadAllBundledSkills } from "../src/skills.js";

const PACKAGE_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const INVENTORY_PATH = resolve(
  PACKAGE_ROOT,
  "skills/oc-creative-direction/references/studio-capability-inventory.md",
);
const DIRECTOR_PROMPT_PATH = resolve(PACKAGE_ROOT, "prompts/creative-director.md");
const CREATIVE_DIRECTION_SKILL_PATH = resolve(
  PACKAGE_ROOT,
  "skills/oc-creative-direction/SKILL.md",
);

const BUILT_IN_TOOLS = [
  "oc_delegate",
  "oc_doctor",
  "oc_doctor_apply",
  "oc_qa_check",
  "oc_fonts",
  "oc_icons",
  "oc_infographic",
  "oc_client_init",
] as const;

describe("studio capability inventory drift guard", () => {
  const inventory = readFileSync(INVENTORY_PATH, "utf8");
  const directorPrompt = readFileSync(DIRECTOR_PROMPT_PATH, "utf8");
  const directionSkill = readFileSync(CREATIVE_DIRECTION_SKILL_PATH, "utf8");

  it("covers every role, bundled MCP, built-in tool, doctor target, manifest component, and bundled skill", () => {
    for (const role of Object.keys(DEFAULT_ROLES)) {
      expect(inventory, `missing role ${role}`).toContain(`\`${role}\``);
    }
    expect(inventory).toContain("`creative-lab-seat`");

    for (const tool of BUILT_IN_TOOLS) {
      expect(inventory, `missing tool ${tool}`).toContain(`\`${tool}\``);
    }

    for (const server of OPENCODE_MCP_SERVERS) {
      expect(inventory, `missing MCP server ${server}`).toContain(`\`${server}\``);
    }

    for (const target of DOCTOR_TARGET_IDS) {
      expect(inventory, `missing doctor target ${target}`).toContain(`\`${target}\``);
    }
    for (const optional of DOCTOR_OPTIONAL_TARGETS) {
      expect(inventory, `missing optional target ${optional}`).toContain(`\`${optional}\``);
    }

    for (const component of Object.keys(upstream)) {
      expect(inventory, `missing upstream-manifest component ${component}`).toContain(`\`${component}\``);
    }

    const skills = loadAllBundledSkills(PACKAGE_ROOT);
    expect(skills.length).toBeGreaterThanOrEqual(30);
    for (const skill of skills) {
      expect(inventory, `missing bundled skill ${skill.name}`).toContain(`\`${skill.name}\``);
    }
  });

  it("keeps creative-director prompt and oc-creative-direction skill pointed at the on-demand inventory", () => {
    expect(directorPrompt).toContain("studio-capability-inventory.md");
    expect(directorPrompt).toContain("oc_doctor");
    expect(directionSkill).toContain("studio-capability-inventory.md");
  });

  it("never duplicates floating @latest specs or forbidden Turkish root terms", () => {
    expect(inventory).not.toMatch(/npx\s+[a-z0-9@/_-]+@latest/i);
    expect(inventory).not.toMatch(/yarat[a-zçğıöşü]*/i);
  });
});
