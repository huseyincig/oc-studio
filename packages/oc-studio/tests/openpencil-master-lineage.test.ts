import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { runInNewContext } from "node:vm";
import { afterEach, describe, expect, it } from "vitest";
import { extractClaimedPaths } from "../src/delegation-receipt.js";
import { classifyShellCommand } from "../src/resource-gate-classify.js";
import { enrichAssets, isLineageMasterPath } from "../src/workspace-asset-lineage.js";
import { listWorkspaceAssets, type WorkspaceAsset } from "../src/workspace-assets.js";

const sandbox: { module: { exports: any } } = { module: { exports: {} } };
runInNewContext(readFileSync(new URL("../gui-experimental/rpc-helpers.js", import.meta.url), "utf8"), sandbox);
const helpers = sandbox.module.exports;
const roots: string[] = [];
afterEach(() => roots.splice(0).forEach((root) => rmSync(root, { recursive: true, force: true })));

function workspace(files: string[]): string {
  const root = mkdtempSync(join(tmpdir(), "pencil-"));
  roots.push(root);
  for (const file of files) {
    mkdirSync(join(root, file, ".."), { recursive: true });
    writeFileSync(join(root, file), "x");
  }
  return root;
}

describe("OpenPencil masters", () => {
  it.each(["a.fig", "a.PEN"])("treats %s as a lineage master", (path) => {
    expect(isLineageMasterPath(path)).toBe(true);
  });

  it.each(["fig", "pen"])("pairs a .%s master with its exports and derivatives", async (extension) => {
    const base = "projects/2026-01-01-demo";
    const root = workspace([
      `${base}/sources/deck.${extension}`, `${base}/exports/deck.png`, `${base}/exports/deck.pdf`, `${base}/exports/deck.svg`,
    ]);
    const assets = listWorkspaceAssets(root, ["projects"]);
    const byPath = new Map(assets.map((asset) => [asset.path, asset]));
    const master = `${base}/sources/deck.${extension}`;
    expect(byPath.get(master)).toMatchObject({ assetRole: "master", companionPreview: `${base}/exports/deck.png` });
    for (const name of ["deck.pdf", "deck.svg"]) expect(byPath.get(`${base}/exports/${name}`)?.sourceMaster).toBe(master);
  });

  it("links per-slide OpenPencil exports to the .fig master", async () => {
    const base = "projects/2026-01-01-demo";
    const root = workspace([
      `${base}/sources/deck.fig`, `${base}/exports/deck-01.png`, `${base}/exports/deck-02.png`, `${base}/exports/deck-12.png`,
    ]);
    const assets = listWorkspaceAssets(root, ["projects"]);
    const byPath = new Map(assets.map((asset) => [asset.path, asset]));
    for (const name of ["deck-01.png", "deck-02.png", "deck-12.png"]) {
      expect(byPath.get(`${base}/exports/${name}`)?.sourceMaster, name).toBe(`${base}/sources/deck.fig`);
    }
  });

  it("prefers the .fig master when a same-stem .pen input also exists", async () => {
    const base = "projects/2026-01-01-demo";
    const root = workspace([
      `${base}/sources/deck.fig`, `${base}/sources/deck.pen`, `${base}/exports/deck.png`, `${base}/exports/deck-01.png`,
    ]);
    const assets = listWorkspaceAssets(root, ["projects"]);
    const byPath = new Map(assets.map((asset) => [asset.path, asset]));
    expect(byPath.get(`${base}/exports/deck.png`)?.sourceMaster).toBe(`${base}/sources/deck.fig`);
    expect(byPath.get(`${base}/exports/deck-01.png`)?.sourceMaster).toBe(`${base}/sources/deck.fig`);
    expect(byPath.get(`${base}/sources/deck.fig`)?.companionPreview).toBe(`${base}/exports/deck.png`);
  });

  it("preserves lineage for component exports written into assets/", async () => {
    const base = "projects/2026-01-01-demo";
    const root = workspace([`${base}/sources/hero.kra`, `${base}/assets/hero.png`]);
    const assets = listWorkspaceAssets(root, ["projects"]);
    expect(assets.find((asset) => asset.path.endsWith("assets/hero.png"))?.sourceMaster)
      .toBe(`${base}/sources/hero.kra`);
  });

  it("treats .typ as a lineage master and links per-page renders to it", () => {
    expect(isLineageMasterPath("sources/catalog_v01.typ")).toBe(true);
    const master = "projects/2026-01-01-demo/sources/catalog_v01.typ";
    const derivative = (name: string): WorkspaceAsset => ({
      path: `projects/2026-01-01-demo/exports/${name}`, absolutePath: name, kind: "image", sizeBytes: 1,
    });
    const assets: WorkspaceAsset[] = [
      { path: master, absolutePath: master, kind: "document", sizeBytes: 1 },
      derivative("catalog_v01-p1.png"), derivative("catalog_v01-p01.png"), derivative("catalog_v01-page-1.png"),
      derivative("catalog_v01-100.png"), derivative("catalog_v01.svg"), derivative("catalog_v01-100.svg"),
    ];
    enrichAssets(assets);
    for (const asset of assets.slice(1)) expect(asset.sourceMaster, asset.path).toBe(master);
  });

  it.each([["pdf"], ["svg"]])("uses a lone %s export as the preview", async (extension) => {
    const base = "projects/2026-01-01-demo";
    const root = workspace([`${base}/sources/logo.fig`, `${base}/exports/logo.${extension}`]);
    const assets = listWorkspaceAssets(root, ["projects"]);
    expect(assets.find((asset) => asset.path.endsWith("logo.fig"))?.companionPreview)
      .toBe(`${base}/exports/logo.${extension}`);
  });

  it("recognizes .fig, .pen and .pptx as claimed deliverables", () => {
    const paths = ["sources/a.fig", "sources/b.pen", "exports/c.pptx"];
    const claimed = extractClaimedPaths(`Produced files:\n${paths.map((path) => `- ${path} (final)`).join("\n")}\n`);
    expect(claimed.declared).toEqual(paths);
  });

  it.each(["design/a.fig", "design/a.pen"])("classifies %s as a master in the Desktop GUI", (path) => {
    expect(helpers.classifyPath(path)).toBe("master");
    expect(helpers.isMasterFile(path)).toBe(true);
  });

  it.each([
    "openpencil tool call export_image deck.fig",
    "openpencil tool call render --file deck.pen",
    "openpencil tool call eval --args '{}'",
    "openpencil --format png tool call export_svg deck.fig",
    "npx @open-pencil/cli tool call export_image",
  ])("gates %j", (command) => {
    expect(classifyShellCommand(command)).toBe(true);
  });

  it.each([
    "openpencil tool list",
    "openpencil tool describe export_image",
    "openpencil tool call get_node exports/a.fig",
    "openpencil tool call --help",
  ])("does not gate %j", (command) => {
    expect(classifyShellCommand(command)).toBe(false);
  });
});
