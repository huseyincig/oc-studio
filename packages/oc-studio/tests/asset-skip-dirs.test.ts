import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { listWorkspaceProjects } from "../src/client-workspace.js";
import { SKIP_DIRS, isSkippedAssetDir, listWorkspaceAssetsListing } from "../src/workspace-assets.js";

const roots: string[] = [];

afterEach(() => {
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
});

function workspace(files: string[]): string {
  const root = mkdtempSync(join(tmpdir(), "oc-studio-transient-"));
  roots.push(root);
  for (const file of files) {
    mkdirSync(dirname(join(root, file)), { recursive: true });
    writeFileSync(join(root, file), "x");
  }
  return root;
}

const pathsOf = (root: string, dirs: string[]) =>
  listWorkspaceAssetsListing(root, dirs).assets.map((asset) => asset.path).sort();

const skipped = (path: string) => isSkippedAssetDir(path);

describe("isSkippedAssetDir", () => {
  it("applies each pattern only where its folders are scratch", () => {
    for (const path of [
      ...[...SKIP_DIRS].map((name) => `assets/${name}`), "Node_Modules",
      ".oc-work", "brand/.OC-Work", "crop_test", "assets/Crop_Test2", "deliverables/crop_test",
      "exports/reel-01-work", "outputs/a-work", "deliverables/reel-work", "sources/x/frames-WORK",
      "research/a-work", "projects/p/exports/x-work",
      "research/qc-frames", "sources/snap-01", "exports/QC-01", "projects/p/sources/Snap-001",
    ]) {
      expect(skipped(path), path).toBe(true);
    }
    for (const path of [
      "assets/client-work", "brand/social-work", "client-work", "reel-01-work", "projects/p/frames-work",
      "exports", "deliverables/qc-approved", "assets/snap-shots", "brand/qc-marks", "outputs/qc-final",
      "qc-frames", "snap-frames", "exports/work", "exports/-work", "sources/aqc-1",
      "projects/2026-12-26-social-work", "projects/qc-campaign", "projects/crop_test",
    ]) {
      expect(skipped(path), path).toBe(false);
    }
  });

  it("applies the project rules below a channel folder", () => {
    const project = "yuvana-homes/projects/2026-12-29-launch";
    for (const path of [
      `${project}/deliverables/reel-work`, `${project}/outputs/a-work`, `${project}/exports/reel-work`,
      `${project}/sources/snap-01`, `${project}/research/qc-frames`, "yuvana-homes\\Projects\\p\\exports\\x-work",
    ]) {
      expect(skipped(path), path).toBe(true);
    }
    for (const path of [
      "yuvana-homes/projects/2026-12-29-social-work", "yuvana-homes/projects/qc-campaign",
      "yuvana-homes/projects/crop_test", `${project}/assets/client-work`, `${project}/deliverables/qc-approved`,
      "assets/projects/p/exports/reel-work", "brand/projects/p/exports/qc-frames",
    ]) {
      expect(skipped(path), path).toBe(false);
    }
    // Under a top-level area, `projects/<id>` is an ordinary folder pair.
    expect(skipped("assets/projects/crop_test")).toBe(true);
  });
});

describe("transient directories in workspace scans", () => {
  const kept = [
    "assets/client-work/logo.png",
    "brand/social-work/logo.svg",
    "projects/p/deliverables/qc-approved/final.png",
    "projects/p/exports/reel.mp4",
    "projects/p/research/contact-sheet.png",
    "projects/p/sources/hero.svg",
  ];
  const noise = [
    "projects/p/exports/reel-01-work/frame.png",
    "projects/p/research/qc-frames/frame.png",
    "projects/p/sources/snap-01/frame.png",
    "projects/p/.oc-work/frame.png",
    "projects/p/sources/crop_test2/frame.png",
    "exports/snap-frames/deep/frame.png",
  ];

  it("hides scratch frames and keeps look-alike brand, asset and delivery folders", () => {
    const root = workspace([...kept, ...noise]);
    const listing = listWorkspaceAssetsListing(root, [".", "projects", "brand", "assets"]);
    expect(listing.assets.map((asset) => asset.path).sort()).toEqual([...kept].sort());
    expect(listing.totalCount).toBe(kept.length);
    expect(listWorkspaceProjects(root)).toMatchObject([{ id: "p", assetCount: 4 }]);
  });

  it("hides scratch frames in channel projects and keeps their real files", () => {
    const project = "yuvana-homes/projects/2026-12-29-launch";
    const real = ["deliverables/final.mp4", "outputs/final.png", "exports/draft.mp4", "assets/ref.png", "sources/hero.svg"]
      .map((file) => `${project}/${file}`);
    const root = workspace([
      ...real,
      `${project}/exports/reel-work/tmp.mp4`,
      "assets/projects/2026-12-29-launch/exports/reel-work/ref.png",
    ]);
    expect(pathsOf(root, ["yuvana-homes", "assets"])).toEqual(
      [...real, "assets/projects/2026-12-29-launch/exports/reel-work/ref.png"].sort(),
    );
  });

  it("hides HyperFrames internal state, cache and artifacts", () => {
    const root = workspace([
      "sources/video/index.html",
      "sources/video/.hyperframes/video-state.json",
      "sources/video/.hyperframes/cache/check.json",
      "sources/video/.hyperframes/artifacts/checks/a.json",
      ".hyperframes/cache/check.json",
    ]);
    expect(pathsOf(root, [".", "sources"])).toEqual(["sources/video/index.html"]);
  });

  it("never applies transient patterns to a configured asset directory itself", () => {
    const files = ["client-work/a.png", "exports/reel-01-work/b.png", "research/qc-frames/c.png"];
    const root = workspace(files);
    expect(pathsOf(root, ["client-work", "exports/reel-01-work", "research/qc-frames"])).toEqual(files);
    expect(pathsOf(root, ["client-work", "exports", "research"])).toEqual(["client-work/a.png"]);
  });

  it("still filters scratch folders below a configured directory and keeps SKIP_DIRS absolute", () => {
    const root = workspace([
      "exports/reel-work/a.png", "exports/reel-work/frames-work/b.png", "exports/reel-work/.oc-work/c.png",
      "node_modules/d.png",
    ]);
    expect(pathsOf(root, ["exports/reel-work", "node_modules"])).toEqual(["exports/reel-work/a.png"]);
  });
});
