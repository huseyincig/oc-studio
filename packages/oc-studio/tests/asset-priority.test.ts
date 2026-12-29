import { mkdirSync, mkdtempSync, rmSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { assetRank, isWorkDirSegment, isWorkPath, scanRank, selectByPriority } from "../src/asset-priority.js";
import { listWorkspaceAssets, listWorkspaceAssetsListing } from "../src/workspace-assets.js";

const tempDirs: string[] = [];
afterEach(() => {
  for (const dir of tempDirs.splice(0)) rmSync(dir, { recursive: true, force: true, maxRetries: 5 });
});

/** Writes files one minute apart, later entries newer. */
function workspace(files: string[]): string {
  const root = mkdtempSync(join(tmpdir(), "oc-studio-priority-"));
  tempDirs.push(root);
  files.forEach((file, index) => {
    mkdirSync(dirname(join(root, file)), { recursive: true });
    writeFileSync(join(root, file), "x");
    const when = new Date(Date.parse("2026-01-01T00:00:00.000Z") + index * 60_000);
    utimesSync(join(root, file), when, when);
  });
  return root;
}

const many = (dir: string, count: number, ext = "png") =>
  Array.from({ length: count }, (_, index) => `${dir}/f${String(index).padStart(3, "0")}.${ext}`);

const byPath = (root: string, dirs = ["assets", "projects", "brand", "exports", "deliverables", "outputs"]) =>
  new Map(listWorkspaceAssets(root, dirs).map((asset) => [asset.path, asset]));

describe("work paths", () => {
  it("recognizes work directory names", () => {
    expect(["social-work", "X-WORK", "a-Work"].every(isWorkDirSegment)).toBe(true);
    expect(["work", "-work", "network", "social-works"].some(isWorkDirSegment)).toBe(false);
  });

  it.each([
    "exports/social-work/a.png",
    "outputs/deep/er-work/a.png",
    "deliverables/reel-work/a.mp4",
    "projects/p/sources/banner-work/a.svg",
    "projects\\p\\exports\\banner-work\\frames\\a.png",
  ])("treats %s as work", (path) => {
    expect(isWorkPath(path)).toBe(true);
    expect(assetRank(path)).toBe(5);
  });

  it.each([
    "projects/2026-12-26-social-work/exports/a.png",
    "brand/client-work/logo.svg",
    "assets/social-work/a.png",
    "exports/a-work.png",
    "social-work/exports/a.png",
  ])("does not treat %s as work", (path) => {
    expect(isWorkPath(path)).toBe(false);
  });
});

describe("assets/work scratch folder", () => {
  it.each([
    "assets/work/tmp.png",
    "Assets\\Work\\tmp.png",
    "assets/work/frames/tmp.png",
    "projects/2026-12-29-demo/assets/work/tmp.png",
    "acme/projects/2026-12-29-demo/assets/work/tmp.png",
  ])("treats %s as work", (path) => {
    expect(isWorkPath(path)).toBe(true);
    expect(assetRank(path)).toBe(5);
  });

  it.each([
    "assets/client-work/hero.png",
    "projects/p1/assets/client-work/hero.png",
    "projects/p1/assets/nested/work/file.png",
    "assets/x/work/file.png",
    "assets/workshop/file.png",
    "assets/work.png",
    "work/file.png",
    "projects/p1/work/file.png",
    "brand/work/logo.svg",
    "exports/work/a.png",
  ])("does not treat %s as work", (path) => {
    expect(isWorkPath(path)).toBe(false);
    expect(assetRank(path)).not.toBe(5);
  });

  it("scans assets/work after everything else", () => {
    expect(scanRank("projects/p/assets/work")).toBe(scanRank("projects/p/exports/x-work"));
    expect(scanRank("assets/client-work")).toBe(scanRank("assets"));
  });
});

describe("ranks", () => {
  it.each([
    ["deliverables/a.png", 0],
    ["projects/p/outputs/a.png", 0],
    ["brand/a.svg", 1],
    ["projects/p/assets/a.png", 2],
    ["exports/a.png", 3],
    ["projects/p/sources/a.svg", 4],
    ["projects/p/brief.md", 4],
    ["a.png", 4],
  ])("ranks %s as %i", (path, rank) => {
    expect(assetRank(path)).toBe(rank);
  });

  it("scans containers, then deliverables, brand, exports, assets, other and work", () => {
    const order = [
      "projects/p",
      "projects/p/deliverables",
      "brand",
      "projects/p/exports",
      "assets",
      "capture",
      "projects/p/exports/x-work",
    ].map(scanRank);
    expect(order).toEqual([...order].sort((a, b) => a - b));
    expect(new Set(order).size).toBe(order.length);
    expect([".", "", "projects"].map(scanRank)).toEqual([order[0], order[0], order[0]]);
  });
});

describe("channel projects", () => {
  const project = "yuvana-homes/projects/2026-12-29-launch";

  it.each([
    [`${project}/deliverables/final.mp4`, 0],
    [`${project}/outputs/final.mp4`, 0],
    [`${project}/exports/draft.mp4`, 3],
    [`${project}/assets/ref.png`, 2],
    [`${project}/sources/hero.svg`, 4],
    [`${project}/brief.md`, 4],
    [`${project}/exports/reel-work/tmp.mp4`, 5],
    ["Yuvana-Homes\\Projects\\p\\Exports\\draft.mp4", 3],
  ])("ranks %s as %i", (path, rank) => {
    expect(assetRank(path)).toBe(rank);
    expect(isWorkPath(path)).toBe(rank === 5);
  });

  it.each(["deliverables", "outputs", "exports", "assets", "sources", "research", "brand", "Assets"])(
    "keeps %s/projects/<id>/ under its own area",
    (area) => {
      const nested = `${area}/projects/2026-12-29-launch/exports/ref.png`;
      expect(assetRank(nested)).toBe(assetRank(`${area}/ref.png`));
    },
  );

  it("scans channel project folders like top-level project folders", () => {
    for (const dir of ["", "/deliverables", "/exports", "/assets", "/sources", "/exports/reel-work"]) {
      expect(scanRank(`${project}${dir}`), dir).toBe(scanRank(`projects/p${dir}`));
    }
  });
});

describe("selectByPriority", () => {
  const items = (paths: string[]) => paths.map((path) => ({ path }));
  const newest = items([
    ...many("assets/x-work", 0),
    ...many("exports/x-work", 200),
    ...many("exports", 200),
    ...many("assets", 200),
    ...many("projects/p/sources", 200),
    ...many("brand", 200),
    ...many("deliverables", 200),
  ]);

  it("reserves a share per rank and keeps the incoming order", () => {
    const page = selectByPriority(newest, 100);
    const counts = [0, 1, 2, 3, 4, 5].map((rank) => page.filter((item) => assetRank(item.path) === rank).length);
    // The 5 percent left over goes to the best rank.
    expect(counts).toEqual([40, 10, 15, 25, 10, 0]);
    const positions = page.map((item) => newest.indexOf(item));
    expect(positions).toEqual([...positions].sort((a, b) => a - b));
  });

  it("uses work files only when nothing else is left", () => {
    const only = items(["exports/x-work/a.png", "assets/b.png"]);
    expect(selectByPriority(only, 5)).toEqual(only);
    expect(selectByPriority(only, 1)).toEqual([only[1]]);
  });

  it("handles limits of 0, 1 and 5", () => {
    expect(selectByPriority(newest, 0)).toEqual([]);
    expect(selectByPriority(newest, 1).map((item) => assetRank(item.path))).toEqual([0]);
    expect(selectByPriority(newest, 5)).toHaveLength(5);
  });
});

describe("listing under pressure", () => {
  it("keeps brand files and deliverables when work files are newer and numerous", () => {
    const root = workspace([
      "brand/logo.svg",
      "projects/p/deliverables/final.png",
      ...many("projects/p/exports/reel-work", 120),
    ]);
    const listing = listWorkspaceAssetsListing(root, ["projects", "brand"]);
    expect(listing.totalCount).toBe(2);
    expect(listing.assets.map((asset) => asset.path).sort()).toEqual([
      "brand/logo.svg",
      "projects/p/deliverables/final.png",
    ]);
  });

  it("spends the scan cap on deliverables and new projects before work and old files", () => {
    const root = workspace([
      "projects/2026-02-01-new/deliverables/final.png",
      "projects/2026-02-01-new/exports/new.png",
    ]);
    // Newer than the bulk files, so only the scan order can drop them.
    const future = new Date("2099-01-01T00:00:00.000Z");
    for (const name of ["deliverables/final.png", "exports/new.png"]) {
      utimesSync(join(root, "projects/2026-02-01-new", name), future, future);
    }
    const bulk = join(root, "projects", "2026-01-01-old", "exports");
    mkdirSync(join(bulk, "a-work"), { recursive: true });
    for (let index = 0; index < 100; index += 1) writeFileSync(join(bulk, "a-work", `${index}.png`), "x");
    for (let index = 0; index < 5_000; index += 1) writeFileSync(join(bulk, `${index}.png`), "x");
    const listing = listWorkspaceAssetsListing(root, ["projects"]);
    expect(listing.truncated).toBe(true);
    expect(listing.totalCount).toBe(5_000);
    const paths = listing.assets.map((asset) => asset.path);
    expect(paths).toContain("projects/2026-02-01-new/deliverables/final.png");
    expect(paths).toContain("projects/2026-02-01-new/exports/new.png");
    expect(paths.some((path) => path.includes("-work/"))).toBe(false);
  }, 60_000);

  it("does not report truncation at exactly the cap", () => {
    const root = workspace([]);
    mkdirSync(join(root, "assets"));
    for (let index = 0; index < 5_000; index += 1) writeFileSync(join(root, "assets", `${index}.png`), "x");
    writeFileSync(join(root, "assets", "ignored.bin"), "x");
    expect(listWorkspaceAssetsListing(root, ["assets"]).truncated).toBe(false);
  }, 60_000);
});

describe("directory cap", () => {
  it("stops queueing directories, reports it and still reads the queued ones", () => {
    const root = workspace(["assets/keep.png"]);
    for (let index = 0; index < 5_001; index += 1) mkdirSync(join(root, "assets", `d${index}`));
    writeFileSync(join(root, "assets", "d0", "queued.png"), "x");
    const listing = listWorkspaceAssetsListing(root, ["assets"]);
    expect(listing.truncated).toBe(true);
    expect(listing.assets.map((asset) => asset.path).sort()).toEqual(["assets/d0/queued.png", "assets/keep.png"]);
  }, 60_000);

  it("does not count other projects against a project filter", () => {
    const root = workspace(["projects/mine/assets/keep.png"]);
    for (let index = 0; index < 5_001; index += 1) {
      mkdirSync(join(root, "projects", `other-${index}`), { recursive: true });
    }
    expect(listWorkspaceAssetsListing(root, ["projects"], undefined, undefined, "mine").truncated).toBe(false);
  }, 60_000);
});

describe("work file lineage", () => {
  it("never lets a work video claim the final export", () => {
    const root = workspace([
      "projects/p/sources/reel-work/reel.mp4",
      "projects/p/sources/reel.fcpxml",
      "projects/p/exports/reel.mp4",
    ]);
    const assets = byPath(root);
    expect(assets.has("projects/p/sources/reel-work/reel.mp4")).toBe(false);
    expect(assets.get("projects/p/exports/reel.mp4")?.companionPreview).toBe("projects/p/sources/reel.fcpxml");
  });

  it("leaves work files out and pairs exports with final masters", () => {
    const root = workspace([
      "projects/p/sources/a-work/hero.svg",
      "projects/p/sources/a-work/notes.md",
      "projects/p/exports/a-work/frame.png",
      "projects/p/sources/hero.svg",
      "projects/p/exports/hero.png",
    ]);
    const assets = byPath(root);
    expect([...assets.keys()].filter((path) => path.includes("-work/"))).toEqual([]);
    expect(assets.get("projects/p/exports/hero.png")).toMatchObject({
      companionPreview: "projects/p/sources/hero.svg",
      sourceMaster: "projects/p/sources/hero.svg",
    });
  });

  it("never lets an assets/work copy claim or blur the final export", () => {
    const root = workspace([
      "projects/p/assets/work/hero.svg",
      "projects/p/assets/work/hero.png",
      "projects/p/sources/hero.svg",
      "projects/p/exports/hero.png",
    ]);
    const assets = byPath(root);
    expect(assets.get("projects/p/exports/hero.png")).toMatchObject({
      companionPreview: "projects/p/sources/hero.svg",
      sourceMaster: "projects/p/sources/hero.svg",
    });
    expect(assets.get("projects/p/assets/work/hero.png")?.assetRole).toBeUndefined();
    expect(assets.get("projects/p/assets/work/hero.png")?.sourceMaster).toBeUndefined();
  });

  it("never pairs an audio master with a same-stem image", () => {
    const root = workspace(["projects/p/sources/intro.wav", "projects/p/exports/intro.png"]);
    const assets = byPath(root);
    expect(assets.get("projects/p/sources/intro.wav")?.companionPreview).toBeUndefined();
    expect(assets.get("projects/p/exports/intro.png")?.assetRole).toBeUndefined();
  });
});
