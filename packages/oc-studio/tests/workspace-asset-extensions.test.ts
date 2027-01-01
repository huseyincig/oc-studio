import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { isLineageMasterPath } from "../src/workspace-asset-lineage.js";
import { ASSET_EXTENSIONS, classifyAssetPath, listWorkspaceAssets } from "../src/workspace-assets.js";

const ADDED = ["glb", "gltf", "hdr", "exr", "ktx2", "sketch", "deck", "ttf", "otf", "woff", "woff2"];
const NEVER_MASTERS = ["hdr", "exr", "ktx2", "ttf", "otf", "woff", "woff2"];
const base = "projects/2026-01-01-demo";
const roots: string[] = [];
afterEach(() => roots.splice(0).forEach((root) => rmSync(root, { recursive: true, force: true })));

function list(files: string[], kind?: "image" | "other") {
  const root = mkdtempSync(join(tmpdir(), "asset-ext-"));
  roots.push(root);
  for (const file of files) {
    mkdirSync(join(root, file, ".."), { recursive: true });
    writeFileSync(join(root, file), "x");
  }
  return new Map(listWorkspaceAssets(root, ["projects", "assets"], kind).map((asset) => [asset.path, asset]));
}

describe("3D, design and font asset extensions", () => {
  it.each(ADDED)("classifies .%s as a document, case-insensitively", (extension) => {
    expect(ASSET_EXTENSIONS[extension]).toBe("document");
    expect(classifyAssetPath(`assets/file.${extension.toUpperCase()}`)).toBe("document");
  });

  it.each(["bin", "css", "js"])("leaves .%s unclassified", (extension) => {
    expect(classifyAssetPath(`assets/file.${extension}`)).toBeUndefined();
  });

  it("lists the new files as documents and never as images", () => {
    const files = ADDED.map((extension) => `assets/file-${extension}.${extension}`);
    const all = list([...files, "assets/model.bin", "assets/style.css", "assets/main.js"]);
    expect([...all.keys()].sort()).toEqual([...files].sort());
    for (const asset of all.values()) expect(asset.kind, asset.path).toBe("document");
    expect(list(files, "other").size).toBe(ADDED.length);
    expect(list(files, "image").size).toBe(0);
  });

  it.each(NEVER_MASTERS)("never treats a .%s source file as a deliverable master", (extension) => {
    const source = `${base}/sources/studio.${extension}`;
    const render = `${base}/exports/studio.png`;
    const assets = list([source, render]);
    expect(isLineageMasterPath(source)).toBe(false);
    expect(assets.get(source)?.assetRole).toBeUndefined();
    expect(assets.get(source)?.companionPreview).toBeUndefined();
    expect(assets.get(render)?.assetRole).toBeUndefined();
    expect(assets.get(render)?.sourceMaster).toBeUndefined();
  });

  it.each(["sketch", "deck"])("pairs a .%s design master with its renders", (extension) => {
    const master = `${base}/sources/pitch.${extension}`;
    const assets = list([
      master, `${base}/exports/pitch.png`, `${base}/exports/pitch.svg`, `${base}/exports/pitch-01.png`,
    ]);
    expect(isLineageMasterPath(master)).toBe(true);
    expect(assets.get(master)).toMatchObject({
      kind: "document", assetRole: "master", companionPreview: `${base}/exports/pitch.png`,
    });
    for (const name of ["pitch.svg", "pitch-01.png"]) {
      expect(assets.get(`${base}/exports/${name}`)?.sourceMaster, name).toBe(master);
    }
  });

  it.each(["sketch", "deck"])("prefers the .fig master over a same-stem .%s input", (extension) => {
    const input = `${base}/sources/pitch.${extension}`;
    const fig = `${base}/sources/pitch.fig`;
    const assets = list([input, fig, `${base}/exports/pitch.png`, `${base}/exports/pitch-01.png`]);
    expect(assets.get(fig)?.companionPreview).toBe(`${base}/exports/pitch.png`);
    expect(assets.get(input)?.companionPreview).toBeUndefined();
    for (const name of ["pitch.png", "pitch-01.png"]) {
      expect(assets.get(`${base}/exports/${name}`)?.sourceMaster, name).toBe(fig);
    }
  });

  it.each(["glb", "gltf"])("masters a .%s only through the project sources folder", (extension) => {
    const source = `${base}/sources/hero.${extension}`;
    const model = `assets/crate.${extension}`;
    const assets = list([source, `${base}/exports/hero.png`, model, "assets/crate.png"]);
    expect(isLineageMasterPath(source)).toBe(false);
    expect(assets.get(source)).toMatchObject({ assetRole: "master", companionPreview: `${base}/exports/hero.png` });
    expect(assets.get(model)?.assetRole).toBeUndefined();
    expect(assets.get("assets/crate.png")?.assetRole).toBeUndefined();
  });
});
