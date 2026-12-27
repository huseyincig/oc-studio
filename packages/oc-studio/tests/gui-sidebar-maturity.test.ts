import { readFileSync } from "node:fs";
import { dirname, isAbsolute, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { runInNewContext } from "node:vm";
import { describe, expect, it } from "vitest";

const guiDir = join(dirname(fileURLToPath(import.meta.url)), "..", "gui-experimental");

function loadGui(entry: string, ui: any, cache: Map<string, unknown>, fromDir: string = guiDir): any {
  const resolved = isAbsolute(entry) ? entry : resolve(fromDir, entry);
  if (cache.has(resolved)) return cache.get(resolved);
  const mod = { exports: {} as any };
  runInNewContext(readFileSync(resolved, "utf8"), {
    module: mod, exports: mod.exports, console, setTimeout, clearTimeout,
    require: (id: string) => id === "@opencode/ui" ? ui : loadGui(id, ui, cache, dirname(resolved)),
  }, { filename: resolved });
  cache.set(resolved, mod.exports);
  return mod.exports;
}

function makeUi(): any {
  const node = (kind: string) => (props: any, children?: any) => ({ kind, props: props || {}, children: children || [] });
  const ui: any = {
    text: (text: any, props?: any) => ({ kind: "text", props: { ...(props || {}), text }, children: [] }),
    icon: (name: any, props?: any) => ({ kind: "icon", props: { ...(props || {}), name }, children: [] }),
    hex: (value: any) => ({ color: String(value) }),
  };
  for (const kind of ["badge", "row", "col", "button", "segmented", "divider", "field", "tabs", "loader", "image",
    "video", "box", "frame", "dragItem", "canvas", "virtualList", "splitPane"]) ui[kind] = node(kind);
  return ui;
}

function findAll(root: any, predicate: (node: any) => boolean, out: any[] = []): any[] {
  if (!root || typeof root !== "object") return out;
  if (Array.isArray(root)) { root.forEach((entry) => findAll(entry, predicate, out)); return out; }
  if (predicate(root)) out.push(root);
  findAll(root.children, predicate, out);
  return out;
}
const byKey = (root: any, key: string): any => findAll(root, (n) => n.props?.key === key)[0];
const images = (root: any): any[] => findAll(root, (n) => n.kind === "image");
const settle = () => new Promise((done) => setTimeout(done, 0));

function makeEnv(state: Record<string, any> = {}, extra: Record<string, any> = {}) {
  const ui = makeUi();
  const cache = new Map<string, unknown>();
  const calls = { load: [] as string[], fired: 0 };
  let failing = false;
  const services: Record<string, any> = {
    Images: {
      LoadWorkspace: (path: string, options: any) => { calls.load.push(path); return failing ? null : { path, maxSize: options.maxSize }; },
      Load: () => null, Release: () => undefined, State: () => ({ status: "loaded" }),
    },
    System: { Now: () => 1 },
  };
  const host: any = {
    state: { sessionId: "s1", activeProject: "all", assets: [], ...state },
    t: (key: string) => key,
    fire: () => { calls.fired += 1; },
    svc: (name: string) => services[name] || null,
    ...extra,
  };
  return { host, calls, services, failLoads: () => { failing = true; }, load: (entry: string) => loadGui(entry, ui, cache) };
}

describe("asset listing errors stay out of live Team state", () => {
  const setup = () => {
    const env = makeEnv({ refreshedAt: 5, error: "", stale: false, assetKind: "all" });
    let fail = true;
    const controller = env.load("shell/studio-refresh.js").createRefreshController({
      state: env.host.state, t: env.host.t, fire: env.host.fire, svc: env.host.svc, ensureSession: () => undefined,
      rpc: {
        getState: async () => ({}),
        listAssets: async () => { if (fail) throw new Error("asset scan failed"); return { assets: [] }; },
      },
    });
    return { env, controller, recover: () => { fail = false; } };
  };

  it("records assetsError without marking the session stale, and clears it on success", async () => {
    const { env, controller, recover } = setup();
    await controller.refreshAssets("s1");
    expect(env.host.state).toMatchObject({ assetsError: "asset scan failed", error: "", stale: false });
    recover();
    await controller.refreshAssets("s1");
    expect(env.host.state.assetsError).toBe("");
  });

  it("drops assetsError when the routed session changes", async () => {
    const { env, controller } = setup();
    await controller.refreshAssets("s1");
    controller.reset();
    expect(env.host.state.assetsError).toBe("");
  });

  it("shows assetsError in the Assets tab with a retry that reloads assets only", async () => {
    const retried: string[] = [];
    const env = makeEnv({ assetsError: "asset scan failed" }, {
      refreshAssets: async (sid: string) => { retried.push(sid); },
      refresh: async () => { retried.push("full"); },
    });
    const tree = env.load("modules/assets-module.js").renderAssets({}, env.host, "s1", { width: 700 });
    expect(byKey(tree, "assets-error").props.text).toBe("asset scan failed");
    await byKey(tree, "assets-retry").props.onPress();
    expect(retried).toEqual(["s1"]);
  });
});

describe("render never allocates workspace image handles", () => {
  it.each(["list", "grid", "cards"])("loads Assets %s thumbnails after render, then reuses them", async (assetView) => {
    const env = makeEnv({ assetView, assets: [{ path: "out/a.png", kind: "image" }] });
    const mod = env.load("modules/assets-module.js");
    const render = () => mod.renderAssets({}, env.host, "s1", { width: 700 });
    expect(images(render())).toHaveLength(0);
    render();
    expect(env.calls.load).toEqual([]);
    await settle();
    expect(env.calls.load).toEqual(["out/a.png"]);
    expect(env.calls.fired).toBe(1);
    expect(images(render())[0].props.image).toEqual({ path: "out/a.png", maxSize: 256 });
    await settle();
    expect(env.calls.load).toHaveLength(1);
  });

  it("shows a placeholder, not the unsupported message, while the preview image loads", async () => {
    const env = makeEnv();
    const media = env.load("modules/previewers-media.js");
    const render = () => media.renderImagePreview({ path: "out/a.png" }, env.host, null, "s1");
    const pending = render();
    expect(env.calls.load).toEqual([]);
    expect(byKey(pending, "preview-image-loading")).toBeTruthy();
    expect(byKey(pending, "preview-image-missing")).toBeUndefined();
    await settle();
    expect(images(render())[0].props.image).toEqual({ path: "out/a.png", maxSize: 2048 });
  });

  it("falls back to the unsupported message after a failed load without a redraw loop", async () => {
    const env = makeEnv();
    env.failLoads();
    const media = env.load("modules/previewers-media.js");
    const render = () => media.renderImagePreview({ path: "out/a.png" }, env.host, null, "s1");
    render();
    await settle();
    expect(env.calls.fired).toBe(1);
    expect(byKey(render(), "preview-image-missing")).toBeTruthy();
    await settle();
    expect(env.calls.fired).toBe(1);
  });

  it("loads Creative Lab media after render", async () => {
    const env = makeEnv({ labExpandedMedia: "p/a.png" });
    const lab = env.load("modules/team-lab-media.js");
    const render = () => lab.renderMediaGrid(env.host, "s1", { path: "d", mediaPaths: ["p/a.png"] }, 500);
    expect(images(render())).toHaveLength(0);
    lab.renderCompactMediaStrip(env.host, "s1", ["p/a.png"]);
    expect(env.calls.load).toEqual([]);
    await settle();
    expect(images(render()).map((n) => n.props.image.maxSize)).toEqual([256, 2048]);
  });

  it("discards a pending load once the handles were released", async () => {
    const env = makeEnv();
    const media = env.load("modules/previewers-media.js");
    media.renderImagePreview({ path: "out/a.png" }, env.host, null, "s1");
    env.load("shell/media-cache.js").releaseAll(env.host.svc);
    await settle();
    expect(env.calls.load).toEqual([]);
  });
});

describe("hosts without workspace image loading", () => {
  it.each([["thumb", "thumbFor"], ["progressive", "progressiveImage"]])("calls the %s host loader only after render", async (mode, loader) => {
    const asked: string[] = [];
    const env = makeEnv({}, { [loader]: (path: string) => { asked.push(path); return { path }; } });
    delete env.services.Images.LoadWorkspace;
    const cache = env.load("shell/media-cache.js");
    expect(cache.viewImage(env.host, "out/a.png", mode)).toEqual({ handle: null, loading: true });
    cache.viewImage(env.host, "out/a.png", mode);
    expect(asked).toEqual([]);
    await settle();
    expect(cache.viewImage(env.host, "out/a.png", mode)).toEqual({ handle: { path: "out/a.png" }, loading: false });
    expect(asked).toEqual(["out/a.png"]);
    expect(env.calls.fired).toBe(1);
  });

  it("skips a queued host load after a session change", async () => {
    const asked: string[] = [];
    const env = makeEnv({}, { thumbFor: (path: string) => { asked.push(path); return { path }; } });
    delete env.services.Images.LoadWorkspace;
    env.load("shell/media-cache.js").viewImage(env.host, "out/a.png", "thumb");
    env.host.state.sessionId = "s2";
    await settle();
    expect(asked).toEqual([]);
  });

  it("does not loop when the thumbnail of a still-loading image fails", async () => {
    const env = makeEnv();
    env.services.Images.State = () => ({ status: "loading" });
    env.services.Images.LoadWorkspace = (path: string, options: any) => options.maxSize > 256 ? { path } : null;
    const cache = env.load("shell/media-cache.js");
    for (let i = 0; i < 4; i += 1) { cache.viewImage(env.host, "out/a.png", "progressive"); await settle(); }
    expect(env.calls.fired).toBe(2);
  });
});

describe("compare surfaces never allocate image handles during render", () => {
  const pair = { compareA: "out/a.png", compareB: "out/b.png" };
  const spy = (env: ReturnType<typeof makeEnv>) => {
    const asked: string[] = [];
    env.services.Images.Load = (path: string) => { asked.push(path); return { path }; };
    env.host.imageFor = env.host.progressiveImage = (path: string) => { asked.push(path); return { path }; };
    return asked;
  };

  it.each([
    ["split panes", "modules/compare-module.js", "renderCompare", pair, ["out/a.png", "out/b.png"]],
    ["master companions", "modules/compare-module.js", "renderCompare",
      { compareA: "src/hero.xcf", assets: [{ path: "src/hero.xcf", companionPreview: "out/hero.png" }] }, ["out/hero.png"]],
    ["curtain", "modules/compare-curtain.js", "renderCurtainCompare", pair, ["out/b.png", "out/a.png"]],
  ])("defers %s images", async (_name, entry, fn, state, expected) => {
    const env = makeEnv(state, { editors: {}, registry: null });
    const asked = spy(env);
    const mod = env.load(entry);
    const render = () => mod[fn]({}, env.host, "s1", { width: 700 });
    expect(images(render())).toHaveLength(0);
    render();
    expect(env.calls.load).toEqual([]);
    expect(asked).toEqual([]);
    await settle();
    expect([...env.calls.load].sort()).toEqual([...expected].sort());
    expect(images(render()).map((n) => n.props.image.path).sort()).toEqual([...expected].sort());
    expect(asked).toEqual([]);
  });

  it("shows a placeholder, not the unsupported message, while a pane loads", () => {
    const env = makeEnv(pair, { editors: {}, registry: null });
    const tree = env.load("modules/compare-module.js").renderCompare({}, env.host, "s1", { width: 700 });
    expect(byKey(tree, "compare-loading-A")).toBeTruthy();
    expect(byKey(tree, "compare-other-A")).toBeUndefined();
  });
});

describe("compare pane project scope", () => {
  it("badges only the pane outside the active project", () => {
    const env = makeEnv({ activeProject: "p1", compareA: "projects/p1/a.png", compareB: "projects/p2/b.png" },
      { editors: {}, registry: null });
    const tree = env.load("modules/compare-module.js").renderCompare({}, env.host, "s1", { width: 700 });
    expect(byKey(tree, "compare-out-of-scope-badge-A")).toBeUndefined();
    expect(byKey(tree, "compare-out-of-scope-badge-B").props).toMatchObject({ text: "Preview is from another project", variant: "warning" });
    env.host.state.activeProject = "all";
    const all = env.load("modules/compare-module.js").renderCompare({}, env.host, "s1", { width: 700 });
    expect(byKey(all, "compare-out-of-scope-badge-B")).toBeUndefined();
  });
});

describe("curtain static-image safe zones", () => {
  it("draws the static bottom band and no video caption guide", () => {
    const svg: string = makeEnv().load("modules/compare-curtain.js").buildSafeZoneSvg("9:16", 1080, 1920);
    expect(svg).toContain('data-guide="static-bottom-20" x="0" y="1540" width="1080" height="380"');
    expect(svg).not.toContain("caption");
  });
});

describe("video preview identity", () => {
  it("keeps one player key when the hardware handle arrives", () => {
    const env = makeEnv();
    const media = env.load("modules/previewers-media.js");
    const player = () => findAll(media.renderVideoPreview({ path: "out/a.mp4" }, env.host, null, "s1"), (n) => n.kind === "video")[0];
    const before = player().props;
    Object.assign(env.host.state, { videoId: 7, videoSrc: "out/a.mp4" });
    const after = player().props;
    expect(before.src).toBe("out/a.mp4");
    expect(after.video).toBe(7);
    expect(after.key).toBe(before.key);
  });
});

describe("pure page windows", () => {
  it("clamps and resets the effective page without writing state", () => {
    const pager = makeEnv().load("modules/assets-pager.js");
    const state = { assetKind: "all", assetPage: 9, assetPageKey: "other" };
    const list = Array.from({ length: 70 }, (_, i) => i);
    expect(pager.pageWindow(state, "list", "", list).page).toBe(0);
    state.assetPageKey = pager.pageWindow(state, "list", "", list).key;
    expect(pager.pageWindow(state, "list", "", list).page).toBe(2);
    expect(state.assetPage).toBe(9);
    expect(pager.pageWindow({ assetKind: "all" }, "list", "", list).page).toBe(0);
  });
});

describe("Turkish destructive-action wording", () => {
  it("matches the English meaning", () => {
    const tr = JSON.parse(readFileSync(join(guiDir, "locales", "tr.json"), "utf8"));
    expect(tr["actions.confirmBody"]).toBe("Bu işlem {{path}} için yıkıcı olarak işaretlenmiş.");
  });
});
