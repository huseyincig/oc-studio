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
    require: (id: string) => (id === "@opencode/ui" ? ui : loadGui(id, ui, cache, dirname(resolved))),
  }, { filename: resolved });
  cache.set(resolved, mod.exports);
  return mod.exports;
}
const KINDS = ["badge", "row", "col", "box", "frame", "button", "segmented", "divider", "field", "splitPane", "loader", "image", "video", "embed", "dropZone", "dragItem", "select", "slider"];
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
const keys = (root: any): string[] => findAll(root, () => true).map((n) => n.props.key);
const flush = () => new Promise((done) => setTimeout(done, 0));

function makeEnv(state: Record<string, unknown> = {}, files: Record<string, unknown> = {}, services: Record<string, unknown> = {}) {
  const calls = { opens: [] as any[], seeks: [] as any[], menus: [] as any[] };
  const editor = () => { let value = ""; return { Text: () => value, SetText: (next: string) => { value = next; } }; };
  const all: Record<string, unknown> = {
    Video: { State: () => null, Seek: (...args: any[]) => calls.seeks.push(args), Pause: () => undefined },
    Menu: { OpenAsync: async (spec: any) => { calls.menus.push(spec); return null; } },
    Images: { LoadWorkspace: (path: string) => ({ path }), Load: (path: string) => ({ path }), State: () => null, Release: () => undefined },
    ...services,
  };
  const host: any = {
    state: { sessionId: "s1", assets: [], textPreviews: {}, activeProject: "all", ...state },
    editors: { path: editor(), compareA: editor(), compareB: editor() },
    t: (key: string) => key,
    fire: () => undefined,
    svc: (name: string) => all[name],
    requestOpen: async (request: any) => { calls.opens.push(request); return { ok: true }; },
    thumbFor: (path: string) => ({ path }),
    progressiveImage: (path: string) => ({ path }),
    readTextPreview: async (path: string) => {
      const key = load("rpc-helpers", "").workspaceCacheKey(host.state, path);
      host.state.textPreviews[key] = path in files
        ? { status: "loaded", ok: true, text: JSON.stringify(files[path]) }
        : { status: "error", ok: false, text: "" };
    },
  };
  const cache = new Map<string, unknown>();
  const ui = makeUi();
  const load = (name: string, folder = "modules") => loadGui(folder ? `${folder}/${name}.js` : `${name}.js`, ui, cache);
  return { host, calls, load };
}
const kindOf = (path: string) => /\.json$/.test(path) ? "document" : /\.(xcf|kra)$/.test(path) ? "master" : /\.mp4$/.test(path) ? "video" : /\.wav$/.test(path) ? "audio" : "image";
const asset = (path: string, extra: Record<string, unknown> = {}) => ({ path, kind: kindOf(path), ...extra });
const dir = "projects/p1/exports/";
const video = asset(dir + "reel.mp4", { width: 1080, height: 1920, durationSec: 15, sizeBytes: 2048 });
const render = (env: ReturnType<typeof makeEnv>, width: number) =>
  env.load("preview-module").renderPreview({}, env.host, "s1", { width, contentWidth: width });
const open = (path: string, assets: any[], files = {}, services = {}) => makeEnv({ previewPath: path, assets }, files, services);

describe("Preview header and actions", () => {
  it("titles the open file, badges its kind and offers both compare slots above the stage", () => {
    const tree = render(open(video.path, [video]), 440);
    expect(byKey(tree, "preview-heading").props.text).toBe("reel.mp4");
    expect(byKey(tree, "preview-kind-badge").props.text).toBe("Video");
    expect(byKey(tree, "preview-compare-a")).toBeTruthy();
    expect(byKey(tree, "preview-compare-b")).toBeTruthy();
    const order = keys(tree);
    expect(order.indexOf("preview-actions")).toBeLessThan(order.indexOf("preview-video"));
  });

  const loaded = async (env: ReturnType<typeof makeEnv>, width: number) => {
    render(env, width);
    await flush();
    return render(env, width);
  };

  it("splits into two columns only from 860px and scales the stage", async () => {
    const report = asset("projects/p1/qa/qa-report.json");
    const env = () => open(dir + "a.png", [asset(dir + "a.png", { sizeBytes: 10 }), asset(dir + "a-v2.png"), report]);
    const narrow = await loaded(env(), 700);
    expect(byKey(narrow, "preview-split")).toBeUndefined();
    const wide = await loaded(env(), 1100);
    expect(byKey(wide, "preview-col-main").props).toMatchObject({ grow: 3, minW: 0 });
    expect(byKey(wide, "preview-col-side").props).toMatchObject({ grow: 2, minW: 0 });
    expect(byKey(byKey(wide, "preview-col-side"), "preview-filmstrip")).toBeTruthy();
    expect(byKey(await loaded(env(), 440), "preview-image").props.h).toBe(300);
    expect(byKey(wide, "preview-image").props.h).toBeGreaterThan(440);
    expect(byKey(wide, "preview-image").props.h).toBeLessThanOrEqual(520);
  });

  it("exposes a visible Image actions button anchored to itself", async () => {
    const env = open(dir + "a.png", [asset(dir + "a.png")]);
    await byKey(await loaded(env, 440), "preview-image-actions-btn").props.onPress();
    expect(env.calls.menus[0].anchorKey).toBe("preview-image-actions-btn");
  });
});

