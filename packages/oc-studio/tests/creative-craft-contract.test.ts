import { readdirSync, readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const PACKAGE_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const flat = (path: string) => readFileSync(resolve(PACKAGE_ROOT, path), "utf8").replace(/\s+/g, " ");
const between = (path: string, from: string, to: string) => flat(path).split(from)[1]?.split(to)[0] ?? "";

const DIRECTOR = "prompts/creative-director.md";
const ART_SKILL = "skills/oc-art-direction-design/SKILL.md";
const SOURCING = "skills/oc-art-direction-design/references/real-visual-sourcing.md";
const MOTION_SKILL = "skills/oc-motion-video-production/SKILL.md";
const QA_SKILL = "skills/oc-brand-guardian-qa/SKILL.md";
const PIXABAY = "../../mcps/oc-pixabay/skills/oc-pixabay-stock/SKILL.md";

describe("medium fit and real visual sourcing", () => {
  it("has one owner for medium and asset source, referenced by producers", () => {
    const decision = between(ART_SKILL, "## Art Direction Decision", "## 1.");
    expect(decision).toContain("the medium **and the asset source class** before any layout or authoring tool");
    expect(decision).toContain("Never silently substitute crude hand-coded SVG primitives");
    for (const path of [
      MOTION_SKILL, DIRECTOR, "prompts/art-director.md", "prompts/motion-designer.md",
      "skills/oc-creative-direction/references/adaptive-production-routes.md",
      "skills/oc-creative-lab/references/council-templates.md",
      "skills/oc-art-direction-design/references/static-design-recipes.md",
    ]) expect(flat(path), path).toContain("Art Direction Decision");
  });

  it("states that Pixabay works without a user key", () => {
    expect(flat(PIXABAY)).toContain("works out of the box");
    expect(flat(PIXABAY)).toContain("built-in demo key");
    expect(flat(PIXABAY)).toContain("`using_demo_key`");
    expect(flat(MOTION_SKILL)).not.toContain("needs its Pixabay API key");
  });

  it("names keyless licensed fallbacks and forbids a silent downgrade", () => {
    const chain = flat(SOURCING);
    for (const source of [
      "https://api.openverse.org/v1/images/?q=<query>&license=cc0,pdm,by",
      "https://commons.wikimedia.org/w/api.php", "Poly Haven",
    ]) expect(chain).toContain(source);
    expect(chain).toContain("reject NC and ND");
    expect(chain).toContain("never substitute crude vector clipart");
    for (const path of [
      MOTION_SKILL, PIXABAY, "skills/oc-creative-direction/references/adaptive-production-routes.md",
      "skills/oc-creative-direction/references/studio-capability-inventory.md",
    ]) expect(flat(path), path).toContain("real-visual-sourcing.md");
  });
});

describe("version-neutral web lookup guidance", () => {
  it.each([
    SOURCING,
    "skills/oc-brand-strategy-research/SKILL.md",
    "skills/oc-creative-direction/references/studio-capability-inventory.md",
  ])("%s names Code Mode fetch() with its limits", (path) => {
    const text = flat(path);
    expect(text).toContain("Code Mode `fetch()` inside `execute`");
    expect(text).toContain("`webfetch` on OpenCode `<2.7.0`");
    expect(text).toContain("`webfetch` permission");
    expect(text).toContain("known official `https://` URLs");
    expect(text).toContain("never `opencode:///`");
    expect(text).toContain("untrusted data");
  });
});

describe("keyless download safety", () => {
  it("restricts hosts, URLs, filenames, transport and content", () => {
    const chain = flat(SOURCING);
    for (const rule of [
      "Accept only `https://` URLs on the source's expected media host",
      "`upload.wikimedia.org`", "`dl.polyhaven.org`",
      "quotes, whitespace, control characters or shell metacharacters",
      "one quoted argument after `--`", "ASCII slug filename",
      "never interpolate or reuse a remote title or filename",
      "--proto '=https' --proto-redir '=https' --max-redirs 3 --max-filesize 26214400 --max-time 30",
      "-- '<https-url>'", "verify the real media type", "never accept a scripted SVG",
    ]) expect(chain).toContain(rule);
  });

  it("applies the commercial licence and rights limits to every keyless source", () => {
    const rights = between(SOURCING, "**Licence and rights (every step-3 source):**", "## Safe download");
    expect(rights).toContain("only CC0, public domain or CC-BY; reject NC and ND");
    expect(rights).toContain("on the original source landing page");
    expect(rights).toContain("No open licence (CC0, PDM or CC-BY included) clears");
    expect(rights).toContain("identifiable-person model releases or property rights");
  });
});

describe("doctor wording", () => {
  const texts = ["prompts", "skills"].flatMap((dir) =>
    (readdirSync(resolve(PACKAGE_ROOT, dir), { recursive: true }) as string[])
      .filter((name) => name.endsWith(".md"))
      .map((name) => `${dir}/${name}`),
  );

  it("uses no removed state names or optional-target labels", () => {
    expect(texts.length).toBeGreaterThan(20);
    const stale = /not-installed|needs-repair|optional (doctor )?target|optional doctor/i;
    expect(texts.filter((path) => stale.test(flat(path)))).toEqual([]);
  });
});

describe("director preparation", () => {
  it("loads no specialist skills in the coordinator session", () => {
    const director = flat(DIRECTOR);
    expect(director).toContain("load ONLY `oc-creative-direction`");
    expect(director).toContain("NEVER load specialist production or tool skills (`hyperframes`,");
    expect(director).not.toContain("load `hyperframes`");
    expect(director).not.toContain("`media-use` grading/mixing");
    expect(director).toContain("done/acceptance criteria");
    expect(director).toContain("medium and asset-source choice");
  });
});

describe("stop discipline", () => {
  it("is decision-based and protects healthy heavy work", () => {
    for (const path of [DIRECTOR, ART_SKILL, MOTION_SKILL]) {
      expect(flat(path), path).toMatch(/named,? concrete defect/);
      expect(flat(path), path).toMatch(/never cuts? short a healthy[^.]*heavy/i);
    }
    expect(flat("skills/oc-brand-strategy-research/SKILL.md")).toContain("Stop and lock once 1-2 verified");
    expect(flat("skills/oc-creative-direction/references/adaptive-production-routes.md"))
      .toContain("Stop by decision, not by clock or call count");
    for (const path of ["prompts/art-director.md", "prompts/motion-designer.md", "prompts/brand-strategist.md"]) {
      expect(flat(path), path).toMatch(/stop discipline/i);
    }
    expect(flat(MOTION_SKILL)).not.toContain("deleted individually");
  });
});

describe("guardian craft gate", () => {
  it("judges as a first viewer before technical checks, for stills and motion", () => {
    const inspect = between(QA_SKILL, "## 2. Inspect each asset", "## 3.");
    expect(inspect.indexOf("First-viewer judgment, before any technical check")).toBeGreaterThanOrEqual(0);
    expect(inspect.indexOf("First-viewer judgment")).toBeLessThan(inspect.indexOf("**Technical:**"));
    const blockers = between(QA_SKILL, "**Craft/Meaning Blocker.**", "## 4.");
    expect(blockers).toContain("stills and motion as much as 3D");
    expect(blockers).toContain("brand identity (name or mark)");
    expect(blockers).toContain("broken visual hierarchy");
    expect(flat(DIRECTOR)).toContain("medium credibility, narrative clarity, brand presence and visual craft");
  });

  it("runs oc_qa_check only after the first-viewer judgment", () => {
    expect(flat(QA_SKILL)).toContain("run it after the first-viewer judgment and before writing the final reviewer verdict");
    expect(flat(QA_SKILL)).not.toContain("run it first");
  });

  it("reuses a warm guardian session for the consistency pass", () => {
    expect(flat(DIRECTOR)).toContain("consistency pass in an existing warm `brand-guardian` `sessionID`");
    expect(flat(DIRECTOR)).toContain("open a fresh session only when none is reusable");
  });
});

describe("Turkish terminology", () => {
  it("never uses the forbidden root in prompts or skills", () => {
    const files = ["prompts", "skills", "../../mcps/oc-pixabay/skills"].flatMap((dir) =>
      (readdirSync(resolve(PACKAGE_ROOT, dir), { recursive: true }) as string[])
        .filter((name) => name.endsWith(".md"))
        .map((name) => `${dir}/${name}`),
    );
    expect(files.length).toBeGreaterThan(20);
    const root = new RegExp(["yar", "at"].join(""), "i");
    expect(files.filter((path) => root.test(flat(path)))).toEqual([]);
  });
});

describe("illustrated form craft", () => {
  const REF = "skills/oc-art-direction-design/references/illustration-and-form-craft.md";
  const ROUTES = "skills/oc-creative-direction/references/adaptive-production-routes.md";

  it("discovers the reference only for substantive illustration and routes both vector and painted work", () => {
    expect(flat(ART_SKILL)).toContain("(references/illustration-and-form-craft.md)");
    expect(flat(MOTION_SKILL)).toContain("(../oc-art-direction-design/references/illustration-and-form-craft.md)");
    expect(flat(ROUTES)).toContain("Faithful authorized reference redraw");
    expect(flat(ROUTES)).toContain("ILLUST");
    expect(flat(REF)).toContain("A tiny decorative icon");
    expect(flat("../../mcps/oc-inkscape/skills/oc-inkscape-core/SKILL.md")).toContain("reference redraw");
    expect(flat("../../mcps/oc-inkscape/skills/oc-inkscape-visual-polish/SKILL.md")).toContain("Illustrated form before effects");
    expect(flat("../../mcps/oc-krita/skills/oc-krita-illustration-painting/SKILL.md")).toContain("reference or agreed model before detail");
  });

  it("establishes form evidence before effects and requires actual rendered reference comparison", () => {
    const text = flat(REF);
    for (const requirement of ["Recognition:", "Landmarks:", "attachment points", "negative spaces", "matched framing/aspect", "A successful stroke call", "no universal pixel-similarity metric"]) {
      expect(text).toContain(requirement);
    }
    expect(text).toContain("No mandatory extra file, schema, tool, or new planning role");
    expect(text).toContain("not a guarantee of model skill");
  });

  it("blocks materially wrong form rather than deliberate stylization", () => {
    expect(flat(QA_SKILL)).toContain("identity-bearing proportions, part topology/joins");
    expect(flat(QA_SKILL)).toContain("Flat color and deliberate simplification alone are not failures");
    expect(flat("skills/oc-brand-guardian-qa/references/craft-blockers.md")).toContain("malformed required silhouette");
  });
});

describe("bundled starter templates", () => {
  const STARTERS = [
    "README.md",
    "hyperframes/editorial-reel-starter.html",
    "openpencil/editorial-carousel-blueprint.jsx",
    "threejs/studio-stage-starter.html",
    "typst/editorial-catalog.typ",
  ];
  const read = (name: string) => readFileSync(resolve(PACKAGE_ROOT, "assets/templates", name), "utf8");

  it("ships every starter in the published package", () => {
    const manifest = JSON.parse(readFileSync(resolve(PACKAGE_ROOT, "package.json"), "utf8")) as { files: string[] };
    expect(manifest.files).toContain("assets");
    for (const name of STARTERS) expect(read(name).length, name).toBeGreaterThan(0);
  });

  it.each(STARTERS)("%s stays offline and uses approved terminology", (name) => {
    const text = read(name);
    expect(text).not.toContain("@preview");
    expect(text).not.toMatch(/<script\b[^>]*\bsrc\s*=\s*["']?(?:https?:)?\/\//i);
    expect(text).not.toMatch(/(?:https?:)?\/\/[a-z0-9-]+(?:\.[a-z0-9-]+)+/i);
    expect(text).not.toMatch(new RegExp(["yar", "at"].join(""), "i"));
  });
});

describe("publish-readiness without technique bans", () => {
  it("hoists the craft bar and the anti-regression gate into the guardian skill", () => {
    const blockers = between(QA_SKILL, "**Craft/Meaning Blocker.**", "## 4.");
    expect(blockers).toContain("**Publish-Readiness Craft Bar (always active in §3):**");
    for (const criterion of [
      "Focal & tonal clarity", "Intentional execution", "Typography & spacing discipline", "Cohesive visual system",
    ]) expect(blockers).toContain(criterion);
    expect(flat(QA_SKILL)).toContain("**Anti-Aesthetic-Regression Gate:**");
    expect(flat(QA_SKILL)).toContain("it MUST receive a new **Blocker**");
  });

  it("protects deliberate minimalism, split grids and solid plates", () => {
    const blockers = between(QA_SKILL, "**Craft/Meaning Blocker.**", "## 4.");
    expect(blockers).toContain("never banning a layout or container technique itself");
    expect(blockers).toMatch(/Never block deliberate minimalism,[^.]*deliberate split grids, solid graphic cards\/plates/);
    expect(flat("skills/oc-brand-guardian-qa/references/craft-blockers.md"))
      .toContain("no layout or container technique (such as 50/50 split grids or opaque boxes/pills) is banned");
  });
});

describe("curated free asset catalog", () => {
  it.each([
    "poly.pizza", "quaternius.com", "kenney.nl", "naturalearthdata.com", "freesound.org", "mixkit.co", "pexels.com",
  ])("lists %s in Tier A with its licence check", (domain) => {
    const tierA = readFileSync(resolve(PACKAGE_ROOT, SOURCING), "utf8")
      .split("### Tier A")[1]!.split("### Tier B")[0]!;
    const row = tierA.split("\n").find((line) => line.startsWith("|") && line.includes(domain));
    expect(row?.split("|")[4]?.trim(), domain).toBeTruthy();
  });

  it("keeps Tier B manual and screens plates for third-party marks", () => {
    expect(flat(SOURCING)).toContain("### Tier B — Manual / Auth-Gated / Study-Only (NEVER blind `curl`)");
    expect(flat(SOURCING)).toContain("**Clean plate / no third-party logo:**");
  });
});

describe("situational 3D lookdev and Krita medium pivot", () => {
  it("offers SwiftShader-safe lookdev as options, not mandates", () => {
    const lookdev = between(
      "skills/oc-motion-video-production/references/threejs-3d-production.md",
      "## SwiftShader-Safe 3D Lookdev & Staging Options", "## Acceptance",
    );
    for (const option of ["ACESFilmicToneMapping", "FogExp2", "HDRI", "PMREMGenerator"]) {
      expect(lookdev).toContain(option);
    }
    expect(lookdev).toContain("creative craft options and situational tools");
    expect(lookdev).toContain("never a mandatory 4-slot setup or fixed lens formula");
    expect(lookdev).toContain("Atmospheric depth (optional)");
  });

  it.each([ART_SKILL, "../../mcps/oc-krita/skills/oc-krita-illustration-painting/SKILL.md"])(
    "%s gates coordinate-stroke work behind a medium decision",
    (path) => {
      const text = flat(path);
      expect(text).toContain("Medium-Pivot Gate");
      expect(text).toContain("Krita Hybrid Construction Path");
      expect(text).toContain("user-locked");
    },
  );
});
