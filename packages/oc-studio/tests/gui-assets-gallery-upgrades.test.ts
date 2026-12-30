import { readFileSync } from "node:fs";
import { dirname, isAbsolute, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { runInNewContext } from "node:vm";
import { describe, expect, it } from "vitest";

const guiDir = join(dirname(fileURLToPath(import.meta.url)), "..", "gui-experimental");
function loadGui(entry: string, ui: unknown, cache: Map<string, unknown>, fromDir: string = guiDir): any {
  const resolved = isAbsolute(entry) ? entry : resolve(fromDir, entry);
  if (cache.has(resolved)) return cache.get(resolved);
  const mod = { exports: {} as any };
  runInNewContext(readFileSync(resolved, "utf8"), {
    module: mod, exports: mod.exports, console, setTimeout, clearTimeout,
    require: (id: string) => {
      if (id === "@opencode/ui") return ui;
      if (id.startsWith(".")) return loadGui(id, ui, cache, dirname(resolved));
      throw new Error(`Unexpected GUI require: ${id}`);
    },
  }, { filename: resolved });
  cache.set(resolved, mod.exports);
  return mod.exports;
}
const KINDS = ["badge", "row", "col", "box", "frame", "button", "segmented", "divider", "field", "loader", "image", "dragItem"];
function makeUi(): any {
  const ui: any = {
    text: (text: any, props?: any) => ({ kind: "text", props: { ...(props || {}), text }, children: [] }),
    icon: (name: any, props?: any) => ({ kind: "icon", props: { ...(props || {}), name }, children: [] }),
  };
  for (const kind of KINDS) ui[kind] = (props: any, children?: any) => ({ kind, props: props || {}, children: children || [] });
  return ui;
}
function findAll(root: any, predicate: (node: any) => boolean, out: any[] = []): any[] {
  if (Array.isArray(root)) { root.forEach((entry) => findAll(entry, predicate, out)); return out; }
  if (!root || typeof root !== "object") return out;
  if (predicate(root)) out.push(root);
  findAll(root.children, predicate, out);
  return out;
}
const byKey = (root: any, key: string): any => findAll(root, (n) => n.props.key === key)[0];
const images = (root: any): any[] => findAll(root, (n) => n.kind === "image");

function makeEnv(state: Record<string, unknown> = {}) {
  const calls = { opens: [] as any[], loads: [] as string[], fires: 0 };
  const service = {
    Load: (src: string) => { calls.loads.push(src); return { url: src }; },
    LoadWorkspace: (src: string) => ({ path: src }),
    Release: () => {},
  };
  const host: any = {
    state: { sessionId: "s1", assets: [], activeProject: "all", ...state },
    editors: {},
    t: (key: string) => key,
    fire: () => { calls.fires += 1; },
    svc: (name: string) => (name === "Images" ? service : null),
    requestOpen: async (request: any) => { calls.opens.push(request); return { ok: true }; },
    thumbFor: (path: string) => ({ path }),
  };
  const cache = new Map<string, unknown>();
  const ui = makeUi();
  const load = (name: string) => loadGui(name, ui, cache);
  const render = (width = 800) => load("modules/assets-module.js").renderAssets({}, host, "s1", { width, isWide: width >= 640, isCompact: width < 440 });
  // Workspace thumbnails load after the first render.
  const settled = async () => { render(); await new Promise((done) => setTimeout(done, 0)); return render(); };
  return { host, calls, load, render, settled };
}
const asset = (path: string, extra: Record<string, unknown> = {}) => ({
  path, kind: /\.mp4$/.test(path) ? "video" : /\.md$/.test(path) ? "document" : "image", ...extra,
});
const dir = "projects/p1/exports/carousel-01-tr/";
const slides = (count: number, extra: (n: number) => Record<string, unknown> = () => ({})) =>
  Array.from({ length: count }, (_, i) => asset(`${dir}slide-0${i + 1}.png`, extra(i + 1)));
const passed = { qa: { verdict: "pass", hashStatus: "verified", stale: false, files: [] } };

describe("image data URLs", () => {
  it("keeps isUrlLike http(s)-only", () => {
    const { isUrlLike } = makeEnv().load("shell/rpc-helpers.js");
    expect(isUrlLike("https://example.com/a.png")).toBe(true);
    for (const value of ["data:image/jpeg;base64,AAAA", "data:image/png;base64,AAAA", "data:text/html,<b>x</b>", "exports/a.png"]) {
      expect(isUrlLike(value)).toBe(false);
    }
  });

  it("accepts only bounded, well-formed JPEG data URLs as rasters", () => {
    const { isRasterDataUrl } = makeEnv().load("shell/rpc-helpers.js");
    const prefix = "data:image/jpeg;base64,";
    expect(isRasterDataUrl(prefix + "/9j/AA==")).toBe(true);
    expect(isRasterDataUrl(prefix + "A".repeat(70000 - prefix.length))).toBe(true);
    for (const value of [prefix + "A".repeat(70000), prefix, prefix + "AA<b>", prefix + "AAAA\n", "data:image/png;base64,AAAA", "https://example.com/a.jpg", undefined]) {
      expect(isRasterDataUrl(value)).toBe(false);
    }
  });

  it("loads a poster through Images.Load and never through the workspace loader", () => {
    const env = makeEnv();
    env.load("shell/media-cache.js").thumbFor(env.host.svc, "data:image/jpeg;base64,AAAA");
    expect(env.calls.loads).toEqual(["data:image/jpeg;base64,AAAA"]);
  });
});

describe("QA verdict versus file integrity", () => {
  const cases: [string, Record<string, unknown>, string | null, string?][] = [
    ["pass", passed, "QA Pass", "success"],
    ["fail", { qa: { verdict: "fail", hashStatus: "verified" } }, "QA Failed", "danger"],
    ["incomplete", { qa: { verdict: "incomplete", hashStatus: "verified" } }, "QA Incomplete", "warning"],
    ["hash-only", { qa: { hashStatus: "verified" } }, "Integrity ✓", "neutral"],
    ["receipt", {}, "Delivered", "neutral"],
    ["receipt-unhashed", { qa: { verdict: "pass", hashStatus: "unverified" } }, "Delivered", "neutral"],
    ["receipt-stale", { qa: { hashStatus: "stale" } }, "Stale", "warning"],
    ["stale-flag", { qa: { verdict: "pass", hashStatus: "verified", stale: true } }, "Stale", "warning"],
    ["stale-hash", { qa: { verdict: "pass", hashStatus: "stale" } }, "Stale", "warning"],
    ["unhashed-pass", { qa: { verdict: "pass", hashStatus: "unverified" } }, null],
    // Live rows: the state normalizer keeps the server verdict only on `raw`.
    ["raw-verdict", { qa: { hashStatus: "verified" }, raw: { qa: { verdict: "pass" } } }, "QA Pass", "success"],
  ];

  it.each(cases)("shows an honest badge for %s", (name, extra, text, variant) => {
    const path = `exports/${name}.png`;
    const continuity = name.startsWith("receipt") ? { verifiedDeliverables: [{ path, agent: "art-director" }] } : null;
    for (const assetView of ["grid", "cards", "list"]) {
      const tree = makeEnv({ assets: [asset(path, extra)], assetView, continuity }).render();
      const badge = byKey(tree, "asset-qa-badge");
      if (!text) { expect(badge).toBeUndefined(); continue; }
      expect(badge.props).toMatchObject({ text, variant });
      if (assetView !== "list") expect(byKey(tree, "asset-qa-pin").props.pin).toEqual({ top: 6, right: 6 });
    }
  });

  it("pins the kind chip and Compare marks on the thumbnail", async () => {
    const tree = await makeEnv({ assets: [asset("exports/a.png")], compareA: "exports/a.png" }).settled();
    expect(byKey(tree, "asset-kind-pin").props.pin).toEqual({ top: 6, left: 6 });
    expect(byKey(tree, "asset-compare-pin").props.pin).toEqual({ bottom: 6, right: 6 });
    expect(findAll(tree, (n) => n.props.key === "asset-a-badge")).toHaveLength(1);
  });
});

describe("video posters", () => {
  const poster = "data:image/jpeg;base64,/9j/AAAA";

  it.each(["grid", "cards", "list"])("renders the extracted frame in %s view", async (assetView) => {
    const env = makeEnv({ assets: [asset("exports/intro.mp4", { videoPosterDataUrl: poster })], assetView });
    expect(images(env.render())).toHaveLength(0);
    expect(env.calls.loads).toEqual([]);
    const tree = await env.settled();
    expect(images(tree)).toHaveLength(1);
    expect(images(tree)[0].props.image.url).toBe(poster);
    expect(env.calls.loads).toEqual([poster]);
    if (assetView !== "list") expect(byKey(tree, "asset-kind-chip").props.name).toBe("outline-video");
  });

  it.each([
    { videoPosterDataUrl: undefined },
    { videoPosterDataUrl: "data:text/html,<b>x</b>" },
    // The unnormalized row must not bypass the state size cap.
    { raw: { videoPosterDataUrl: poster } },
  ])("keeps the video icon for %j", (extra) => {
    const env = makeEnv({ assets: [asset("exports/intro.mp4", extra)] });
    const tree = env.render();
    expect(images(tree)).toHaveLength(0);
    expect(byKey(tree, "asset-card-icon").props.name).toBe("outline-video");
    expect(env.calls.loads).toEqual([]);
  });
});

describe("carousel series groups", () => {
  const group = (assets: any[]) => makeEnv().load("modules/assets-groups.js").groupDeliverableSeries(assets);

  it("groups a series and leaves short sets, other kinds and other folders standalone", () => {
    const entries = group([
      ...slides(7).reverse(), asset("exports/duo-1.png"), asset("exports/duo-2.png"), asset("exports/solo.png"),
      asset(`${dir}slide-09.mp4`), asset(`${dir}notes-1.md`), asset("exports/slide-01.png"),
    ]);
    expect(entries).toHaveLength(7);
    expect(entries[0]).toMatchObject({ series: true, path: `${dir}slide-01.png`, title: "carousel-01-tr/slide" });
    expect(entries[0].frames).toHaveLength(7);
    expect(entries.slice(1).some((entry: any) => entry.series)).toBe(false);
  });

  it("counts versions of one slide as a single frame", () => {
    const versions = ["slide-01-v1", "slide-01-v2", "slide-02"].map((n) => asset(`exports/${n}.png`));
    expect(group(versions).some((entry: any) => entry.series)).toBe(false);
  });

  it.each([
    ["stale", { qa: { verdict: "pass", hashStatus: "stale" } }],
    ["fail", { qa: { verdict: "fail", hashStatus: "verified" } }],
    ["incomplete", { qa: { verdict: "incomplete", hashStatus: "verified" } }],
    ["integrity", { qa: { hashStatus: "verified" } }],
    ["", {}],
    ["pass", passed],
  ])("aggregates to the worst member: %j", (status, last) => {
    expect(group(slides(4, (n) => (n === 4 ? last : passed)))[0].status).toBe(status);
  });

  it("ranks stale above fail", () => {
    const entries = group(slides(3, (n) => ({ qa: n === 1 ? { verdict: "fail" } : { hashStatus: "stale" } })));
    expect(entries[0].status).toBe("stale");
  });

  it.each(["grid", "cards", "list"])("renders a 2×2 collage with overflow in %s view and opens the first slide", async (assetView) => {
    const env = makeEnv({ assets: slides(7, () => passed), assetView });
    const tree = await env.settled();
    const collage = byKey(tree, "asset-series-collage");
    const grid = byKey(collage, "asset-series-grid");
    expect(grid.kind).toBe("col");
    expect(grid.props.cols).toBeUndefined();
    expect(grid.children.map((row: any) => row.kind)).toEqual(["row", "row"]);
    expect(grid.children.map((row: any) => row.children.map((tile: any) => images(tile).map((n) => n.props.image.path.slice(dir.length))))).toEqual([
      [["slide-01.png"], ["slide-02.png"]],
      [["slide-03.png"], ["slide-04.png"]],
    ]);
    expect(images(collage).map((n) => n.props.image.path.slice(dir.length))).toEqual(["slide-01.png", "slide-02.png", "slide-03.png", "slide-04.png"]);
    expect(byKey(collage, "asset-series-more").props.text).toBe("+3");
    expect(byKey(collage, "asset-series-count").props.text).toBe("7 frames");
    expect(byKey(collage, "asset-qa-badge").props.text).toBe("QA Pass");
    expect(byKey(tree, "assets-count").props.text).toBe("7 assets");
    expect(byKey(tree, "assets-pager-note")).toBeUndefined();
    await byKey(tree, "asset-series-press").props.onPress();
    await byKey(tree, "asset-series-open").props.onPress();
    expect(env.calls.opens.map((r) => r.path)).toEqual([`${dir}slide-01.png`, `${dir}slide-01.png`]);
  });

  it("toggles between the grouped view and all files", async () => {
    const env = makeEnv({ assets: slides(3), assetPage: 2 });
    const toggle = byKey(env.render(), "assets-series-toggle");
    expect(toggle.props).toMatchObject({ text: "Show all files", pressed: true });
    toggle.props.onPress();
    const all = await env.settled();
    expect(env.host.state.assetPage).toBe(0);
    expect(byKey(all, "asset-series-collage")).toBeUndefined();
    expect(images(all)).toHaveLength(3);
    expect(byKey(all, "assets-series-toggle").props.text).toBe("Group series");
  });

  it("stays ungrouped by default outside finished outputs and hides the toggle without a series", () => {
    const photos = [1, 2, 3].map((n) => asset(`assets/photo-${n}.png`));
    const tree = makeEnv({ assets: photos }).render();
    expect(byKey(tree, "asset-series-collage")).toBeUndefined();
    expect(byKey(tree, "assets-series-toggle").props.pressed).toBe(false);
    expect(byKey(makeEnv({ assets: slides(2) }).render(), "assets-series-toggle")).toBeUndefined();
  });
});

describe("layout and render purity", () => {
  it.each([320, 800])("stays contained at %ipx without side effects", (width) => {
    for (const assetView of ["grid", "cards", "list"]) {
      const assets = [...slides(7, () => passed), asset("exports/a-very-long-deliverable-name-for-layout.mp4")];
      const env = makeEnv({ assets, assetView });
      const before = JSON.stringify(env.host.state.assets);
      const tree = env.render(width);
      expect(byKey(tree, "assets-root-col").props).toMatchObject({ w: "full", minW: 0 });
      expect(byKey(tree, "asset-series-" + dir + "slide-01.png").props).toMatchObject({ w: "full", minW: 0, clip: true });
      expect(env.calls).toEqual({ opens: [], loads: [], fires: 0 });
      expect(env.host.state.assetSeriesView).toBeUndefined();
      expect(JSON.stringify(env.host.state.assets)).toBe(before);
    }
  });
});
