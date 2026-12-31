import { readFileSync, existsSync } from "node:fs";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import assert from "node:assert/strict";
import { describe, it } from "vitest";

const root = fileURLToPath(new URL("../", import.meta.url));
const read = (path: string) => readFileSync(resolve(root, path), "utf8");
const art = "skills/oc-art-direction-design/";
const routes = "skills/oc-creative-direction/references/adaptive-production-routes.md";
const inventory = "skills/oc-creative-direction/references/studio-capability-inventory.md";

describe("graphic craft discovery and ownership", () => {
  it("connects shared composition craft to substantial still and series routes", () => {
    const guide = art + "references/graphic-design-craft.md";
    assert.ok(existsSync(resolve(root, guide)));
    assert.match(read(art + "SKILL.md"), /\(references\/graphic-design-craft\.md\)/);
    for (const key of ["STATIC", "SERIES", "TYPST", "INFO", "DATA"]) {
      const row = read(routes).split("\n").find((line) => line.startsWith("| " + key + " |"));
      assert.ok(row?.includes("graphic-design-craft.md"), key);
    }
    const craft = read(guide);
    assert.match(craft, /representative composition proof/i);
    assert.match(craft, /Do not add a proof stage to a mechanical edit/);
    assert.match(craft, /locked copy/);
    assert.match(craft, /not.*independent QA/i);
  });

  it("does not require one universal headline or palette ratio", () => {
    for (const path of [art + "SKILL.md", art + "references/static-design-recipes.md"]) {
      const content = read(path);
      assert.doesNotMatch(content, /headline\s+at least 3× body size|at most three colors plus neutrals/i);
      assert.match(content, /(?:starting point|starting hypothesis|starting hypotheses)/i);
    }
  });

  it("documents existing proof access and truthful vector inventory", () => {
    assert.match(read("src/tool-registration.ts"), /registerQaProofTool\(editor,/);
    const tools = read(inventory);
    assert.match(tools, /Built-in plugin tools \(10\)/);
    assert.match(tools, /`oc_qa_proof`[^\n]*director and independent reviewer/i);
    assert.match(tools, /\| `oc-inkscape` \| 17 \|/);
    const rootReadme = read("../../README.md");
    const rootReadmeTr = read("../../README.tr.md");
    for (const doc of [rootReadme, rootReadmeTr]) {
      assert.match(doc, /\| `oc-inkscape` \| 17 \|/);
      assert.ok(doc.includes("`oc_qa_proof`"));
    }
  });
});

describe("tool craft must follow the actual job", () => {
  it("makes the default creation loops conditional and protects the existing master", () => {
    for (const tool of ["gimp", "inkscape", "krita"]) {
      const doc = read(`../../mcps/oc-${tool}/skills/oc-${tool}-core/SKILL.md`);
      assert.match(doc, /Mechanical edits do not restart the full design loop/);
      assert.match(doc, /native preview|rendered preview/i);
      assert.match(doc, /concrete defect/);
    }
  });

  it("treats painted proof views as diagnostic choices, not a seven-render quota", () => {
    const craft = read("../../mcps/oc-krita/skills/oc-krita-illustration-painting/references/character-lighting-brush-craft.md");
    assert.doesNotMatch(craft, /Snapshot at every gate|three `previewMode` renders/);
    assert.match(craft, /Select the proof view that answers the current risk/);
    assert.match(read("prompts/art-director.md"), /native preset strokes are disabled by default/);
  });
});
