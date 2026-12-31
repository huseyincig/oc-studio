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

    const motion = flat("prompts/motion-designer.md");
    expect(motion).toContain("`oc-motion-video-production`");
    expect(motion).toContain("load `hyperframes` (not just `hyperframes-registry`)");
    expect(motion).toContain("grading/mixing references");
    expect(motion).not.toContain("do not load `media-use`");
    const director = flat("prompts/creative-director.md");
    expect(director).toContain("`oc-motion-video-production`");
    expect(director).not.toContain("load `hyperframes`");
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

  const between = (path: string, from: string, to: string) =>
    flat(path).split(from)[1]?.split(to)[0] ?? "";
  const LAB = "skills/oc-creative-lab/SKILL.md";
  const TEMPLATES = "skills/oc-creative-lab/references/council-templates.md";
  const IDEATION = "skills/oc-creative-ideation/SKILL.md";

  it("uses Enhance only to keep the core, and runs open exploration unanchored", () => {
    const mode = between(LAB, "## 1. Choose the mode", "## 2.");
    expect(mode).toContain("Use Enhance only when the user wants to keep the existing core");
    expect(mode).toMatch(/independent or open exploration, or question that core, run a Fast or Full Council/);
    expect(mode).toMatch(/without the prior draft, its examples, or its paths \(including `storyboard\.md`/);
    expect(mode).toContain('"not a favourite" does not remove anchoring');
    expect(mode).not.toContain("fresh angle");
  });

  it("keeps the task-specific invariant optional and free of waiver boilerplate", () => {
    const gates = between(LAB, "## 2. One shared brief", "## 3.");
    expect(gates).toMatch(/Task-Specific Invariant.*omit when there is none/);
    expect(gates).toMatch(/one yes\/no test that applies to every element, including harder tiers and upgrades/);
    expect(gates).toContain("Do not turn your own taste into a gate");
    for (const path of [LAB, TEMPLATES, "skills/oc-creative-critique/SKILL.md"]) {
      expect(flat(path), path).toContain("Task-Specific Invariant");
      expect(flat(path), path).not.toMatch(/Negation Gates|waived:/);
    }
  });

  it("treats seat samples as illustrative and the approved storyboard as the spec", () => {
    for (const path of [LAB, IDEATION, TEMPLATES]) {
      expect(flat(path), path).toContain("illustrative unless the user supplied or approved them");
      expect(flat(path), path).toContain("approved storyboard is the spec");
    }
    const brief = between(TEMPLATES, "## 1.", "## 2.");
    expect(brief).not.toContain("Illustrative examples");
    expect(brief).toContain("Do not read concepts.md, storyboard.md, earlier drafts, prior deliverables");
  });

  it("records one Gate check line and leaves the rules to the Creative Lab skill", () => {
    const synthesis = between(LAB, "## 7. Synthesis", "**Pause for user selection");
    const check = synthesis.split("Write `projects/")[0]!;
    expect(check).toContain("before writing `concepts.md` or presenting");
    expect(check).toContain("`Gate check: <removed or replaced element and reason | no failures>`");
    expect(between(TEMPLATES, "## 3.", "## 4.")).toContain("Gate check:");
    expect(flat(LAB) + flat(TEMPLATES)).not.toContain("Gate Audit");

    const director = flat("prompts/creative-director.md");
    expect(director).toContain("reload it before synthesis");
    expect(director).toMatch(/OpenCode Browse \(`browse` MCP\); see `oc-social-growth-research`/);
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
    expect(section).toContain("re-inspect each changed still or page in full");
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
    // The skill owns the blocker list; the prompt points to it.
    expect(prompt).toContain("`oc-brand-guardian-qa` §3");
    expect(prompt).toContain("Craft/Meaning Blocker");
    expect(prompt).toMatch(/brief requirement.*visible evidence/i);
    expect(prompt).toMatch(/never block.*deliberate minimalism/i);
    for (const text of [skill]) {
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
    expect(flat("prompts/creative-director.md")).toMatch(/goal before tool/i);
    expect(flat("prompts/creative-director.md")).toMatch(/no sector implies/i);
    expect(flat("prompts/creative-director.md")).toMatch(/verbatim/i);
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

  it("offers a non-hierarchical visual approach repertoire with craft questions", () => {
    const skill = flat("skills/oc-art-direction-design/SKILL.md");
    const section = skill.split("## Art Direction Decision (before picking a tool)")[1]?.split("## 1.")[0] ?? "";
    expect(section).toContain("in no order of preference; combine or depart from them");
    for (const approach of [
      "Photo-led / cinematic", "Original illustration / character-led", "Typography-led / minimalist",
      "Editorial / collage / photo + illustration hybrid", "Retro / vintage / geometric / abstract",
      "Data visualization", "2.5D / layered",
    ]) expect(section).toContain(`**${approach}**`);
    expect(section).toContain("**Approach -> local tool route**");
    for (const route of ["oc-pixabay-stock", "oc-local-image-prep"]) expect(section).toContain(route);
    expect(section).not.toContain("Default medium");

    const craft = skill.split("**Visual Craft Check:**")[1]?.split("## Quality checklist")[0] ?? "";
    for (const topic of [
      /focal point, framing, and scale/i, /typograph.*character/i, /grade/i, /negative space, depth, light, and texture/i,
      /photo and graphic/i, /brand identity.*no other text/i, /thumbnail/i,
    ]) expect(craft).toMatch(topic);
  });

  it("never locks carousels or simple charts to one tool", () => {
    expect(flat("skills/oc-art-direction-design/SKILL.md")).not.toMatch(/Inkscape for [^;]*carousel/);
    const production = flat("skills/oc-art-direction-design/references/carousel-design-recipes.md")
      .split("## 5. Production")[1] ?? "";
    for (const path of ["oc-inkscape", "Photo-led", "GIMP", "Illustrated", "Krita", "Mixed"]) {
      expect(production).toContain(path);
    }
    expect(production).toContain("none is the default");
    expect(production).not.toMatch(/\bfall[- ]?back\b/i);
    const guide = flat("skills/oc-art-direction-design/references/infographic-design-guide.md");
    expect(guide).toContain("after choosing the data topology");
    expect(guide).toMatch(/simple bar or line chart is valid/);
  });

  it("scopes delegated skills past completed research while keeping applied craft eligible", () => {
    const sentences = flat("prompts/creative-director.md").split(/(?<=\.) (?=[A-Z])/);
    const completed = sentences.find((s) => s.includes("`skills[]`") && /research already|completed research/i.test(s));
    expect(completed).toMatch(/\b(do not|never) forward\b.*\bskill\b.*\bsolely\b.*\bresearch\b/i);
    expect(completed).toContain("research/*.md");
    const craft = sentences.find((s) => s.includes("`SOCIAL`"));
    expect(craft).toMatch(/craft/i);
    expect(craft).toMatch(/\b(stay|remain|are) eligible\b/i);
  });

  it("ranks the user's request above producer choices and groups QA in four dimensions", () => {
    const skill = flat("skills/oc-brand-guardian-qa/SKILL.md");
    const baseline = skill.split("## 1. Establish the reference baseline")[1]?.split("## 2.")[0] ?? "";
    expect(baseline).toMatch(/user's verbatim request > genuinely user-approved changes > producer choices/i);
    expect(baseline).toMatch(/never user approval/);
    expect(baseline).toMatch(/never downgrade.*blocker to note/i);

    const inspect = skill.split("## 2. Inspect each asset")[1]?.split("## 3.")[0] ?? "";
    for (const dimension of [
      "**Technical:** checks 5, 6, 7, 10, 12", "**Fidelity:** checks 1, 9, 11",
      "**Craft:** checks 3, 4", "**Impact:** checks 2, 8",
    ]) expect(inspect).toContain(dimension);
    expect(inspect).toMatch(/subject, product, count, and action checks belong to \*\*Fidelity\*\*/);
    expect(inspect).toMatch(/broken anatomy and a crude substitute hero belong to \*\*Craft\*\*/);
    expect(inspect).toMatch(
      /`checks\.visual` is `"not_run"`, mark every visually dependent part of any dimension as `unverified`/,
    );
    expect(inspect).toMatch(/visual Fidelity product\/count checks, visual Technical checks, Craft, and Impact/);
    expect(inspect).toMatch(/missing brand identity.*Impact.*no other text/i);

    expect(skill).not.toContain("food, floral, product, or service hero");
    expect(skill).toContain("replacing the hero subject the brief demands");
    expect(skill).not.toContain("when time allows");
    expect(skill).toMatch(/Fix before delivery, or record an explicit justification/);

    const table = flat("skills/oc-brand-guardian-qa/references/craft-blockers.md");
    const allowed = table.split("Not a blocker for any output type:")[1] ?? "";
    expect(allowed).toMatch(/purposeful large icon/);
    expect(allowed).toMatch(/stylized or boutique illustration/);
    expect(allowed).toMatch(/single-line minimalist copy/);
  });

  it("keeps goal-before-tool balance across the other studio skills", () => {
    const direction = flat("skills/oc-creative-direction/SKILL.md");
    expect(direction.split("## 1. Frame the objective")[1]?.split("## 2.")[0]).toMatch(/goal before tool/i);
    expect(direction).toContain("(references/adaptive-production-routes.md)");
    const routes = read("skills/oc-creative-direction/references/adaptive-production-routes.md").split("\n");
    for (const intent of ["Social carousel", "Single ad / poster"]) {
      const rule = routes.find((line) => line.startsWith(`${intent}:`)) ?? "";
      expect(rule, intent).toMatch(/tool follows the chosen approach/);
    }
    const brief = flat("skills/oc-brand-strategy-research/SKILL.md")
      .split("## 5. Write the creative brief")[1]?.split("## 6.")[0] ?? "";
    expect(brief).toMatch(/user's verbatim request/);
    expect(brief).toMatch(/explicitly as recommendations/);
    const motion = flat("skills/oc-motion-video-production/SKILL.md")
      .split("## 3. Motion discipline")[1]?.split("## 4.")[0] ?? "";
    expect(motion).toMatch(/hard cut, fixed camera, sparse sound, or intentional silence/);
    const copy = flat("skills/oc-advertising-copywriting/SKILL.md");
    expect(copy.split("## 3. Build the message structure")[1]?.split("## 4.")[0]).toMatch(/one sharp line can be complete/);
    expect(copy.split("## Quality checklist")[1]).toMatch(/CTA when the brief or goal needs/);
    expect(flat("skills/oc-creative-lab/SKILL.md")).toContain("mechanism comes before medium");
  });

  it("routes hybrid, collage, and layered stills to one final-layout owner", () => {
    const routes = flat("skills/oc-art-direction-design/SKILL.md")
      .split("**Approach -> local tool route**")[1]?.split("## 1.")[0] ?? "";
    expect(routes).toMatch(
      /Hybrid, collage, or layered stills: prepare layers in GIMP or Krita, then give one tool final layout and export/,
    );
  });

  it("self-checks video against the brief instead of a fixed proof and CTA formula", () => {
    const skill = flat("skills/oc-motion-video-production/SKILL.md");
    const verify = skill.split("## 7. Verify the export")[1]?.split("## 8.")[0] ?? "";
    expect(verify).toContain("Every element the brief or beat sheet calls for");
    expect(verify).not.toContain("proof, and closing CTA all appear");
    const checklist = skill.split("## Quality checklist")[1] ?? "";
    expect(checklist).toMatch(/When the brief calls for them.*establish -> kinetic callout.*CTA/);
    expect(checklist).not.toContain("with a clear closing action");
  });

  it("keeps the balanced skills and references role-agnostic", () => {
    // `oc-brand-guardian-qa` is a skill ID; Creative Lab must name its seat agent in the delegation call.
    const role = /(?<!oc-)\b(creative-director|brand-strategist|copywriter|art-director|motion-designer|brand-guardian)\b/;
    for (const path of [
      "oc-art-direction-design/SKILL.md", "oc-art-direction-design/references/carousel-design-recipes.md",
      "oc-art-direction-design/references/infographic-design-guide.md", "oc-brand-guardian-qa/SKILL.md",
      "oc-brand-guardian-qa/references/craft-blockers.md", "oc-creative-direction/SKILL.md",
      "oc-brand-strategy-research/SKILL.md", "oc-motion-video-production/SKILL.md",
      "oc-advertising-copywriting/SKILL.md", "oc-creative-lab/SKILL.md",
      "oc-advertising-copywriting/references/editorial-writing-craft.md",
      "oc-advertising-copywriting/references/video-and-animation-script-craft.md",
      "oc-brand-strategy-research/references/editorial-and-reference-research.md",
      "oc-creative-direction/references/adaptive-production-routes.md",
      "oc-creative-direction/references/editorial-direction.md",
      "oc-motion-video-production/references/editorial-shot-and-animation-craft.md",
      "oc-scene-analysis/references/source-footage-editorial-mining.md",
      "oc-social-growth-research/references/content-intelligence.md",
      "oc-voiceover-captions/SKILL.md",
      "oc-voiceover-captions/references/seslen-turkish-direction.md",
      "oc-voiceover-captions/references/piper-multilingual-direction.md",
    ]) {
      const text = read(`skills/${path}`);
      expect(text, path).not.toMatch(role);
      expect(text, path).not.toMatch(/\b(Creative Director|Brand Strategist|Art Director|Motion Designer|Brand Guardian)\b/);
      if (path !== "oc-creative-lab/SKILL.md") expect(text, path).not.toContain("creative-lab-seat");
    }
  });

  it("resolves every relative references link in the agency skills", () => {
    const skills = (readdirSync(resolve(PACKAGE_ROOT, "skills"), { withFileTypes: true }))
      .filter((entry) => entry.isDirectory())
      .map((entry) => entry.name);
    expect(skills).toHaveLength(14);
    const links = skills.flatMap((skill) =>
      [...read(`skills/${skill}/SKILL.md`).matchAll(/\]\((references\/[^)#\s]+\.md)(?:#[^)]*)?\)/g)]
        .map((match) => `skills/${skill}/${match[1]}`),
    );
    expect(links.length).toBeGreaterThan(0);
    expect(links.filter((path) => !existsSync(resolve(PACKAGE_ROOT, path)))).toEqual([]);
  });

  it("keeps both review anchors in the guardian prompt", () => {
    const prompt = flat("prompts/brand-guardian.md");
    expect(prompt.split("2. Verify glyph coverage")).toHaveLength(2);
    expect(prompt.split("3. Check copy")).toHaveLength(2);
    expect(prompt.indexOf("3. Check copy")).toBeGreaterThan(prompt.indexOf("2. Verify glyph coverage"));
  });

  it("names missing meaning in the severity owner and audible evidence in the guardian prompt", () => {
    const severity = between("prompts/brand-guardian.md", "6. Classify each finding", "7. Return a concise review");
    expect(flat("skills/oc-brand-guardian-qa/SKILL.md")).toMatch(/essential content, narrative context.*is missing/);
    expect(severity).toMatch(/visible evidence, or audible evidence/);
  });

  it("lets audio-only work pass without listening but never claims it was heard", () => {
    const section = between(
      "skills/oc-brand-guardian-qa/SKILL.md", "### Audio-only delivery checks", "### Video and motion",
    );
    const prompt = flat("prompts/brand-guardian.md");
    for (const text of [section, prompt]) {
      expect(text).toContain('`visual: "not_applicable"`');
      expect(text).toContain("`Listening check: NOT_RUN`");
      expect(text).toMatch(/never (present|proof).*technical or transcript|technical or transcript.*never/i);
      expect(text).toMatch(/block audio-only approval only on observed defects or when the brief explicitly requires human.{0,3}listening sign-off/i);
    }
    expect(section).toMatch(/may support a `pass` only with an explicit `Listening check: NOT_RUN` note/);
    expect(section).not.toContain("unverified listening prevents approval");
  });

  it("keeps a promotional copy default beside the editorial forms", () => {
    expect(flat("prompts/copywriter.md")).toContain("For promotional work, default to hook, benefit, proof, one CTA.");
  });

  it("limits the multiple-hooks condition to the hook rule in the copywriter prompt", () => {
    const sentences = flat("prompts/copywriter.md").split(/(?<=\.) (?=[A-Z])/);
    const conditional = sentences.find((s) => s.includes("When using multiple promotional hooks"))!;
    const always = sentences.find((s) => s.includes("AI-slop cleanup"))!;
    expect(conditional).toContain("distinct visual/spoken/punch hooks");
    expect(always).not.toBe(conditional);
    expect(always).toContain("`oc-social-growth-research`");
    expect(always).toMatch(/always apply.{0,20}where relevant/i);
    for (const rule of [
      "DE/TR/EN AI-slop cleanup", "UTF-8 diacritics", "`Sie`/`du` or `siz`/`sen` register",
      "content-sized carousels", "YouTube title + thumbnail pairing",
    ]) {
      expect(always).toContain(rule);
      expect(conditional).not.toContain(rule);
    }
  });

  it("points the general unverified-check blocker to the audio-only exception", () => {
    const exception = "(unavailable audio-only playback follows **Audio-only delivery checks**";
    const skill = between(
      "skills/oc-brand-guardian-qa/SKILL.md", "**No custom measurement scripts", "### Static",
    );
    expect(skill).toContain(`an essential unverified check blocks approval ${exception}`);
    expect(flat("prompts/brand-guardian.md")).toContain(`essential unverified checks block approval ${exception}`);
  });

  it("exempts Enhance replacement excerpts from the Idea Card length limit", () => {
    for (const path of [IDEATION, TEMPLATES]) {
      expect(flat(path), path).toMatch(/literal replacement excerpt.{0,60}(exempt from|outside) the `?50-250 words/i);
    }
  });

  it("names scene analysis once per source-mining sentence", () => {
    const step = between(
      "skills/oc-social-growth-research/SKILL.md", "**Select self-contained clips:**", "4. **Reframe",
    );
    expect(step.split(". ")[0]!.match(/oc-scene-analysis/g)).toHaveLength(1);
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