describe("Spec sheet", () => {
  const sheet = (env: ReturnType<typeof makeEnv>, row: any, width = 700) =>
    env.load("preview-spec-sheet").renderSpecSheet(env.host, row, "meta", undefined, { width });

  it("tiles measured values and never invents FPS or codec", () => {
    const tree = sheet(makeEnv({ assets: [video] }), video);
    expect(byKey(tree, "meta-spec") ?? tree).toMatchObject({ props: { cols: 3 } });
    expect(byKey(tree, "meta-format-value").props.text).toBe("MP4");
    expect(byKey(tree, "meta-fps")).toBeUndefined();
    expect(byKey(tree, "meta-codec")).toBeUndefined();
  });

  const measuredFile = { path: video.path, fps: 30, codec: "H.264" };
  const reported = (qa?: Record<string, unknown>) => {
    const report = asset("projects/p1/qa/qa-report.json", qa ? { qa } : {});
    const env = makeEnv({ assets: [video, report] });
    const key = env.load("rpc-helpers", "").workspaceCacheKey(env.host.state, report.path);
    env.host.state.textPreviews[key] = { status: "loaded", ok: true, text: JSON.stringify({ files: [measuredFile] }) };
    return sheet(env, video);
  };

  it("reads FPS and codec from a hash-matched QA entry, not from a stale report", () => {
    const files = [{ ...measuredFile, hashStatus: "match" }];
    const tree = reported({ hashStatus: "verified", stale: false, files });
    expect(byKey(tree, "meta-fps-value").props.text).toBe("30");
    expect(byKey(tree, "meta-codec-value").props.text).toBe("H.264");
    const stale = reported({ hashStatus: "stale", stale: true, files });
    expect(byKey(stale, "meta-fps")).toBeUndefined();
    expect(byKey(stale, "meta-codec")).toBeUndefined();
  });

  it.each([
    ["an unannotated cached report", undefined],
    ["an unchecked entry", { hashStatus: "unverified", stale: false, files: [{ ...measuredFile, hashStatus: "unchecked" }] }],
    ["an entry without a hash status", { hashStatus: "unverified", stale: false, files: [measuredFile] }],
  ])("shows no FPS or codec from %s", (_name, qa) => {
    const tree = reported(qa);
    expect(byKey(tree, "meta-fps")).toBeUndefined();
    expect(byKey(tree, "meta-codec")).toBeUndefined();
  });
});

describe("Master preview", () => {
  const master = asset("projects/p1/designs/cover.kra", { companionPreview: dir + "cover.png" });
  const art = asset(dir + "cover.png", { sourceNewer: true, sourceMaster: master.path });

  it("warns when the source is newer, names the editor and sets compare slots", () => {
    const env = open(master.path, [master, art]);
    const tree = render(env, 440);
    expect(byKey(tree, "master-source-newer").props.variant).toBe("warning");
    expect(byKey(tree, "master-open-local").props.text).toBe("Open in Krita");
    byKey(tree, "master-compare-a").props.onPress();
    expect(env.host.state.compareA).toBe(art.path);
    expect(byKey(tree, "master-split")).toBeUndefined();
  });

  it("puts export and source side by side from 820px", async () => {
    const env = open(master.path, [master, art]);
    render(env, 900);
    await new Promise((done) => setTimeout(done, 0));
    const tree = render(env, 900);
    expect(byKey(tree, "master-split").props.cols).toBe(2);
    expect(byKey(byKey(tree, "master-companion-panel"), "master-companion-image")).toBeTruthy();
    expect(byKey(byKey(tree, "master-source-panel"), "master-open-local")).toBeTruthy();
  });
});

