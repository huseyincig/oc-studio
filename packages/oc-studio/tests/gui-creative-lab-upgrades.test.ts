import { readFileSync } from "node:fs";
import { dirname, isAbsolute, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { runInNewContext } from "node:vm";
import { describe, expect, it } from "vitest";

const guiDir = join(dirname(fileURLToPath(import.meta.url)), "..", "gui-experimental");

function makeUi(): any {
  const node = (kind: string) => (props: any, children?: any) => ({ kind, props: props || {}, children: children || [] });
  const ui: any = {
    text: (text: any, props?: any) => ({ kind: "text", props: { ...(props || {}), text }, children: [] }),
    icon: (name: any, props?: any) => ({ kind: "icon", props: { ...(props || {}), name }, children: [] })
  };
  for (const kind of ["badge", "row", "col", "button", "box", "image", "virtualList"]) ui[kind] = node(kind);
  return ui;
}

function findAll(root: any, predicate: (node: any) => boolean, out: any[] = []): any[] {
  if (!root) return out;
  if (Array.isArray(root)) { root.forEach((entry) => findAll(entry, predicate, out)); return out; }
  if (typeof root !== "object") return out;
  if (predicate(root)) out.push(root);
  findAll(root.children, predicate, out);
  if (root.kind === "virtualList") for (let i = 0; i < root.props.count; i += 1) findAll(root.props.renderRow(i), predicate, out);
  return out;
}
const byKey = (root: any, key: string): any => findAll(root, (n) => n.props && n.props.key === key)[0];
const matching = (root: any, pattern: RegExp): any[] => findAll(root, (n) => n.props && pattern.test(String(n.props.key)));
const images = (root: any): any[] => findAll(root, (n) => n.kind === "image");

function setup(state: Record<string, any> = {}, extra: Record<string, any> = {}) {
  const ui = makeUi();
  const cache = new Map<string, any>();
  const load = (entry: string, fromDir: string = guiDir): any => {
    const resolved = isAbsolute(entry) ? entry : resolve(fromDir, entry);
    if (cache.has(resolved)) return cache.get(resolved);
    const mod = { exports: {} as any };
    runInNewContext(readFileSync(resolved, "utf8"), {
      module: mod, exports: mod.exports, console, setTimeout, clearTimeout,
      require: (id: string) => {
        if (id === "@opencode/ui") return ui;
        if (id.startsWith(".")) return load(id, dirname(resolved));
        throw new Error(`Unexpected GUI require: ${id}`);
      }
    }, { filename: resolved });
    cache.set(resolved, mod.exports);
    return mod.exports;
  };
  const calls = { open: [] as any[], fired: 0, editors: {} as Record<string, string> };
  const editor = (name: string) => ({ SetText: (value: string) => { calls.editors[name] = value; } });
  const host: any = {
    state: { sessionId: "s1", activeProject: "all", projects: [], workerDetails: [], workerHistory: [], activeWorkers: [], activity: [], labDetailId: "", labReturnId: "", creativeLabDecision: null, creativeLabMeetings: [], compareA: "", compareB: "", ...state },
    t: (key: string) => key,
    fire: () => { calls.fired += 1; },
    thumbFor: (path: string) => ({ handle: path }),
    requestOpen: async (request: any) => { calls.open.push(request); },
    editors: { compareA: editor("compareA"), compareB: editor("compareB") },
    ...extra
  };
  const lab = load("modules/team-lab.js");
  const render = (width = 360) => lab.renderLab(host, "s1", { width, contentWidth: width });
  // Host image loaders run after the first render.
  const settled = async (width = 360) => { render(width); await new Promise((done) => setTimeout(done, 0)); return render(width); };
  return { host, load, render, settled, calls };
}

const media = ["p/a.png", "p/b.png", "p/clip.mp4", "p/c.png", "p/d.png", "p/e.png"];
const decisionWith = (mediaPaths: string[]) => ({
  projectId: "p1", path: "p/concepts.md", title: "Spring", updatedAt: "2026-12-26T10:00:00Z",
  excerpt: "Route B.", hasRecommendation: false, truncated: false, mediaPaths
});
const detailEnv = (mediaPaths: string[] = media, state: Record<string, any> = {}, extra: Record<string, any> = {}) =>
  setup({ creativeLabDecision: decisionWith(mediaPaths), labDetailId: "synthesis", ...state }, extra);

const seat = (id: string, extra: Record<string, unknown> = {}) => ({
  id, roleId: "creative-lab-seat", label: id, seatLabel: id, status: "completed", model: "openai/gpt-5",
  seatRound: "ideation", startedAt: "2026-12-26T09:00:00Z", endedAt: "2026-12-26T09:00:12Z", ...extra
});
const running = (id: string) => seat(id, { status: "running", endedAt: "" });

describe("Creative Lab visual mockup grid", () => {
  it("shows four contain thumbnails on a surface-1 matte and a +N toggle", async () => {
    const env = detailEnv();
    let tree = await env.settled();
    expect(matching(tree, /^team-lab-media-\d+$/)).toHaveLength(4);
    expect(images(tree).map((n) => n.props.fit)).toEqual(["contain", "contain", "contain"]);
    expect(byKey(tree, "team-lab-media-frame-0").props.fill).toBe("surface-1");
    expect(byKey(tree, "team-lab-media-glyph-2").props.name).toBe("outline-video");
    expect(byKey(tree, "team-lab-media-name-0").props).toMatchObject({ text: "a.png", truncate: true });
    expect(byKey(tree, "team-lab-media-grid").props.cols).toBe(2);
    expect(byKey(env.render(300), "team-lab-media-grid").props.cols).toBe(1);
    expect(byKey(tree, "team-lab-media-more").props.text).toBe("+2 more");
    byKey(tree, "team-lab-media-more").props.onPress();
    tree = env.render();
    expect(matching(tree, /^team-lab-media-\d+$/)).toHaveLength(6);
    byKey(tree, "team-lab-media-more").props.onPress();
    expect(matching(env.render(), /^team-lab-media-\d+$/)).toHaveLength(4);
  });

  it("omits the toggle for four files or fewer and keeps render pure", () => {
    const env = detailEnv(media.slice(0, 4));
    const before = JSON.stringify(env.host.state);
    expect(byKey(env.render(), "team-lab-media-more")).toBeUndefined();
    expect(JSON.stringify(env.host.state)).toBe(before);
    expect(env.calls).toMatchObject({ fired: 0, open: [] });
  });

  it("falls back to a kind icon when no thumbnail is available", () => {
    const tree = detailEnv(["p/a.png"], {}, { thumbFor: () => null }).render();
    expect(images(tree)).toHaveLength(0);
    expect(byKey(tree, "team-lab-media-glyph-0").props.name).toBe("photo");
  });

  it("expands a tile in place with a larger preview and direct actions", async () => {
    const env = detailEnv();
    byKey(env.render(), "team-lab-media-1").props.onPress();
    let tree = await env.settled();
    expect(env.calls.open).toEqual([]);
    expect(byKey(tree, "team-lab-media-1").props.border).toBe("border-strong");
    expect(byKey(tree, "team-lab-media-preview").props).toMatchObject({ fit: "contain", image: { handle: "p/b.png" } });
    byKey(tree, "team-lab-media-open").props.onPress();
    expect(env.calls.open).toEqual([{ sessionId: "s1", path: "p/b.png", mode: "studio" }]);
    byKey(tree, "team-lab-media-compare-a").props.onPress();
    byKey(tree, "team-lab-media-compare-b").props.onPress();
    expect(env.host.state).toMatchObject({ compareA: "p/b.png", compareB: "p/b.png" });
    expect(env.calls.editors).toEqual({ compareA: "p/b.png", compareB: "p/b.png" });
    tree = env.render();
    expect(byKey(tree, "team-lab-media-compare-a").props.variant).toBe("neutral");
    byKey(tree, "team-lab-media-1").props.onPress();
    expect(byKey(env.render(), "team-lab-media-expanded")).toBeUndefined();
  });

  it("offers no compare slots for a non-visual file", () => {
    const tree = detailEnv(["p/vo.mp3"], { labExpandedMedia: "p/vo.mp3" }).render();
    expect(byKey(tree, "team-lab-media-open")).toBeTruthy();
    expect(byKey(tree, "team-lab-media-compare-a")).toBeUndefined();
    expect(byKey(tree, "team-lab-media-compare-pair")).toBeUndefined();
  });

  it("loads the matching concept pair into Compare in one click", () => {
    const env = detailEnv(["p/moodboard.png", "p/concept-b.png", "p/concept-a.png"]);
    byKey(env.render(), "team-lab-media-compare-pair").props.onPress();
    expect(env.calls.open).toEqual([{ sessionId: "s1", path: "p/concept-a.png", mode: "compare", compareWith: "p/concept-b.png" }]);
  });

  it("prefers two files of one kind, and writes state when the host cannot open", () => {
    const env = detailEnv(["p/clip.mp4", "p/x.png", "p/y.png"], {}, { requestOpen: undefined });
    byKey(env.render(), "team-lab-media-compare-pair").props.onPress();
    expect(env.host.state).toMatchObject({ compareA: "p/x.png", compareB: "p/y.png", tab: "compare" });
    expect(env.calls.editors).toEqual({ compareA: "p/x.png", compareB: "p/y.png" });
  });

  it("previews up to four concepts inside the decision card without nested actions", () => {
    const env = setup({ creativeLabDecision: decisionWith(media) });
    const strip = byKey(byKey(env.render(), "team-lab-decision"), "team-lab-strip");
    expect(matching(strip, /^team-lab-strip-frame-\d+$/)).toHaveLength(4);
    expect(images(strip).every((n) => n.props.fit === "contain")).toBe(true);
    expect(findAll(strip, (n) => Boolean(n.props.onPress))).toHaveLength(0);
    expect(byKey(setup({ creativeLabDecision: decisionWith([]) }).render(), "team-lab-strip")).toBeUndefined();
  });
});

describe("Creative Lab settled-seat folding", () => {
  const busy = [running("r1"), seat("d1"), seat("d2"), seat("d3"), seat("bad", { status: "failed" })];
  const seatKeys = (tree: any) => matching(tree, /^team-lab-seat-[^-]+$/).map((n) => n.props.key.slice("team-lab-seat-".length));

  it("collapses completed seats while others run, and toggles them", () => {
    const env = setup({ workerDetails: busy });
    let tree = env.render();
    expect(seatKeys(tree).sort()).toEqual(["bad", "r1"]);
    const toggle = byKey(tree, "team-lab-settled-toggle");
    expect(byKey(toggle, "team-lab-settled-label").props.text).toBe("+3 completed seats");
    toggle.props.onPress();
    tree = env.render();
    expect(seatKeys(tree).sort()).toEqual(["bad", "d1", "d2", "d3", "r1"]);
    expect(byKey(tree, "team-lab-settled-label").props.text).toBe("Hide completed seats");
    byKey(tree, "team-lab-settled-toggle").props.onPress();
    expect(seatKeys(env.render())).toHaveLength(2);
  });

  it("does not carry the expanded choice to another session", () => {
    const env = setup({ workerDetails: busy });
    byKey(env.render(), "team-lab-settled-toggle").props.onPress();
    env.host.state.sessionId = "s2";
    expect(seatKeys(env.render())).toHaveLength(2);
  });

  it("never hides seats of a finished meeting or below the thresholds", () => {
    for (const workerDetails of [
      [seat("a"), seat("b"), seat("c"), seat("d"), seat("e")],
      [running("r"), seat("a"), seat("b"), seat("c")],
      [running("r"), running("q"), running("s"), seat("a"), seat("b")]
    ]) {
      const tree = setup({ workerDetails }).render();
      expect(byKey(tree, "team-lab-settled-toggle")).toBeUndefined();
      expect(seatKeys(tree)).toHaveLength(workerDetails.length);
    }
  });

  it("folds each meeting on its own", () => {
    const meetings = [
      { id: "live", seatIds: ["r1", "d1", "d2", "d3", "bad"], decision: decisionWith([]) },
      { id: "old", seatIds: ["o1", "o2", "o3", "o4", "o5"] }
    ];
    const old = ["o1", "o2", "o3", "o4", "o5"].map((id) => seat(id));
    const env = setup({ workerDetails: [...busy, ...old], creativeLabMeetings: meetings });
    let tree = env.render();
    expect(byKey(tree, "team-lab-settled-toggle-live")).toBeTruthy();
    expect(byKey(tree, "team-lab-decision-live")).toBeTruthy();
    expect(byKey(tree, "team-lab-meeting-old")).toBeTruthy();
    expect(byKey(tree, "team-lab-seats-old")).toBeUndefined();
    byKey(tree, "team-lab-previous-row-old").props.onPress();
    tree = env.render();
    expect(byKey(tree, "team-lab-settled-toggle-live")).toBeTruthy();
    expect(byKey(tree, "team-lab-settled-toggle-old")).toBeUndefined();
    expect(seatKeys(byKey(tree, "team-lab-meeting-old"))).toHaveLength(5);
  });
});

describe("Creative Lab seat polish", () => {
  it("puts status at the end of the title line and keeps duration mono", () => {
    const tree = setup({ workerDetails: [seat("a")] }).render();
    const head = byKey(tree, "team-lab-seat-a-head");
    expect(head.children[head.children.length - 1].props.key).toBe("team-lab-status-a");
    expect(byKey(tree, "team-lab-duration-a").props).toMatchObject({ text: "12s", mono: true });
  });

  it("shows a one-line empty state with the reported reason", () => {
    const tree = setup({ workerDetails: [seat("a", { status: "failed", failureClass: "timeout" })] }).render();
    expect(byKey(tree, "team-lab-preview-a").props).toMatchObject({ text: "Result: Not reported · timeout", truncate: true });
  });

  it("omits empty metadata in the seat detail", () => {
    const bare = seat("a", { model: "", startedAt: "", endedAt: "" });
    const tree = setup({ workerDetails: [bare], labDetailId: "a" }).render();
    for (const name of ["lens", "model", "variant", "effort", "range", "duration", "tools", "lastTool"]) {
      expect(byKey(tree, "team-lab-detail-" + name), name).toBeUndefined();
    }
  });

  it("keeps reported metadata, mono times and session actions", () => {
    const full = seat("a", { toolCount: 2, lastTool: "read", childSessionId: "child" });
    const tree = setup({ workerDetails: [full], labDetailId: "a" }, { openInspect: () => {} }).render();
    expect(byKey(tree, "team-lab-detail-range-value").props.mono).toBe(true);
    expect(byKey(tree, "team-lab-detail-duration-value").props).toMatchObject({ text: "12s", mono: true });
    expect(byKey(tree, "team-lab-detail-tools-value").props.text).toBe("2");
    expect(byKey(tree, "team-lab-detail-session")).toBeTruthy();
    expect(byKey(tree, "team-lab-detail-inspect")).toBeTruthy();
    const top = byKey(tree, "team-lab-detail-top");
    expect(top.children[1].props.grow).toBe(1);
  });
});
