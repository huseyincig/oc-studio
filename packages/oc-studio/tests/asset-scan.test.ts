import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { enrichAssets, isLineageMasterPath } from "../src/workspace-asset-lineage.js";
import { listWorkspaceAssets, type WorkspaceAsset } from "../src/workspace-assets.js";

const roots: string[] = [];
afterEach(() => roots.splice(0).forEach((root) => rmSync(root, { recursive: true, force: true })));

function workspace(files: string[]): string {
  const root = mkdtempSync(join(tmpdir(), "asset-scan-"));
  roots.push(root);
  for (const file of files) {
    mkdirSync(join(root, file, ".."), { recursive: true });
    writeFileSync(join(root, file), "x");
  }
  return root;
}

const BASE = "projects/2026-01-01-demo";

describe("asset scan lineage", () => {
  it("links per-slide OpenPencil exports to the .fig master", () => {
    const root = workspace([
      `${BASE}/sources/deck.fig`,
      `${BASE}/exports/deck-01.png`,
      `${BASE}/exports/deck-02.png`,
      `${BASE}/exports/deck-12.png`,
    ]);
    const byPath = new Map(listWorkspaceAssets(root, ["projects"]).map((asset) => [asset.path, asset]));
    for (const name of ["deck-01.png", "deck-02.png", "deck-12.png"]) {
      expect(byPath.get(`${BASE}/exports/${name}`)?.sourceMaster, name).toBe(`${BASE}/sources/deck.fig`);
    }
  });

  it("prefers the .fig master over a same-stem .pen input", () => {
    const root = workspace([
      `${BASE}/sources/deck.fig`,
      `${BASE}/sources/deck.pen`,
      `${BASE}/exports/deck.png`,
      `${BASE}/exports/deck-01.png`,
    ]);
    const byPath = new Map(listWorkspaceAssets(root, ["projects"]).map((asset) => [asset.path, asset]));
    expect(byPath.get(`${BASE}/exports/deck.png`)?.sourceMaster).toBe(`${BASE}/sources/deck.fig`);
    expect(byPath.get(`${BASE}/exports/deck-01.png`)?.sourceMaster).toBe(`${BASE}/sources/deck.fig`);
    expect(byPath.get(`${BASE}/sources/deck.fig`)?.companionPreview).toBe(`${BASE}/exports/deck.png`);
  });

  it("still pairs a standalone .pen master with its export", () => {
    const root = workspace([`${BASE}/sources/deck.pen`, `${BASE}/exports/deck.png`]);
    const byPath = new Map(listWorkspaceAssets(root, ["projects"]).map((asset) => [asset.path, asset]));
    expect(byPath.get(`${BASE}/sources/deck.pen`)).toMatchObject({
      assetRole: "master",
      companionPreview: `${BASE}/exports/deck.png`,
    });
    expect(byPath.get(`${BASE}/exports/deck.png`)?.sourceMaster).toBe(`${BASE}/sources/deck.pen`);
  });

  it("preserves lineage for component exports written into assets/", () => {
    const root = workspace([`${BASE}/sources/hero.kra`, `${BASE}/assets/hero.png`]);
    const assets = listWorkspaceAssets(root, ["projects"]);
    expect(assets.find((asset) => asset.path.endsWith("assets/hero.png"))?.sourceMaster)
      .toBe(`${BASE}/sources/hero.kra`);
  });

  it("treats .typ as a lineage master and links per-page renders to it", () => {
    expect(isLineageMasterPath("sources/catalog_v01.typ")).toBe(true);
    const master = `${BASE}/sources/catalog_v01.typ`;
    const derivative = (name: string): WorkspaceAsset => ({
      path: `${BASE}/exports/${name}`, absolutePath: name, kind: "image", sizeBytes: 1,
    });
    const assets: WorkspaceAsset[] = [
      { path: master, absolutePath: master, kind: "document", sizeBytes: 1 },
      derivative("catalog_v01-p1.png"),
      derivative("catalog_v01-p01.png"),
      derivative("catalog_v01-page-1.png"),
      derivative("catalog_v01-100.png"),
      derivative("catalog_v01.svg"),
      derivative("catalog_v01-p2.svg"),
      derivative("catalog_v01-100.svg"),
      derivative("catalog_v01.pdf"),
    ];
    enrichAssets(assets);
    for (const asset of assets.slice(1)) expect(asset.sourceMaster, asset.path).toBe(master);
  });

  it("leaves width-only derivatives of non-OpenPencil masters unlinked", () => {
    const root = workspace([`${BASE}/sources/hero.svg`, `${BASE}/exports/hero-1080.png`]);
    const byPath = new Map(listWorkspaceAssets(root, ["projects"]).map((asset) => [asset.path, asset]));
    expect(byPath.get(`${BASE}/exports/hero-1080.png`)?.sourceMaster).toBeUndefined();
  });
});
