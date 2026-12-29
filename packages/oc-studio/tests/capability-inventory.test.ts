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
  "oc_cleanup",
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

  it("separates shipped, installed-healthy, and role-visible capability states without overclaiming", () => {
    const flat = inventory.replace(/\s+/g, " ");
    for (const state of ["**Shipped / supported**", "**Installed and healthy here**", "**Visible to the active role now**"]) {
      expect(flat).toContain(state);
    }
    expect(flat).toContain('`oc_infographic { action: "status" }`');
    expect(flat).toContain("Code Mode");

    const qa = inventory.split("\n- `oc_qa_check`")[1]!.split("\n- ")[0]!.replace(/\s+/g, " ");
    for (const measured of ["decode", "duration", "black/freeze/silence", "SHA-256"]) expect(qa).toContain(measured);
    expect(qa).toContain("does not measure LUFS loudness or captions");

    expect(flat).toContain("free local grading/mixing references");
    expect(flat).toContain("`style-sampling` and `reverse-any-video` are HyperFrames Pro");
    expect(flat).not.toContain("load `media-use` only for an explicit official-logo lookup");
  });

  it("never duplicates floating @latest specs or forbidden Turkish root terms", () => {
    expect(inventory).not.toMatch(/npx\s+[a-z0-9@/_-]+@latest/i);
    expect(inventory).not.toMatch(/yarat[a-zçğıöşü]*/i);
  });

  it("keeps on-demand platform-creative-evidence and creative-methods references linked and clean", () => {
    const platformRef = readFileSync(
      resolve(PACKAGE_ROOT, "skills/oc-social-growth-research/references/platform-creative-evidence.md"),
      "utf8",
    );
    const methodsRef = readFileSync(
      resolve(PACKAGE_ROOT, "skills/oc-creative-ideation/references/creative-methods.md"),
      "utf8",
    );
    const growthSkill = readFileSync(
      resolve(PACKAGE_ROOT, "skills/oc-social-growth-research/SKILL.md"),
      "utf8",
    );
    const ideationSkill = readFileSync(
      resolve(PACKAGE_ROOT, "skills/oc-creative-ideation/SKILL.md"),
      "utf8",
    );
    const labSkill = readFileSync(resolve(PACKAGE_ROOT, "skills/oc-creative-lab/SKILL.md"), "utf8");
    const qaSkill = readFileSync(resolve(PACKAGE_ROOT, "skills/oc-brand-guardian-qa/SKILL.md"), "utf8");

    expect(growthSkill).toContain("references/platform-creative-evidence.md");
    expect(ideationSkill).toContain("references/creative-methods.md");
    expect(platformRef).toContain("(a)");
    expect(platformRef).toContain("(b)");
    expect(platformRef).toContain("(c)");
    expect(platformRef).toContain("(d)");
    expect(platformRef).not.toContain("business.x.com/en/basics");
    expect(platformRef).not.toMatch(/yarat[a-zçğıöşü]*/i);
    expect(methodsRef).not.toMatch(/yarat[a-zçğıöşü]*/i);
    expect(labSkill).toMatch(/proven simple/i);
    expect(qaSkill).toMatch(/predicted performance/i);
  });
});