describe("Scene storyboard", () => {
  const shots = "projects/p1/research/scenes/reel/shots.json";
  const frame = "projects/p1/research/scenes/reel/shots/001.jpg";
  const rows = [
    { n: 1, start: 0, end: 3, frame: "shots/001.jpg" },
    { n: 2, start: 3, end: 7.5, frame: "../../../../secret.jpg", title: "Hook" },
  ];
  const assets = [video, asset(shots), asset(frame)];
  const board = (env: ReturnType<typeof makeEnv>, width = 700) =>
    env.load("preview-storyboard").renderStoryboard(env.host, "s1", video.path, { width });

  const final = asset("projects/p1/exports/final.mp4");
  const attached = async (path: string, data: unknown, others: string[] = []) => {
    const env = makeEnv({ assets: [final, asset(path), ...others.map((other) => asset(other))] }, { [path]: data });
    const draw = () => env.load("preview-storyboard").renderStoryboard(env.host, "s1", final.path, { width: 700 });
    draw();
    await flush();
    return draw() !== null;
  };

  it.each([
    ["an unrelated reference folder", "projects/p1/research/scenes/reference/shots.json", rows],
    ["a generic research file", "projects/p1/research/shots.json", rows],
    ["another declared video", "projects/p1/exports/shots.json", { source: "research/reference.mp4", scenes: rows }],
    ["a same-named video elsewhere", "projects/p1/research/shots.json", { source: "research/final.mp4", scenes: rows }],
  ])("does not attach %s", async (_name, path, data) => {
    expect(await attached(path, data)).toBe(false);
  });

  it.each([
    ["the video stem in the file name", "projects/p1/research/final-shots.json", rows],
    ["a folder named after the video", "projects/p1/research/scenes/final/shots.json", rows],
    ["a project-relative source", "projects/p1/research/shots.json", { source: "exports/final.mp4", scenes: rows }],
    ["a workspace-relative video", "projects/p1/research/shots.json", { video: final.path, scenes: rows }],
    ["a bare file name", "projects/p1/research/shots.json", { file: "final.mp4", scenes: rows }],
    ["a source relative to the JSON", "projects/p1/research/shots.json", { asset: "../exports/final.mp4", scenes: rows }],
    ["the only video in its folder", "projects/p1/exports/shots.json", rows],
  ])("attaches by %s", async (_name, path, data) => {
    expect(await attached(path, data)).toBe(true);
  });

  it("does not guess between two videos in one folder", async () => {
    expect(await attached("projects/p1/exports/shots.json", rows, ["projects/p1/exports/teaser.mp4"])).toBe(false);
  });

  it("allocates no image handle during storyboard or quick-pick renders", async () => {
    const loads: string[] = [];
    const Images = {
      LoadWorkspace: (path: string) => { loads.push(path); return { path }; },
      Load: (url: string) => { loads.push(url); return { url }; },
      State: () => null, Release: () => undefined,
    };
    const poster = "data:image/jpeg;base64,/9j/AAAA";
    const image = asset("projects/p1/exports/cover.png");
    const clip = asset("projects/p1/exports/clip.mp4", { videoPosterDataUrl: poster });
    const env = makeEnv({ assets: [...assets, image, clip] }, { [shots]: rows }, { Images });
    env.host.thumbFor = env.host.progressiveImage = (path: string) => { loads.push(path); return { path }; };
    const gallery = () => env.load("preview-quick-picks").renderQuickPickGallery(env.host, "s1", env.host.state, { width: 700 });
    board(env);
    await flush();
    loads.length = 0;
    board(env);
    gallery();
    expect(loads).toEqual([]);
    await flush();
    expect(loads).toEqual(expect.arrayContaining([frame, image.path, poster]));
    loads.length = 0;
    expect(byKey(board(env), "preview-scene-0-image").props.image.path).toBe(frame);
    expect(findAll(gallery(), (n) => n.kind === "image").length).toBe(2);
    expect(loads).toEqual([]);
  });

  it("is absent without a scene file, for another video's file and for invalid rows", async () => {
    expect(board(makeEnv({ assets: [video] }))).toBeNull();
    const other = "projects/p1/research/teaser-scenes.json";
    const foreign = makeEnv({ assets: [video, asset(other)] }, { [other]: rows });
    expect(board(foreign)).toBeNull();
    const bad = makeEnv({ assets }, { [shots]: [{ n: 1, start: 5, end: 2 }] });
    board(bad);
    await flush();
    expect(board(bad)).toBeNull();
  });

  it("shows real frames and times, then seeks and opens the selected scene", async () => {
    const env = makeEnv({ assets, videoId: "v1", videoSrc: video.path }, { [shots]: rows });
    expect(board(env)).toBeNull();
    await flush();
    board(env);
    await flush();
    const tree = board(env);
    expect(byKey(tree, "preview-storyboard-grid").props.cols).toBe(4);
    expect(byKey(board(env, 400), "preview-storyboard-grid").props.cols).toBe(2);
    expect(byKey(tree, "preview-scene-0-time").props.text).toBe("00:00–00:03");
    expect(byKey(tree, "preview-scene-0-name").props.text).toBe("Scene 1");
    expect(byKey(tree, "preview-scene-1-name").props.text).toBe("Hook");
    expect(byKey(tree, "preview-scene-0-image").props.image.path).toBe(frame);
    expect(byKey(tree, "preview-scene-1-icon")).toBeTruthy();
    byKey(tree, "preview-scene-0").props.onPress();
    const selected = board(env);
    byKey(selected, "preview-storyboard-jump").props.onPress();
    await byKey(selected, "preview-storyboard-open-frame").props.onPress();
    expect(env.calls.seeks).toEqual([["v1", 0]]);
    expect(env.calls.opens[0].path).toBe(frame);
  });
});

