import { readFileSync } from "node:fs";
import { dirname, isAbsolute, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { runInNewContext } from "node:vm";
import { describe, expect, it } from "vitest";

const guiDir = join(dirname(fileURLToPath(import.meta.url)), "..", "gui-experimental");
function loadGui(entry: string, overrides: Record<string, unknown>, cache: Map<string, unknown>, fromDir: string = guiDir): any {
  const resolved = isAbsolute(entry) ? entry : resolve(fromDir, entry);
  if (cache.has(resolved)) return cache.get(resolved);
  const mod = { exports: {} as any };
  runInNewContext(readFileSync(resolved, "utf8"), {
    module: mod, exports: mod.exports, console, setTimeout, clearTimeout,
    require: (id: string) => {
      if (id in overrides) return overrides[id];
      if (id.startsWith(".")) return loadGui(id, overrides, cache, dirname(resolved));
      throw new Error(`Unexpected GUI require: ${id}`);
    },
  }, { filename: resolved });
  cache.set(resolved, mod.exports);
  return mod.exports;
}
const KINDS = ["badge", "row", "col", "box", "frame", "button", "segmented", "divider", "field", "splitPane", "loader", "image", "video", "embed", "dropZone", "dragItem", "select"];
function makeUi(without: string[] = []): any {
  const ui: any = {
    text: (text: any, props?: any) => ({ kind: "text", props: { ...(props || {}), text }, children: [] }),
    icon: (name: any, props?: any) => ({ kind: "icon", props: { ...(props || {}), name }, children: [] }),
  };
  for (const kind of KINDS) if (!without.includes(kind)) ui[kind] = (props: any, children?: any) => ({ kind, props: props || {}, children: children || [] });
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
const textOf = (root: any, key: string): string | undefined => byKey(root, key)?.props.text;
const flush = () => new Promise((done) => setTimeout(done, 0));

type Options = { services?: Record<string, unknown>; without?: string[]; files?: Record<string, unknown> };
function makeEnv(state: Record<string, unknown> = {}, options: Options = {}) {
  const calls = { opens: [] as any[], pastes: [] as string[], toasts: [] as string[], fires: 0 };
  const editor = () => { let value = ""; return { Text: () => value, SetText: (next: string) => { value = next; } }; };
  const services = options.services ?? {};
  const host: any = {
    state: { sessionId: "s1", assets: [], textPreviews: {}, activeProject: "all", ...state },
    editors: { path: editor(), compareA: editor(), compareB: editor() },
    t: (key: string) => key,
    fire: () => { calls.fires += 1; },
    svc: (name: string) => services[name],
    requestOpen: async (request: any) => { calls.opens.push(request); return { ok: true, normalizedPath: request.path }; },
    pasteClipboardImage: async (sid: string) => { calls.pastes.push(sid); },
    toastInfo: (title: string) => { calls.toasts.push(title); },
    toastError: (title: string) => { calls.toasts.push(title); },
    thumbFor: (path: string) => ({ path }),
    progressiveImage: (path: string) => ({ path }),
    readTextPreview: async (path: string) => {
      const body = options.files?.[path];
      host.state.textPreviews[path] = body === undefined
        ? { status: "error", ok: false, text: "" }
        : { status: "loaded", ok: true, text: JSON.stringify(body), truncated: false };
    },
  };
  const cache = new Map<string, unknown>();
  const ui = makeUi(options.without);
  const load = (name: string) => loadGui(`modules/${name}.js`, { "@opencode/ui": ui }, cache);
  return { host, calls, load };
}
const asset = (path: string, extra: Record<string, unknown> = {}) => ({
  path, kind: /\.json$/.test(path) ? "document" : /\.xcf$/.test(path) ? "master" : /\.mp4$/.test(path) ? "video" : /\.(mp3|wav)$/.test(path) ? "audio" : "image", ...extra,
});
const dir = "projects/p1/exports/";
const carousel = ["10", "02", "01"].map((n) => asset(`${dir}carousel-01-tr-${n}.png`));
const preview = (env: ReturnType<typeof makeEnv>, width = 640) => env.load("preview-module").renderPreview({}, env.host, "s1", { width });
const paths = (items: any[]) => items.map((item) => item.path.slice(dir.length));

describe("Filmstrip relations", () => {
  const related = (names: string[], active: string, extra: any[] = []) =>
    makeEnv().load("preview-filmstrip").findRelated({ assets: [...names.map((n) => asset(dir + n)), ...extra] }, dir + active);

  it("sorts carousel slides naturally and ignores other series, kinds and folders", () => {
    const found = related(
      ["carousel-01-tr-10.png", "carousel-01-tr-02.png", "carousel-01-tr-01.png", "carousel-02-tr-01.png", "carousel-01-tr-03.json"],
      "carousel-01-tr-02.png", [asset("projects/p1/other/carousel-01-tr-04.png"), asset("projects/p2/exports/carousel-01-tr-05.png")]);
    expect(paths(found)).toEqual(["carousel-01-tr-01.png", "carousel-01-tr-02.png", "carousel-01-tr-10.png"]);
    expect(found.map((item: any) => item.caption)).toEqual(["01", "02", "10"]);
  });

  it("groups letter concepts and version/raw/clean variants", () => {
    expect(paths(related(["concept-b.png", "concept-a.png", "hero.png"], "concept-a.png"))).toEqual(["concept-a.png", "concept-b.png"]);
    const versions = related(["foo-v2.png", "foo-v1.png", "foo-raw.png", "foo-clean.png", "food.png"], "foo-v1.png");
    expect(paths(versions)).toEqual(["foo-clean.png", "foo-raw.png", "foo-v1.png", "foo-v2.png"]);
    expect(versions.map((item: any) => item.caption)).toEqual(["clean", "raw", "v1", "v2"]);
    expect(related(["report-2026.png", "report-2025.png"], "report-2026.png")).toHaveLength(0);
  });

  it("links a master with its export across folders", () => {
    const master = asset("projects/p1/designs/key.xcf", { companionPreview: dir + "key.png" });
    expect(related(["key.png"], "key.png", [master]).map((item: any) => item.path)).toEqual([dir + "key.png", "projects/p1/designs/key.xcf"]);
  });

  it("picks only an earlier revision as the previous sibling", () => {
    const { previousSibling } = makeEnv().load("preview-filmstrip");
    const state = { assets: ["a-v1.png", "a-v2.png", "a-v3.png"].map((n) => asset(dir + n)) };
    expect(previousSibling(state, dir + "a-v3.png").path).toBe(dir + "a-v2.png");
    expect(previousSibling(state, dir + "a-v1.png")).toBeNull();
  });
});

describe("Filmstrip rendering and navigation", () => {
  it("renders uncropped tiles below the preview with open, step and A/B triggers", async () => {
    const active = dir + "carousel-01-tr-02.png";
    const env = makeEnv({ assets: carousel, previewPath: active });
    preview(env, 340);
    await new Promise((done) => setTimeout(done, 0));
    const strip = byKey(preview(env, 340), "preview-filmstrip");
    expect(strip.props).toMatchObject({ w: "full", minW: 0, clip: true });
    expect(byKey(strip, "preview-film-grid").props.cols).toBe(3);
    expect(findAll(strip, (n) => n.kind === "image").map((n) => n.props.fit)).toEqual(["contain", "contain", "contain"]);
    expect(byKey(strip, "preview-film-tile-1")).toBeTruthy();
    expect(byKey(strip, "preview-film-tile-1").props).toMatchObject({ border: "border-strong", fill: "surface-2" });
    expect(byKey(strip, "preview-film-tile-1-matte").props.fill).toBe("surface-1");
    await byKey(strip, "preview-film-tile-0").props.onPress();
    await byKey(strip, "preview-film-next").props.onPress();
    expect(env.calls.opens.map((r) => r.path)).toEqual([dir + "carousel-01-tr-01.png", dir + "carousel-01-tr-10.png"]);
    byKey(strip, "preview-film-compare-a").props.onPress();
    expect(env.host.state.compareA).toBe(active);
    expect(env.host.editors.compareA.Text()).toBe(active);
  });

  it("stays hidden for a lone file and bounds long series", () => {
    expect(byKey(preview(makeEnv({ assets: [asset(dir + "solo.png")], previewPath: dir + "solo.png" })), "preview-filmstrip")).toBeUndefined();
    const many = Array.from({ length: 30 }, (_, i) => asset(`${dir}slide-${i + 1}.png`));
    const tree = preview(makeEnv({ assets: many, previewPath: dir + "slide-20.png" }));
    expect(findAll(byKey(tree, "preview-film-grid"), (n) => /^preview-film-tile-\d+$/.test(n.props.key))).toHaveLength(12);
    expect(textOf(tree, "preview-film-counter")).toBe("20 / 30");
  });

  it("claims Enter only with a cursor and opens the cursor item", async () => {
    const env = makeEnv({ assets: carousel, previewPath: dir + "carousel-01-tr-02.png" });
    const first = byKey(preview(env), "preview-film-focus");
    expect(first.props.focusGroup).toBeFalsy();
    expect(first.props.keys).not.toContain("mod+Enter");
    await first.props.onKey({ keyName: "ArrowRight" });
    expect(env.calls.opens).toEqual([]);
    const next = preview(env);
    expect(byKey(next, "preview-film-tile-2").props.border).toBe("border-focus");
    expect(byKey(next, "preview-film-focus").props.keys).toContain("mod+Enter");
    expect(byKey(next, "preview-film-focus").props.keys).not.toContain("Enter");
    await byKey(next, "preview-film-focus").props.onKey({ keyName: "Enter" });
    expect(env.calls.opens).toEqual([]);
    await byKey(next, "preview-film-focus").props.onKey({ keyName: "mod+Enter" });
    expect(env.calls.opens).toHaveLength(1);
    expect(JSON.stringify(env.calls.opens[0])).toContain(dir + "carousel-01-tr-10.png");
    expect(byKey(preview(env), "preview-film-focus").props.keys).not.toContain("mod+Enter");
  });

  it("omits speed and clock until a native video handle exists", () => {
    const env = makeEnv({});
    const render = () => env.load("previewers-media").renderVideoPreview({ path: "clips/a.mp4" }, env.host, null, "s1");
    expect(byKey(render(), "video-play").props.disabled).toBe(true);
    for (const key of ["video-clock", "video-rate", "video-rate-1.5"]) expect(byKey(render(), key)).toBeUndefined();
    env.host.state.videoId = "v1";
    expect(byKey(render(), "video-clock")).toBeTruthy();
    byKey(render(), "video-rate-1.5").props.onPress();
    expect(env.host.state.videoRate).toBe(1.5);
  });

  it("records the origin view when the image menu jumps to Compare", async () => {
    const env = makeEnv({ tab: "team", teamView: "lab", labDetailId: "seat-1" }, { services: { Menu: { OpenAsync: async () => "compare" } } });
    const previewers = env.load("previewers-media");
    const render = () => previewers.renderImagePreview({ path: dir + "a.png" }, env.host, null, "s1");
    render();
    await flush();
    const image = byKey(render(), "preview-image-box");
    await image.props.onContextMenu({ x: 1, y: 2 });
    expect(env.host.state.tab).toBe("compare");
    expect({ ...env.host.state.returnTo }).toEqual({ tab: "team", teamView: "lab", labDetailId: "seat-1" });
  });

  it("frames quick picks without cropping", async () => {
    const env = makeEnv({ assets: [asset(dir + "poster.png")] });
    preview(env);
    await flush();
    const tree = preview(env);
    expect(byKey(tree, "preview-quick-pick-image-0").props.fit).toBe("contain");
    expect(byKey(tree, "preview-quick-pick-matte-0").props.fill).toBe("surface-1");
  });
});

describe("Compare drop, copy and paste", () => {
  const assets = [asset(dir + "a.png"), asset(dir + "b.png")];
  const compare = (env: ReturnType<typeof makeEnv>) => env.load("compare-module").renderCompare({}, env.host, "s1", { width: 700 });

  it("accepts listed assets on empty panes and rejects unknown payloads", () => {
    const env = makeEnv({ assets });
    const tree = compare(env);
    expect(byKey(tree, "compare-drop-A").props.group).toBe("oc-studio-assets");
    byKey(tree, "compare-drop-A").props.onDrop({ data: dir + "a.png" });
    byKey(tree, "compare-drop-B").props.onDrop({ data: "../../etc/passwd" });
    expect([env.host.state.compareA, env.host.state.compareB]).toEqual([dir + "a.png", undefined]);
    byKey(tree, "compare-drop-B").props.onDrop({ data: dir + "b.png" });
    expect(env.host.state.compareB).toBe(dir + "b.png");
  });

  it("keeps the plain empty state on hosts without dropZone", () => {
    const tree = compare(makeEnv({ assets }, { without: ["dropZone", "frame"] }));
    expect(byKey(tree, "compare-empty")).toBeTruthy();
    expect(byKey(tree, "compare-split")).toBeUndefined();
  });

  it("copies paths through System.CopyText only when the host has it", () => {
    const copied: string[] = [];
    const env = makeEnv({ assets, compareA: dir + "a.png", previewPath: dir + "b.png" }, { services: { System: { CopyText: (v: string) => copied.push(v) } } });
    byKey(compare(env), "compare-path-A-copy").props.onPress();
    byKey(preview(env), "preview-path-copy").props.onPress();
    expect(copied).toEqual([dir + "a.png", dir + "b.png"]);
    expect(env.calls.toasts).toEqual(["Path copied", "Path copied"]);
    const old = makeEnv({ assets, compareA: dir + "a.png" });
    expect(byKey(compare(old), "compare-path-A-copy")).toBeUndefined();
  });

  it("routes only image pastes into the clipboard import", async () => {
    const env = makeEnv({ assets });
    const fields = [byKey(compare(env), "compare-field-a"), byKey(compare(env), "compare-field-b"), byKey(preview(env), "preview-path-field")];
    for (const field of fields) await field.props.onPaste({ hasImage: false, text: "x" });
    expect(env.calls.pastes).toEqual([]);
    for (const field of fields) await field.props.onPaste({ hasImage: true });
    expect(env.calls.pastes).toEqual(["s1", "s1", "s1"]);
  });
});

describe("Assets context actions", () => {
  async function menu(services: Record<string, unknown>, pick: string, ran: string[] = []) {
    let spec: any;
    const env = makeEnv({ assets: [asset(dir + "a.png", { label: "A" })], assetView: "list" }, {
      services: { ...services, Menu: { OpenAsync: async (next: any) => { spec = next; return pick; } } },
    });
    env.host.registry = { actionsFor: () => [
      { id: "purge", title: "Purge", danger: true, run: () => ran.push("purge") },
      { id: "tag", title: "Tag", run: () => ran.push("tag") },
    ] };
    const tree = env.load("assets-module").renderAssets({}, env.host, "s1", { width: 400 });
    await findAll(tree, (n) => n.kind === "frame" && n.props.onContextMenu)[0].props.onContextMenu({ x: 1, y: 2 });
    return { ran, env, ids: spec.items.map((item: any) => item.id) };
  }

  it("offers quote and copy only when the host supports them", async () => {
    const quotes: any[] = [], copied: string[] = [];
    const services = { Composer: { Quotable: () => true, AttachQuote: (q: any) => quotes.push(q) }, System: { CopyText: (v: string) => copied.push(v) } };
    expect((await menu(services, "attach-quote")).ids).toEqual(expect.arrayContaining(["copy-path", "attach-quote"]));
    expect(quotes[0]).toMatchObject({ label: "A", source: "OC-Studio", text: `Workspace file: ${dir}a.png` });
    await menu(services, "copy-path");
    expect(copied).toEqual([dir + "a.png"]);
    const off = await menu({ Composer: { Quotable: () => false, AttachQuote: () => undefined } }, "");
    expect(off.ids).not.toContain("attach-quote");
    expect(off.ids).not.toContain("copy-path");
  });

  it("adds the quote button to Preview only when quotable", () => {
    const state = { assets: [asset(dir + "a.png")], previewPath: dir + "a.png" };
    const quotable = makeEnv(state, { services: { Composer: { Quotable: () => true, AttachQuote: () => undefined } } });
    expect(byKey(preview(quotable), "preview-quote")).toBeTruthy();
    expect(byKey(preview(makeEnv(state)), "preview-quote")).toBeUndefined();
  });

  it("confirms only danger actions and cancels on refusal or dialog failure", async () => {
    const asked: any[] = [];
    let answer = false;
    const Dialog = { ConfirmAsync: async (spec: any) => { asked.push(spec); return answer; } };
    expect((await menu({ Dialog }, "tag")).ran).toEqual(["tag"]);
    expect(asked).toHaveLength(0);
    expect((await menu({ Dialog }, "purge")).ran).toEqual([]);
    answer = true;
    expect((await menu({ Dialog }, "purge")).ran).toEqual(["purge"]);
    expect(asked[0]).toMatchObject({ destructive: true });
    expect((await menu({ Dialog: { ConfirmAsync: async () => { throw new Error("closed"); } } }, "purge")).ran).toEqual([]);
    expect((await menu({}, "purge")).ran).toEqual(["purge"]);
  });

  it("roves the list vertically and grids in all directions, then opens the cursor on Enter", async () => {
    const assets = [asset(dir + "a.png"), asset(dir + "b.png")];
    for (const view of ["list", "grid", "cards"]) {
      const env = makeEnv({ assets, assetView: view });
      const render = () => env.load("assets-module").renderAssets({}, env.host, "s1", { width: 400 });
      const frame = byKey(render(), "assets-roving");
      expect(frame.props.focusGroup).toBeFalsy();
      expect(frame.props.keys.includes("ArrowRight")).toBe(view !== "list");
      expect(frame.props.keys).not.toContain("mod+Enter");
      await frame.props.onKey({ keyName: "ArrowDown" });
      await byKey(render(), "assets-roving").props.onKey({ keyName: "ArrowDown" });
      expect(env.host.state.assetCursor).toBe(dir + "b.png");
      expect(byKey(render(), "assets-roving").props.keys).toContain("mod+Enter");
      expect(byKey(render(), "assets-roving").props.keys).not.toContain("Enter");
      await byKey(render(), "assets-roving").props.onKey({ keyName: "mod+Enter" });
      expect(env.calls.opens).toHaveLength(1);
      expect(JSON.stringify(env.calls.opens[0])).toContain(dir + "b.png");
    }
  });
});

describe("Spec sheet and version deltas", () => {
  it("shows only known values, right-aligned mono, stacking long ones", () => {
    const row = asset(dir + "a.png", { sizeBytes: 2048, modifiedAt: "2026-12-01T10:00:00.000Z", assetRole: "export", raw: { width: 1080, height: 1350 } });
    const report = asset("projects/p1/qa-report.json", { qa: { hashStatus: "verified", stale: false, files: [{ path: dir + "a.png", hashStatus: "changed" }] } });
    const env = makeEnv({ assets: [row, report] });
    const sheet = env.load("preview-spec-sheet").renderSpecSheet(env.host, row, "meta");
    expect(textOf(sheet, "meta-dimensions")).toBe("1080×1350");
    expect(textOf(sheet, "meta-size")).toBe("2 KB");
    expect(textOf(sheet, "meta-qa")).toBe("Outdated");
    expect(textOf(sheet, "meta-role")).toBe("export");
    expect(byKey(sheet, "meta-duration")).toBeUndefined();
    expect(byKey(sheet, "meta-size").props.mono).toBe(true);
    expect(byKey(sheet, "meta-size-value").props.align).toBe("end");
    expect(byKey(sheet, "meta-size-row").kind).toBe("row");
    expect(byKey(sheet, "meta-modified-row").kind).toBe("col");
    expect(env.load("preview-spec-sheet").renderSpecSheet(env.host, asset(dir + "bare.png"), "meta")).toBeNull();
  });

  const mixes = (extra: Record<string, unknown> = {}) => [
    asset(dir + "mix-v1.mp3", { sizeBytes: 1000, ...extra }), asset(dir + "mix-v2.mp3", { sizeBytes: 1100 }),
    asset(dir + "mix-v1-audio.json"), asset(dir + "mix-v2-audio.json"),
  ];
  async function deltas(assets: any[], files: Record<string, unknown>) {
    const env = makeEnv({ assets }, { files });
    const render = () => env.load("preview-analysis").renderAnalysis(env.host, "s1", dir + "mix-v2.mp3");
    render();
    await flush();
    return findAll(byKey(render(), "preview-analysis-delta"), (n) => n.kind === "badge").map((n) => n.props.text);
  }

  it("reports deltas only when both versions have verified numbers", async () => {
    const both = {
      [dir + "mix-v1-audio.json"]: { loudness: { integrated: -16 }, duration: 30 },
      [dir + "mix-v2-audio.json"]: { loudness: { integrated: -14.2 }, duration: 28.5 },
    };
    expect(await deltas(mixes(), both)).toEqual(["LUFS +1.8", "Duration −1.5 s", "Size +10%"]);
    const oneSided = { [dir + "mix-v2-audio.json"]: { loudness: -14, duration: 28 } };
    expect(await deltas(mixes(), oneSided)).toEqual(["Size +10%"]);
    expect(await deltas(mixes({ sizeBytes: 0 }), oneSided)).toEqual([]);
  });
});
