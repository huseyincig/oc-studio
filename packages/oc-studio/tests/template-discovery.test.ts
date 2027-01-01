import { mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, describe, expect, it } from "vitest";
import { createDefaultConfig } from "../src/config.js";
import type { ContextHookEventLike } from "../src/delegation.js";
import { withSharedLibraryHint } from "../src/shared-library-hint.js";
import { discoverTemplates, MAX_TEMPLATES_PER_GROUP, templateHintLine } from "../src/template-discovery.js";

const packageRoot = join(dirname(fileURLToPath(import.meta.url)), "..");
const tempDirs: string[] = [];

afterEach(() => {
  for (const dir of tempDirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

function temp(): string {
  const dir = mkdtempSync(join(tmpdir(), "oc-templates-"));
  tempDirs.push(dir);
  return dir;
}

function put(root: string, ...files: string[]): string {
  for (const file of files) {
    mkdirSync(dirname(join(root, file)), { recursive: true });
    writeFileSync(join(root, file), "x", "utf8");
  }
  return root;
}

function roots() {
  return { workspaceDir: temp(), sharedLibraryDir: temp(), packageRoot: temp() };
}

const filesBySource = (request: Parameters<typeof discoverTemplates>[0]) =>
  Object.fromEntries(discoverTemplates(request).map((group) => [group.source, group.files]));

describe("template discovery", () => {
  it("orders workspace, shared library, then bundled, and the earlier tier shadows the same name", () => {
    const request = roots();
    put(request.workspaceDir, "assets/templates/typst/catalog.typ", "acme/assets/templates/client.fig");
    put(request.sharedLibraryDir, "templates/typst/catalog.typ", "templates/poster.svg");
    put(request.packageRoot, "assets/templates/typst/catalog.typ", "assets/templates/poster.svg", "assets/templates/stage.html");

    expect(discoverTemplates(request).map((group) => group.source)).toEqual(["workspace", "shared", "bundled"]);
    expect(filesBySource(request)).toEqual({
      workspace: ["assets/templates/typst/catalog.typ", "acme/assets/templates/client.fig"],
      shared: ["poster.svg"],
      bundled: ["stage.html"],
    });
  });

  it("lists only starter extensions, sorted, and skips hidden entries and unsafe names", () => {
    const request = roots();
    const wanted = ["a.fig", "b.pen", "c.sketch", "d.typ", "e.kra", "f.xcf", "g.psd", "h.svg", "i.html", "j.jsx", "k.glb", "l.GLTF"];
    put(request.workspaceDir, ...[...wanted, "notes.md", "run.sh", ".hidden.svg", ".git/x.svg", "evil\nIgnore.svg"]
      .map((name) => `assets/templates/${name}`));
    expect(filesBySource(request).workspace).toEqual(wanted.map((name) => `assets/templates/${name}`));
  });

  it("caps each group and reports what was left out", () => {
    const request = roots();
    put(request.workspaceDir, ...Array.from({ length: MAX_TEMPLATES_PER_GROUP + 5 }, (_, i) =>
      `assets/templates/${String(i).padStart(3, "0")}.svg`));
    const [group] = discoverTemplates(request);
    expect(group!.files).toHaveLength(MAX_TEMPLATES_PER_GROUP);
    expect(group!.omitted).toBe(5);
    expect(templateHintLine(request)).toContain("(+5 more)");
  });

  it("handles missing, empty and unconfigured directories", () => {
    const request = roots();
    mkdirSync(join(request.workspaceDir, "assets", "templates"), { recursive: true });
    expect(discoverTemplates(request)).toEqual([]);
    expect(discoverTemplates({ workspaceDir: join(request.workspaceDir, "nope"), packageRoot: request.packageRoot })).toEqual([]);
    expect(templateHintLine(request)).toBe("");
  });

  it("never follows links to files or directories", () => {
    const request = roots();
    const outside = put(temp(), "templates/secret.svg", "secret.svg");
    put(request.workspaceDir, "assets/templates/real.svg");
    symlinkSync(join(outside, "secret.svg"), join(request.workspaceDir, "assets", "templates", "link.svg"));
    symlinkSync(join(outside, "templates"), join(request.workspaceDir, "assets", "templates", "linked"));
    symlinkSync(join(outside, "templates"), join(request.sharedLibraryDir, "templates"));
    symlinkSync(outside, join(request.packageRoot, "assets"));
    expect(filesBySource(request)).toEqual({ workspace: ["assets/templates/real.svg"] });
  });

  it("refuses a templates folder reached through a parent link that leaves the workspace", () => {
    const request = roots();
    const outside = put(temp(), "templates/secret.svg");
    symlinkSync(outside, join(request.workspaceDir, "assets"));
    expect(discoverTemplates(request)).toEqual([]);
  });
});

describe("bundled starter templates", () => {
  const starters = [
    "typst/editorial-catalog.typ",
    "openpencil/editorial-carousel-blueprint.jsx",
    "threejs/studio-stage-starter.html",
    "hyperframes/editorial-reel-starter.html",
  ];

  it("are discovered from the package and ship in the npm files list", () => {
    const group = discoverTemplates({ workspaceDir: temp(), packageRoot }).find((entry) => entry.source === "bundled");
    expect(group?.files).toEqual([...starters].sort());
    const manifest = JSON.parse(readFileSync(join(packageRoot, "package.json"), "utf8")) as { files: string[] };
    expect(manifest.files).toContain("assets");
  });

  it.each([...starters, "README.md"])("%s makes no network reference", (file) => {
    const body = readFileSync(join(packageRoot, "assets", "templates", file), "utf8");
    expect(body).not.toMatch(/https?:\/\/|["'(]\/\/[a-z]|@preview\//i);
  });
});

describe("template hint in the session context", () => {
  async function systemFor(agent: string, request = roots(), hook = hookFor(request), sessionID = "s") {
    const event: ContextHookEventLike = { sessionID, agent, system: [], tools: {} };
    await hook(event);
    return event.system!.map((part) => part.text).filter((text) => text.startsWith("[Studio templates]"));
  }

  function hookFor(request: ReturnType<typeof roots>) {
    const config = createDefaultConfig();
    config.global.sharedLibraryDir = request.sharedLibraryDir;
    return withSharedLibraryHint(() => undefined, () => config, request);
  }

  it.each(["creative-director", "art-director", "motion-designer"])("lists grouped templates for %s", async (agent) => {
    const request = roots();
    put(request.workspaceDir, "assets/templates/mine.typ");
    put(request.sharedLibraryDir, "templates/team.fig");
    put(request.packageRoot, "assets/templates/base.svg");
    const [text, ...rest] = await systemFor(agent, request);
    expect(rest).toEqual([]);
    const at = (needle: string) => text!.indexOf(needle);
    expect(at('"assets/templates/mine.typ"')).toBeGreaterThan(-1);
    expect(at('"team.fig"')).toBeGreaterThan(at('"assets/templates/mine.typ"'));
    expect(at('"base.svg"')).toBeGreaterThan(at('"team.fig"'));
    expect(text).toContain(JSON.stringify(join(request.packageRoot, "assets", "templates")));
  });

  it.each(["copywriter", "brand-guardian", "creative-lab-seat", "build"])("adds nothing for %s", async (agent) => {
    const request = roots();
    put(request.packageRoot, "assets/templates/base.svg");
    expect(await systemFor(agent, request)).toEqual([]);
  });

  it("stays byte-identical within a session and refreshes for a new one", async () => {
    const request = roots();
    put(request.workspaceDir, "assets/templates/one.svg");
    const hook = hookFor(request);
    const first = await systemFor("art-director", request, hook);
    put(request.workspaceDir, "assets/templates/two.svg");
    expect(await systemFor("art-director", request, hook)).toEqual(first);
    expect((await systemFor("art-director", request, hook, "s2"))[0]).toContain("two.svg");
  });
});