describe("Quick picks", () => {
  it("adds duration, meta and compare actions, with responsive columns", () => {
    const env = makeEnv({ assets: [video] });
    const gallery = (width: number) => env.load("preview-quick-picks").renderQuickPickGallery(env.host, "s1", env.host.state, { width });
    expect([360, 500, 700, 950].map((w) => byKey(gallery(w), "preview-quick-picks").props.cols)).toEqual([1, 2, 3, 4]);
    const tree = gallery(700);
    expect(byKey(tree, "preview-quick-pick-duration-0").props.text).toBe("00:15");
    expect(byKey(tree, "preview-quick-pick-meta-0").props.text).toBe("MP4 · 1080×1920");
    expect(byKey(tree, "asset-qa-badge")).toBeUndefined();
    byKey(tree, "preview-pick-a-0").props.onPress();
    expect(env.host.state.compareA).toBe(video.path);
    expect(byKey(tree, "preview-pick-more-0").props.text).toBe("…");
  });

  it("offers area filters above the grid without changing the default list", () => {
    const env = makeEnv({ assets: [video] });
    const tree = env.load("preview-quick-picks").renderQuickPickGallery(env.host, "s1", env.host.state, { width: 320 });
    const order = keys(tree);
    expect(order.indexOf("preview-area-filters")).toBeGreaterThan(-1);
    expect(order.indexOf("preview-area-filters")).toBeLessThan(order.indexOf("preview-quick-picks"));
    expect(byKey(tree, "preview-quick-pick-0")).toBeTruthy();
  });
});

describe("Compare", () => {
  const a = asset(dir + "a.png", { width: 1080, height: 1920, sizeBytes: 2048 });
  const b = asset(dir + "b.png");
  const compare = (state: Record<string, unknown>, width: number) => {
    const env = makeEnv({ assets: [a, b], compareA: a.path, compareB: b.path, ...state });
    return env.load("compare-module").renderCompare({}, env.host, "s1", { width, contentWidth: width });
  };

  it("puts the mode switch first and pills resolved files", () => {
    const card = byKey(compare({}, 700), "compare-controls-card");
    expect(card.children.filter(Boolean)[0].props.key).toBe("compare-mode-row");
    expect(byKey(card, "compare-file-a-type").props.text).toBe("PNG");
    expect(byKey(card, "compare-file-a-name").props.text).toBe("a.png");
    expect(byKey(card, "compare-file-a-info").props.text).toBe("1080×1920 · 2 KB");
  });

  it("scales the curtain stage with the pane", () => {
    const height = (width: number) => byKey(compare({ compareMode: "curtain" }, width), "compare-curtain-stage").props.h;
    expect(height(440)).toBe(320);
    expect(height(900)).toBeGreaterThan(440);
    expect(height(1600)).toBe(540);
  });
});

