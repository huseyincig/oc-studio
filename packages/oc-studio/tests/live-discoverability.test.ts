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

  it("keeps the upstream local-vs-paid policy in one skill that the role prompts point to", () => {
    const skill = read("skills/oc-motion-video-production/SKILL.md");
    expect(skill.match(/^### Upstream skills: local reading vs paid workflows$/gm)).toHaveLength(1);
    expect(skill).not.toContain("**Upstream HyperFrames core skills:**");
    expect(skill).not.toContain("**Local-only and zero-telemetry guard:**");
    const section = skill.split("### Upstream skills: local reading vs paid workflows")[1]!.split("\n## ")[0]!;
    // Header, separator, and six need -> reference rows.
    expect(section.split("\n").filter((line) => line.startsWith("|"))).toHaveLength(8);
    const policy = section.replace(/\s+/g, " ");
    for (const reference of [
      "references/{look,film,motion,story,review}.md",
      "references/captions.md",
      "references/types/{character,data,vertical}.md",
      "references/{grading,media-treatment-recipes,media-treatments,mixing}.md",
      "references/{effects,captions,presets,delivery}.md",
    ]) expect(policy).toContain(reference);
    for (const excluded of [
      "style-sampling", "reverse-any-video", "HeyGen", "media-use generate", "hyperframes events",
      "hyperframes feedback", "hyperframes auth login", "--quality best", "snapshot --describe",
    ]) expect(policy).toContain(excluded);
    expect(policy).toContain("never cloud or billing approval");

    for (const path of ["prompts/creative-director.md", "prompts/motion-designer.md"]) {
      const prompt = flat(path);
      expect(prompt, path).toContain("`oc-motion-video-production`");
      expect(prompt, path).toContain("load `hyperframes` (not just `hyperframes-registry`)");
      expect(prompt, path).toContain("`media-use` grading/mixing references");
      expect(prompt, path).not.toContain("do not load `media-use`");
    }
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

  const flat = (path: string) => read(path).replace(/\s+/g, " ");

  it("defines the five Creative Lab modes and their handoff rules", () => {
    const skill = flat("skills/oc-creative-lab/SKILL.md");
    for (const mode of ["Skip", "Enhance", "Review", "Fast Council (1 round)", "Full Council (max 2 rounds)"]) {
      expect(skill).toContain(`**${mode}:**`);
    }
    expect(read("skills/oc-creative-lab/SKILL.md").split(/\r?\n/).length).toBeLessThanOrEqual(200);
    expect(skill).toContain("never as a favourite idea");
    expect(skill).toContain("At most 1 Review per artifact unless materially revised");
    expect(skill).toContain("Seats cannot read `concepts.md` in either round");
    expect(skill).toContain("exactly one project path (`projects/YYYY-MM-DD-slug/...`)");
    expect(skill).toContain("A Review never restamps `concepts.md`");
    expect(skill).toContain("only when the core concept itself changes");
    expect(skill).toContain("`Keep / Change / Why / Local route & cost / Proof`");
    expect(skill).toContain("Review still runs on the session model");
    expect(skill).toContain("never tied to a fixed model");
    expect(skill).not.toContain("skipped for already-concrete");
  });

  it("carries supplied-draft deltas through the seat skills without new schema", () => {
    const ideation = flat("skills/oc-creative-ideation/SKILL.md");
    expect(ideation).toContain("**Supplied draft:**");
    expect(ideation).toContain("preserve verified facts, brand constants, and what already works");
    expect(ideation).toContain("feasible recovery route");
    expect(ideation).toContain("`Keep / Change / Why / Local route & cost / Proof`");
    const critique = flat("skills/oc-creative-critique/SKILL.md");
    expect(critique).toContain("`keep | strengthen | replace`");
    expect(critique).toContain("Never invent faults");
    expect(critique).toContain("Never reject without a concrete, feasible alternative");
    expect(critique).toContain("Skip the multi-concept frontier comparison");
    expect(critique).toContain("`Keep / Change / Why / Local route & cost / Proof` delta into the existing `Upgrade idea` field");
  });

  it("reads QA images one per turn and never loops on frame re-extraction", () => {
    const skill = flat("skills/oc-brand-guardian-qa/SKILL.md");
    const still = skill.split("**Bounded still pass:**")[1]!.split("**Anti-slop craft lens")[0]!;
    const video = skill.split("**Batch the frame pass:**")[1]!.split("**Re-check after targeted fixes:**")[0]!;
    for (const section of [still, video]) {
      expect(section).toContain("one image per `Read` turn");
      expect(section).not.toMatch(/read them in parallel/i);
    }
    expect(still).not.toContain("deliverable PNG in parallel");
    expect(still).toContain("non-image reads (`oc_qa_check`, the brief, the source SVG) stay parallel");
    expect(video).toContain("never issue parallel multi-image `Read` calls");
    expect(video).toContain("single labeled contact sheet");
    expect(video).toContain("non-image reads (`oc_qa_check`, `brief.md`, source metadata) stay parallel");
    expect(video).not.toContain("qa-report.json");
    for (const name of ["hook", "caption", "final"]) {
      expect(video).toContain(`-ss <t> -frames:v 1 ${name}.jpg`);
    }
    expect(video).toContain("re-read that same file once on its own or cross-check it against the labeled sheet");
    expect(video).toContain("if still unresolved, mark that check unverified");
    expect(video).toContain("never loop into `frames2`/`frames3`/`frames4` re-extractions");
    const review = flat("prompts/brand-guardian.md").split("2. Verify glyph coverage")[1]!.split("3. Check copy")[0]!;
    expect(review).toContain("Read one image per turn");
  });

  it("bounds static QA to one bounded pass and at most one batched spot-check sheet", () => {
    const skill = flat("skills/oc-brand-guardian-qa/SKILL.md");
    const section = skill.split("### Static, carousel, and infographic checks")[1]!.split("### Video")[0]!;
    expect(section).toContain("**Bounded still pass:**");
    expect(section).toContain("at most one batched command or script");
    expect(section).toContain("at most one combined sheet");
    expect(section).toContain("per-word or per-region micro-crop");
    expect(section).toContain("`qlmanage`");
    expect(section).toContain("already-exported PNG");
    expect(section).toContain("changed regions");
    expect(flat("prompts/brand-guardian.md")).toContain("one bounded pass");
  });

  it("bounds video QA to one batched frame pass without forensic loops or redundant re-checks", () => {
    const skill = flat("skills/oc-brand-guardian-qa/SKILL.md");
    const section = skill.split("### Video and motion delivery checks")[1]!.split("### Modality")[0]!;
    const rule = section.split("**Bounded video pass:**")[1]?.split("**Re-check after targeted fixes:**")[0] ?? "";
    expect(section.indexOf("**Bounded video pass:**")).toBeGreaterThan(section.indexOf("**Batch the frame pass:**"));
    expect(rule).toContain("Pair `oc_qa_check` with one batched frame pass");
    expect(rule).toContain("hook, midpoints, captions, and final frame");
    expect(rule).toContain("never extract frames one-by-one");
    expect(rule).toContain("`identify`/`convert`");
    expect(rule).toContain("`tblend`");
    expect(rule).toContain("multi-frame `tesseract`");
    expect(rule).toContain("HTML/GSAP");
    expect(rule).toContain("Run `hyperframes check` only when");
    expect(rule).toContain("already-verified clean render");
    expect(rule).toContain("extracted from the current deliverable file");
    expect(rule).toContain("full-size stills of hook, captions, and final frame");
    expect(rule).toContain("only missing stills in one batched command");
    expect(rule).toContain("unresolved or `+N more` spans get one further batched, targeted extraction");
    expect(rule).toContain("on the current source");
    expect(rule).toContain("composition breakage");
    expect(rule).toContain("settle the verdict");
    expect(skill).not.toContain("also run `hyperframes check`");
    const prompt = flat("prompts/brand-guardian.md");
    expect(prompt).toContain("bounded video pass");
    expect(prompt).toContain("run `hyperframes check` only when");
    expect(prompt).not.toContain("also run `hyperframes check`");
    expect(prompt).toContain("a defect suggests broken composition (`hyperframes compare`");
    expect(prompt).toContain("explicit user approval. Keep to one bounded video pass");
  });

  it("forbids ad-hoc measurement scripts in still, PDF, and video QA", () => {
    const rule = flat("skills/oc-brand-guardian-qa/SKILL.md")
      .split("**No custom measurement scripts (stills, PDFs, video):**")[1]?.split("### Static")[0] ?? "";
    expect(rule).toContain("Never write iterative or multi-turn ad-hoc Python/PIL/numpy/pypdf/PowerShell");
    expect(rule).toContain("pixel, ink, coordinate, or frame-decoding forensic scripts");
    expect(rule).toContain("only exception is the single batched spot-check in **Bounded still pass**");
    expect(rule).toContain("contrast samples/thumbnails; no follow-up scripts");
    expect(rule).toContain("directly from known source/brand hex values on flat backgrounds");
    expect(rule).toContain("`oc_qa_check`, `ffprobe`, and real-size visual inspection");
    expect(rule).toContain("an essential unverified check blocks approval");
    expect(rule).toContain("never re-extract frames from raw source clips once deliverable frames are inspected");
    expect(rule).toContain("unless one named defect needs a single batched source comparison");

    const guardian = flat("prompts/brand-guardian.md");
    expect(guardian).toContain("No iterative custom QA scripts beyond the one batched spot-check");
    expect(guardian).toContain("essential unverified checks block approval");
    expect(guardian).toContain("full rules: `oc-brand-guardian-qa`");

    const gate = flat("prompts/creative-director.md")
      .split("**Brand Guardian QA gate")[1]!.split("7. Run a final consistency pass")[0]!;
    expect(gate).toContain('`effort: "low"` for simple single-still QA or targeted re-checks');
    expect(gate).toContain(
      "keep `balanced` or higher for video, spoken, multi-asset, or claim/legal-sensitive final reviews",
    );
    expect(gate).toContain("`oc_qa_check` plus visual/brief verification, not custom pixel/coordinate scripts");
  });

  it("routes PDF review through real-size pages and one metadata check", () => {
    const section = flat("skills/oc-brand-guardian-qa/SKILL.md")
      .split("### Static, carousel, and infographic checks")[1]!.split("### Video")[0]!;
    expect(section).toContain("`oc_qa_check` only hashes PDFs (`incomplete` is expected and is not a pass)");
    expect(section).toContain("every page at real size (or exported page PNGs)");
    expect(section).toContain("page size, bleed, and fonts once");
    expect(section).toContain("producer export receipts or existing PDF/Inkscape metadata");
    expect(section).toContain("essential unknowns as unverified (blocking approval)");
  });

  it("asks every reviewer surface for the canonical QA status vocabulary", () => {
    for (const path of ["prompts/creative-director.md", "prompts/brand-guardian.md", "skills/oc-brand-guardian-qa/SKILL.md"]) {
      const text = flat(path);
      expect(text, path).toContain('`"pass" | "fail" | "incomplete"`');
      expect(text, path).toContain("`notes`");
      expect(text, path).not.toMatch(/approved with notes|blocked pending/i);
    }
    for (const path of ["prompts/brand-guardian.md", "skills/oc-brand-guardian-qa/SKILL.md"]) {
      expect(flat(path), path).toContain("`checks`");
      expect(flat(path), path).toContain('`"run" | "not_run" | "not_applicable"`');
    }
    expect(flat("skills/oc-brand-guardian-qa/SKILL.md")).not.toContain("`pass` (boolean), `status`");
  });

  it("blocks concrete craft and meaning failures without blocking deliberate minimalism", () => {
    const prompt = flat("prompts/brand-guardian.md");
    const skill = flat("skills/oc-brand-guardian-qa/SKILL.md");
    const table = flat("skills/oc-brand-guardian-qa/references/craft-blockers.md");
    for (const text of [prompt, skill, table]) {
      expect(text).not.toMatch(/never block alone|score or blocker|not a score or an approval gate|never blocks delivery by itself/i);
    }
    for (const text of [prompt, skill]) {
      expect(text).toContain("Craft/Meaning Blocker");
      expect(text).toMatch(/misidentif/i);
      expect(text).toMatch(/required product, count, or action/i);
      expect(text).toMatch(/broken anatomy/i);
      expect(text).toMatch(/generic (app )?icon/i);
      expect(text).toMatch(/brief requirement.*visible evidence/i);
      expect(text).toMatch(/never block.*deliberate minimalism/i);
    }
    expect(skill).toContain("references/craft-blockers.md");
    expect(skill).toMatch(/path \+ frame\/page \+ observation/);
    expect(skill).toMatch(/triple-patty.*double-burger/);
    expect(skill).toMatch(/flat color.*few elements.*still hold.*personal (aesthetic )?taste/);
    expect(flat("prompts/creative-director.md")).toMatch(/Food\/florist\/product\/service ad, carousel/i);
    expect(flat("prompts/creative-director.md")).toMatch(/never pre-lock.*brief\.md.*icon/i);
    expect(skill).toMatch(/write.*canonical.*qa-report\.json/i);
    for (const type of [
      "Photo / ads", "Carousel / editorial", "Infographic / data", "Logo / print",
      "Illustration / animation", "Motion / editing", "Voiceover / audio", "Revision / delivery",
    ]) expect(table).toContain(`| ${type} |`);
  });

  it("decides the medium before the tool", () => {
    const skill = flat("skills/oc-art-direction-design/SKILL.md");
    const section = skill.split("## Art Direction Decision (before picking a tool)")[1]?.split("## 1.")[0] ?? "";
    expect(section).toContain("What must the viewer recognize or want, and which medium makes that credible?");
    for (const route of [
      "oc-gimp-color-retouch", "oc-gimp-masks-compositing", "oc-gimp-export-critique",
      "oc-krita-concept-art", "oc-krita-illustration-painting", "oc_infographic",
      "oc-inkscape-core", "oc-inkscape-visual-polish", "HyperFrames",
    ]) expect(section).toContain(route);
    expect(section).toContain("never crude hand-coded SVG primitives");
    expect(section).toContain("never a bare unstyled spreadsheet bar chart");
    expect(section).toMatch(/Vector and deliberate minimalism are never banned/);
    expect(flat("prompts/art-director.md")).toContain("Art Direction Decision");
  });

  it("carries actionable production fields in the storyboard handoff", () => {
    const storyboard = read("skills/oc-creative-lab/references/council-templates.md")
      .split("storyboard.md`")[1]!;
    for (const field of [
      "Hero subject", "Primary medium & tool", "Composition / framing",
      "Must-keep mechanism", "Must-avoid craft failure", "Production owner",
    ]) expect(storyboard).toContain(`${field}: <`);
  });

  it("leaves cancelled children stopped and isolates the next unrelated request", () => {
    const prompt = flat("prompts/creative-director.md");
    expect(prompt).toContain("never pass the stopped child's `sessionID` just to tell it to cancel");
    expect(prompt).toContain("drafts untouched");
    expect(prompt).toContain("not delivered");
    expect(prompt).toContain("`projects/YYYY-MM-DD-<new-slug>/`");
  });

  it("reuses the original brand-guardian session when re-running QA on a revision", () => {
    expect(flat("prompts/creative-director.md")).toContain(
      "reuses that deliverable's original `brand-guardian` `sessionID`",
    );
  });
});
