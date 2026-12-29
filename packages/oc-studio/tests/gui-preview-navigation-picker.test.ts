import { readFileSync } from "node:fs";
import { dirname, isAbsolute, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { runInNewContext } from "node:vm";
import { describe, expect, it } from "vitest";

const guiDir = join(dirname(fileURLToPath(import.meta.url)), "..", "gui-experimental");
const en: Record<string, string> = JSON.parse(readFileSync(join(guiDir, "locales", "en.json"), "utf8"));
const trLocale: Record<string, string> = JSON.parse(readFileSync(join(guiDir, "locales", "tr.json"), "utf8"));

function makeUi(withSelect = true): any {
  const ui: any = {
    text: (text: any, props?: any) => ({ kind: "text", props: { ...(props || {}), text }, children: [] }),
    icon: (name: any, props?: any) => ({ kind: "icon", props: { ...(props || {}), name }, children: [] })
  };
  const kinds = ["badge", "row", "col", "box", "frame", "button", "segmented", "divider", "field", "splitPane", "loader", "image", "video", "embed", "dropZone", "dragItem", "slider"];
  for (const kind of withSelect ? [...kinds, "select"] : kinds) ui[kind] = (props: any, children?: any) => ({ kind, props: props || {}, children: children || [] });
  return ui;
}

function makeLoader(ui: any = makeUi()) {
  const cache = new Map<string, any>();
  const load = (entry: string, fromDir: string = guiDir): any => {
    const resolved = isAbsolute(entry) ? entry : resolve(fromDir, entry);
    if (cache.has(resolved)) return cache.get(resolved);
    const mod = { exports: {} as any };
    runInNewContext(readFileSync(resolved, "utf8"), {
      module: mod, exports: mod.exports, console, setTimeout, clearTimeout,
      require: (id: string) => (id === "@opencode/ui" ? ui : load(id, dirname(resolved)))
    }, { filename: resolved });
    cache.set(resolved, mod.exports);
    return mod.exports;
  };
  return load;
}

function findAll(root: any, predicate: (node: any) => boolean, out: any[] = []): any[] {
  if (Array.isArray(root)) { root.forEach((entry) => findAll(entry, predicate, out)); return out; }
  if (!root || typeof root !== "object") return out;
  if (predicate(root)) out.push(root);
  findAll(root.children, predicate, out);
  return out;
}
const byKey = (root: any, key: string): any => findAll(root, (n) => n.props?.key === key)[0];
const keys = (root: any): string[] => findAll(root, () => true).map((n) => n.props.key);
const plain = (value: unknown) => JSON.parse(JSON.stringify(value));

function makeEnv(state: Record<string, any> = {}, { ui = makeUi(), locale = en } = {}) {
  const load = makeLoader(ui);
  const calls = { fired: 0, open: [] as any[] };
  const host: any = {
    state: { sessionId: "s1", activeProject: "all", assets: [], textPreviews: {}, recentPreviews: [], ...state },
    t: (key: string) => locale[key] || key,
    fire: () => { calls.fired += 1; },
    thumbFor: () => null,
    requestOpen: async (request: any) => { calls.open.push(request); return { ok: true }; }
  };
  const render = (width = 440) => load("modules/preview-module.js").renderPreview({}, host, "s1", { width, contentWidth: width });
  return { host, load, calls, render };
}
const assets = (...paths: string[]) => paths.map((path) => ({ path, kind: /\.mp4$/.test(path) ? "video" : "image" }));

describe("3-layer channel paths", () => {
  const paths = makeLoader()("shell/asset-paths.js");
  const video = "yuvana-homes/projects/2026-12-29-yuvana-launch-tr-fr/exports/video1-launch-fr-draft.mp4";

  it("reads the area below <client>/projects/<id>/", () => {
    expect(paths.areaOf(video)).toBe("exports");
    expect(paths.isFinishedDeliverable(video)).toBe(true);
    expect(paths.isWorkPath("yuvana-homes/projects/p1/exports/reel-work/a.mp4")).toBe(true);
  });

  it("does not treat a standard area folder as a client", () => {
    for (const area of ["deliverables", "outputs", "exports", "Assets", "sources", "research", "brand"]) {
      expect(paths.areaOf(area + "/projects/p1/exports/a.png"), area).toBe(area.toLowerCase());
    }
    expect(paths.isFinishedDeliverable("assets/projects/p1/exports/ref.png")).toBe(false);
  });
});

describe("Back to the Preview list", () => {
  const path = "exports/a.mp4";

  it("offers the list beside Back when Back leaves for another tab", () => {
    for (const tab of ["team", "assets", "compare"]) {
      const env = makeEnv({ previewPath: path, assets: assets(path), returnTo: { tab }, tab: "preview" });
      const tree = env.render(700);
      const list = byKey(tree, "preview-list");
      expect(list.props).toMatchObject({ text: en["preview.back"], icon: "folder", variant: "ghost" });
      const order = keys(byKey(tree, "preview-header"));
      expect(order.indexOf("preview-list")).toBe(order.indexOf("preview-back") + 1);
      list.props.onPress();
      expect(env.host.state.previewPath).toBe("");
      expect(plain(env.host.state.recentPreviews)).toEqual([{ path, mode: "studio" }]);
      expect(env.host.state.tab).toBe("preview");
    }
  });

  it("keeps the narrow title on its own row", () => {
    const tree = makeEnv({ previewPath: path, returnTo: { tab: "assets" } }).render(320);
    const row = byKey(tree, "preview-header-back");
    expect(row.props).toMatchObject({ wrap: true, w: "full", minW: 0 });
    expect(keys(row)).toEqual(expect.arrayContaining(["preview-back", "preview-list"]));
    expect(keys(byKey(tree, "preview-header-title"))).not.toContain("preview-back");
  });

  it("adds no duplicate button when Back already clears the Preview", () => {
    for (const returnTo of [null, { tab: "preview" }]) {
      expect(byKey(makeEnv({ previewPath: path, returnTo }).render(), "preview-list")).toBeUndefined();
    }
    expect(byKey(makeEnv({ returnTo: { tab: "assets" } }).render(), "preview-list")).toBeUndefined();
  });
});

describe("area filter", () => {
  const list = assets("deliverables/d.png", "exports/e.png", "exports/f.png");
  const gallery = (env: ReturnType<typeof makeEnv>) => env.load("modules/preview-quick-picks.js").renderQuickPickGallery(env.host, "s1", env.host.state, { width: 320 });
  const names = (tree: any) => findAll(tree, (n) => /^preview-quick-pick-name-\d+$/.test(String(n.props.key))).map((n) => n.props.text);

  it("filters finished files by area and marks the active choice", () => {
    const env = makeEnv({ assets: list });
    const tree = gallery(env);
    expect(byKey(tree, "preview-area-filters").props).toMatchObject({ wrap: true, w: "full", minW: 0 });
    expect(["all", "deliverables", "exports", "outputs"].map((id) => byKey(tree, "preview-area-" + id).props.text))
      .toEqual([en["assets.folder.all"], en["assets.folder.deliverables"], en["assets.folder.exports"], en["preview.area.outputs"]]);
    expect(byKey(tree, "preview-area-all").props).toMatchObject({ pressed: true, variant: "primary" });
    expect(names(tree)).toEqual(["d.png", "e.png", "f.png"]);
    byKey(tree, "preview-area-exports").props.onPress();
    expect(env.host.state.previewAreaFilter).toBe("exports");
    expect(env.calls.fired).toBe(1);
    const filtered = gallery(env);
    expect(byKey(filtered, "preview-area-exports").props).toMatchObject({ pressed: true, variant: "primary" });
    expect(byKey(filtered, "preview-area-all").props).toMatchObject({ pressed: false, variant: "ghost" });
    expect(names(filtered)).toEqual(["e.png", "f.png"]);
  });

  it("keeps the filters beside an empty area", () => {
    const env = makeEnv({ assets: list, previewAreaFilter: "outputs" });
    const tree = gallery(env);
    expect(byKey(tree, "preview-area-filters")).toBeTruthy();
    expect(byKey(tree, "preview-area-empty").props).toMatchObject({ text: en["preview.areaEmpty"], wrap: true, w: "full", minW: 0 });
    expect(byKey(tree, "preview-quick-picks")).toBeUndefined();
  });

  it("counts the filtered files for the limit and ignores unknown values", () => {
    const many = assets(...[1, 2, 3, 4, 5, 6].map((n) => `exports/${n}.png`), "deliverables/d.png");
    const env = makeEnv({ assets: many, previewAreaFilter: "deliverables" });
    expect(byKey(gallery(env), "preview-quick-picks-limit")).toBeUndefined();
    env.host.state.previewAreaFilter = "nope";
    expect(byKey(gallery(env), "preview-quick-picks-limit")).toBeTruthy();
    expect(byKey(gallery(env), "preview-area-all").props.pressed).toBe(true);
    expect(env.host.state.previewAreaFilter).toBe("nope");
  });
});

describe("folder and file picker", () => {
  const list = assets("readme.png", "brand/logo.png", "projects/p1/exports/b.png", "projects/p1/exports/a.png", "deliverables/z.png", "exports/x-work/w.png");

  it("lists finished folders first and opens the chosen file", async () => {
    const env = makeEnv({ assets: list });
    const tree = env.render();
    const folder = byKey(tree, "preview-folder-select");
    expect(folder.props.label).toBe(en["preview.picker.folder"]);
    expect(plain(folder.props.options.map((option: any) => option.value))).toEqual(["deliverables", "projects/p1/exports", ".", "brand", "exports/x-work"]);
    expect(folder.props.options[2].label).toBe(en["preview.picker.rootFolder"]);
    expect(folder.props.value).toBe("deliverables");
    const file = byKey(tree, "preview-file-select");
    expect(file.props.value).toBe("");
    expect(plain(file.props.options)).toEqual([{ value: "", label: en["preview.picker.selectFile"] }, { value: "deliverables/z.png", label: "z.png" }]);
    await file.props.onChange({ value: "" });
    expect(env.calls.open).toEqual([]);
    await file.props.onChange({ value: "deliverables/z.png" });
    expect(plain(env.calls.open)).toEqual([{ sessionId: "s1", path: "deliverables/z.png", mode: "studio" }]);
  });

  it("follows the open file, then the chosen folder, without writing state during render", () => {
    const env = makeEnv({ assets: list, previewPath: "projects/p1/exports/b.png" });
    let tree = env.render();
    expect(byKey(tree, "preview-folder-select").props.value).toBe("projects/p1/exports");
    expect(byKey(tree, "preview-file-select").props.value).toBe("projects/p1/exports/b.png");
    expect(plain(byKey(tree, "preview-file-select").props.options.map((option: any) => option.label))).toEqual(["a.png", "b.png"]);
    expect(env.host.state.previewPickerFolder).toBeUndefined();
    byKey(tree, "preview-folder-select").props.onChange({ value: "brand" });
    expect(env.host.state.previewPickerFolder).toBe("brand");
    expect(env.calls.fired).toBe(1);
    tree = env.render();
    expect(byKey(tree, "preview-folder-select").props.value).toBe("brand");
    expect(byKey(tree, "preview-file-select").props.value).toBe("");
    env.host.state.previewPickerFolder = "gone";
    expect(byKey(env.render(), "preview-folder-select").props.value).toBe("projects/p1/exports");
  });

  it("uses normalized workspace paths from the active project only", () => {
    const env = makeEnv({
      workspaceRoot: "/ws", activeProject: "p1",
      assets: assets("/ws/projects/p1/exports/a.png", "projects/p1/exports/a.png", "projects/p2/exports/other.png")
    });
    const tree = env.render();
    expect(plain(byKey(tree, "preview-folder-select").props.options.map((option: any) => option.value))).toEqual(["projects/p1/exports"]);
    expect(byKey(tree, "preview-file-select").props.options).toHaveLength(2);
  });

  it("stacks on narrow panes and sits above the path row", () => {
    const env = makeEnv({ assets: list });
    for (const [width, kind] of [[320, "col"], [459, "col"], [460, "row"]] as const) {
      const picker = byKey(env.render(width), "preview-picker");
      expect(picker.kind).toBe(kind);
      expect(picker.props).toMatchObject({ w: "full", minW: 0, clip: true });
    }
    for (const previewPath of ["", "brand/logo.png"]) {
      env.host.state.previewPath = previewPath;
      const order = byKey(env.render(), "preview-content").children.map((child: any) => child?.props.key);
      expect(order.indexOf("preview-picker")).toBe(order.indexOf("preview-path-row") - 1);
    }
  });

  it("is absent without scoped files or without ui.select", () => {
    expect(byKey(makeEnv().render(), "preview-picker")).toBeUndefined();
    expect(byKey(makeEnv({ activeProject: "p9", assets: list }).render(), "preview-picker")).toBeUndefined();
    const env = makeEnv({ assets: list }, { ui: makeUi(false) });
    expect(byKey(env.render(), "preview-picker")).toBeUndefined();
    expect(byKey(env.render(), "preview-open-path")).toBeTruthy();
  });
});

describe("session reset and locales", () => {
  it("resets the picker folder and area filter", () => {
    const state: any = { previewPickerFolder: "brand", previewAreaFilter: "exports" };
    makeLoader()("shell/studio-session-reset.js").resetSessionFields(state, {});
    expect(state).toMatchObject({ previewPickerFolder: "", previewAreaFilter: "all" });
  });

  it("ships the new messages in both locales", () => {
    const added = ["preview.area.outputs", "preview.areaEmpty", "preview.picker.folder", "preview.picker.file", "preview.picker.selectFile", "preview.picker.rootFolder"];
    expect(added.map((key) => en[key])).toEqual(["Outputs", "No finished files in this area yet.", "Folder", "File", "Select a file…", "Workspace root"]);
    expect(added.map((key) => trLocale[key])).toEqual(["Çıktılar", "Bu alanda henüz tamamlanmış dosya yok.", "Klasör", "Dosya", "Dosya seçin…", "Çalışma alanı kökü"]);
    expect(Object.keys(trLocale).sort()).toEqual(Object.keys(en).sort());
  });
});