describe("Series collage tiles", () => {
  const seriesCard = (folder: string, env: ReturnType<typeof makeEnv>, thumbHandle: (host: any, path: string) => unknown, count = 3, ext = "png") => {
    const groups = env.load("assets-groups");
    const series = groups.groupDeliverableSeries(Array.from({ length: count }, (_, i) => asset(`${folder}page-0${i + 1}.${ext}`)), env.host.state);
    return groups.renderGroupCard(env.host, "s1", series[0], { thumbHandle });
  };
  const handle = (_host: any, path: string) => ({ path });
  const key = "asset-series-exports/page/page-01.png";

  it("lays the collage out as two flex rows of two tiles without a nested grid", () => {
    const card = seriesCard("exports/page/", makeEnv(), handle, 4);
    const grid = byKey(card, "asset-series-grid");
    expect(grid.kind).toBe("col");
    expect(grid.props).toMatchObject({ w: "full", minW: 0, gap: 3 });
    expect(grid.children.map((row: any) => [row.kind, row.props.key])).toEqual([["row", key + "-row-0"], ["row", key + "-row-1"]]);
    for (const row of grid.children) expect(row.props).toMatchObject({ w: "full", minW: 0, gap: 3 });
    expect(grid.children.map((row: any) => row.children.map((tile: any) => tile.props.key))).toEqual([
      [key + "-tile-0", key + "-tile-1"], [key + "-tile-2", key + "-tile-3"],
    ]);
    for (const tile of grid.children.flatMap((row: any) => row.children)) {
      expect(tile.props).toMatchObject({ grow: 1, shrink: true, minW: 0, h: 64, fill: "surface-2", border: "border-weak", radius: 4, clip: true });
    }
    expect(findAll(card, (n) => n.props.cols !== undefined)).toEqual([]);
  });

  it("cover-fills image tiles without flex centering and centers only fallback tiles", () => {
    const card = seriesCard("exports/page/", makeEnv(), handle);
    for (const index of [0, 1, 2]) {
      const tile = byKey(card, `${key}-tile-${index}`);
      expect(tile.props.align).toBeUndefined();
      expect(tile.props.justify).toBeUndefined();
      expect(tile.children[0].props).toMatchObject({ key: `${key}-image-${index}`, fit: "cover", w: "full", h: 64, radius: 4 });
    }
    expect(byKey(card, key + "-tile-3").props).toMatchObject({ align: "center", justify: "center" });
    expect(byKey(card, key + "-tile-3").children).toEqual([]);
  });

  it("contains vector frames instead of cropping them", () => {
    const card = seriesCard("exports/page/", makeEnv(), handle, 3, "svg");
    expect(byKey(card, "asset-series-exports/page/page-01.svg-image-0").props.fit).toBe("contain");
  });

  it("keeps tile and row keys unique across cards", () => {
    const env = makeEnv();
    const cards = ["exports/page/", "sources/page/"].map((folder) => seriesCard(folder, env, handle));
    const tileKeys = cards.flatMap((card) => keys(card).filter((entry) => /-(row|tile|image|icon)-\d$/.test(String(entry))));
    expect(tileKeys).toHaveLength(4 + 8 + 6);
    expect(new Set(tileKeys).size).toBe(tileKeys.length);
  });

  it("keeps the overflow badge and the pinned QA and compare marks", () => {
    const env = makeEnv({ compareA: "exports/page/page-02.png", compareB: "exports/page/page-05.png" });
    const groups = env.load("assets-groups");
    const rows = [1, 2, 3, 4, 5, 6].map((n) => asset(`exports/page/page-0${n}.png`, { qa: { verdict: "pass", hashStatus: "verified" } }));
    const card = groups.renderGroupCard(env.host, "s1", groups.groupDeliverableSeries(rows, env.host.state)[0], { thumbHandle: handle });
    expect(byKey(byKey(card, key + "-tile-3"), "asset-series-more").props.text).toBe("+2");
    const collage = byKey(card, "asset-series-collage");
    expect(byKey(collage, "asset-qa-badge").props.variant).toBe("success");
    expect(byKey(collage, "asset-a-badge").props.text).toBe("A");
    expect(byKey(collage, "asset-b-badge").props.text).toBe("B");
  });

  it("falls back to a centered icon when a frame has no handle", () => {
    const card = seriesCard("exports/page/", makeEnv(), () => null);
    expect(byKey(card, key + "-icon-0").props.name).toBe("photo");
    expect(byKey(card, key + "-tile-0").props).toMatchObject({ align: "center", justify: "center" });
  });

  it("swaps a failed decode for the photo icon and gives every image a fallback node", async () => {
    let state: { status: string; error?: string } = { status: "loaded" };
    const Images = { LoadWorkspace: (path: string) => ({ path }), State: () => state, Release: () => undefined };
    const env = makeEnv({}, {}, { Images });
    const cache = env.load("media-cache", "shell");
    const thumb = (host: any, path: string) => cache.viewImage(host, path, "thumb").handle;
    const card = () => seriesCard("exports/page/", env, thumb);
    card();
    await flush();
    const image = byKey(card(), key + "-image-0");
    expect(image.children).toMatchObject({ kind: "icon", props: { key: key + "-fallback-0", name: "photo", size: 18 } });
    state = { status: "failed", error: "decode failed" };
    const failed = card();
    expect(byKey(failed, key + "-image-0")).toBeUndefined();
    expect(byKey(failed, key + "-icon-0").props.name).toBe("photo");
    expect(byKey(failed, key + "-tile-0").props).toMatchObject({ align: "center", justify: "center" });
  });
});

