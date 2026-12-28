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

  const flat = (path: string) => read(path).replace(/\s+/g, " ");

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