describe("Series master frames", () => {
  const names = ["page-1-cover", "page-2-restoration", "page-3-studio"];
  const loadedBy = async (assets: any[]) => {
    const loads: string[] = [];
    const Images = { LoadWorkspace: (path: string) => { loads.push(path); return { path }; }, State: () => null, Release: () => undefined };
    const env = makeEnv({ assets, assetView: "grid", assetSeriesView: "grouped" }, {}, { Images });
    const draw = () => env.load("assets-module").renderAssets({}, env.host, "s1", { width: 440 });
    draw();
    await flush();
    return { loads, tree: draw() };
  };
  const masters = (extra: (name: string) => Record<string, unknown>) =>
    names.map((name) => asset(`sources/${name}.svg`, { assetRole: "master", ...extra(name) }));

  it("never rasterizes an unpaired SVG master", async () => {
    const { loads, tree } = await loadedBy(masters(() => ({})));
    const key = "asset-series-sources/page-1-cover.svg";
    expect(loads).toEqual([]);
    expect(byKey(tree, key + "-icon-0").props.name).toBe("photo");
    expect(byKey(tree, "asset-series-open")).toBeTruthy();
  });

  it("thumbnails the raster companion of a paired master", async () => {
    const { loads, tree } = await loadedBy(masters((name) => ({ companionPreview: `exports/${name}.png` })));
    const key = "asset-series-sources/page-1-cover.svg";
    expect(loads).toEqual(names.map((name) => `exports/${name}.png`));
    expect(byKey(tree, key + "-image-0").props).toMatchObject({ fit: "cover", label: "page-1-cover.svg" });
    expect(byKey(tree, "asset-series-press").props.help).toBe("sources/page-1-cover.svg");
  });
});

describe("Filmstrip and quick-pick master thumbnails", () => {
  const rendered = async (assets: any[], draw: (env: ReturnType<typeof makeEnv>) => any) => {
    const loads: string[] = [];
    const Images = { LoadWorkspace: (path: string) => { loads.push(path); return { path }; }, State: () => null, Release: () => undefined };
    const env = makeEnv({ assets }, {}, { Images });
    env.host.thumbFor = env.host.progressiveImage = (path: string) => { loads.push(path); return { path }; };
    draw(env);
    await flush();
    const tree = draw(env);
    await flush();
    return { loads: [...loads].sort(), tree };
  };
  const strip = (assets: any[]) =>
    rendered(assets, (env) => env.load("preview-filmstrip").renderFilmstrip(env.host, "s1", assets[0].path, { width: 440 }));
  const picks = (assets: any[]) =>
    rendered(assets, (env) => env.load("preview-quick-picks").renderQuickPickGallery(env.host, "s1", env.host.state, { width: 700 }));
  const shown = (tree: any) => findAll(tree, (n) => n.kind === "image").map((n) => n.props.image.path).sort();
  const pages = ["page-1-cover", "page-2-restoration", "page-3-studio"];

  it.each([
    ["sources/ SVGs without a role", "sources", "svg", {}],
    ["sources/ SVGs with the master role", "sources", "svg", { assetRole: "master" }],
    ["master-role SVGs outside sources/", "exports", "svg", { assetRole: "master" }],
    ["native masters", "sources", "kra", {}],
  ])("filmstrip never loads unpaired %s", async (_name, folder, ext, extra) => {
    const { loads, tree } = await strip(pages.map((name) => asset(`${folder}/${name}.${ext}`, extra)));
    expect(loads).toEqual([]);
    expect(findAll(tree, (n) => /^preview-film-tile-\d+-icon$/.test(String(n.props.key)))).toHaveLength(3);
  });

  it("filmstrip thumbnails only the raster companion of a paired master", async () => {
    const { loads, tree } = await strip(pages.map((name) => asset(`sources/${name}.svg`, { companionPreview: `exports/${name}.png` })));
    expect(loads).toEqual(pages.map((name) => `exports/${name}.png`));
    expect(shown(tree)).toEqual(loads);
  });

  it("filmstrip refuses a vector companion and a source-master backlink", async () => {
    const { loads } = await strip([
      asset("sources/page-1-cover.svg", { companionPreview: "sources/page-1-cover-flat.svg" }),
      asset("sources/page-2-restoration.svg", { sourceMaster: "sources/page-1-cover.svg" }),
    ]);
    expect(loads).toEqual([]);
  });

  it("filmstrip still loads non-master deliverable SVGs", async () => {
    const paths = ["deliverables/north-label.svg", "deliverables/north-label-v2.svg"];
    const { loads, tree } = await strip(paths.map((path) => asset(path)));
    expect(loads).toEqual([...paths].sort());
    expect(shown(tree)).toEqual(loads);
  });

  it("quick picks skip raw SVG masters but keep companions and ordinary SVG deliverables", async () => {
    const { loads, tree } = await picks([
      asset("sources/page-1-cover.svg"),
      asset("deliverables/unpaired.svg", { assetRole: "master" }),
      asset("deliverables/vector-pair.svg", { assetRole: "master", companionPreview: "sources/vector-pair.svg" }),
      asset("deliverables/paired.svg", { assetRole: "master", companionPreview: "exports/paired.png" }),
      asset("deliverables/north-label.svg"),
    ]);
    expect(loads).toEqual(["deliverables/north-label.svg", "exports/paired.png"]);
    expect(shown(tree)).toEqual(loads);
  });
});

describe("Assets", () => {
  it("releases memoized images before a manual refresh", async () => {
    const env = makeEnv({ assets: [video] });
    const order: string[] = [];
    env.host.releaseImages = () => { order.push("release"); };
    env.host.refreshAssets = async () => { order.push("refresh"); };
    const tree = env.load("assets-module").renderAssets({}, env.host, "s1", { width: 440 });
    expect(order).toEqual([]);
    await byKey(tree, "assets-refresh").props.onPress();
    expect(order).toEqual(["release", "refresh"]);
  });

  it("offers a visible menu button, duration badge and area subtitle", async () => {
    for (const view of ["list", "grid", "cards"]) {
      const env = makeEnv({ assets: [video], assetView: view });
      const tree = env.load("assets-module").renderAssets({}, env.host, "s1", { width: 440 });
      const more = `asset-more-${video.path}`;
      expect(byKey(tree, more).props.text).toBe("…");
      expect(byKey(tree, "asset-duration-badge").props.text).toBe("00:15");
      await byKey(tree, more).props.onPress();
      expect(env.calls.menus[0].anchorKey).toBe(more);
      if (view !== "list") continue;
      const subtitle = byKey(tree, "asset-path");
      expect(subtitle.props.text).toBe("Exports / p1");
      expect(subtitle.props.help).toBe(video.path);
    }
  });

  it("badges the area on a series card", () => {
    const env = makeEnv();
    const groups = env.load("assets-groups");
    const series = groups.groupDeliverableSeries([1, 2, 3].map((n) => asset(`${dir}slide-0${n}.png`)), env.host.state);
    const card = groups.renderGroupCard(env.host, "s1", series[0], { thumbHandle: () => null });
    expect(byKey(card, "asset-series-area").props.text).toBe("Exports");
  });
});
