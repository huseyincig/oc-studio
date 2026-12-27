import { readFileSync } from "node:fs";
import { dirname, isAbsolute, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { runInNewContext } from "node:vm";
import { describe, expect, it } from "vitest";

const guiDir = join(dirname(fileURLToPath(import.meta.url)), "..", "gui-experimental");
const en: Record<string, string> = JSON.parse(readFileSync(join(guiDir, "locales", "en.json"), "utf8"));

function makeUi(): any {
  const node = (kind: string) => (props: any, children?: any) => ({ kind, props: props || {}, children: children || [] });
  const ui: any = {
    text: (text: any, props?: any) => ({ kind: "text", props: { ...(props || {}), text }, children: [] }),
    icon: (name: any, props?: any) => ({ kind: "icon", props: { ...(props || {}), name }, children: [] }),
    hex: (value: any) => ({ color: String(value) })
  };
  for (const kind of ["badge", "row", "col", "box", "button", "segmented", "select", "divider", "field", "loader", "shimmer", "image", "video", "dropZone", "dragItem", "frame", "splitPane", "openInButton", "markdown", "code", "embed"]) ui[kind] = node(kind);
  return ui;
}

function makeEnv(state: Record<string, any> = {}) {
  const ui = makeUi();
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
  const host: any = {
    state: { sessionId: "s1", activeProject: "all", projects: [], workerDetails: [], workerHistory: [], activeWorkers: [], activity: [], assets: [], ...state },
    t: (key: string, args?: Record<string, unknown>) =>
      (en[key] || key).replace(/\{\{(\w+)\}\}/g, (match, name) => (args && name in args ? String(args[name]) : match)),
    fire: () => undefined,
    thumbFor: () => null,
    requestOpen: async () => ({ ok: true })
  };
  return { host, load };
}

function findAll(root: any, predicate: (node: any) => boolean, out: any[] = []): any[] {
  if (!root) return out;
  if (Array.isArray(root)) { root.forEach((entry) => findAll(entry, predicate, out)); return out; }
  if (typeof root !== "object") return out;
  if (predicate(root)) out.push(root);
  findAll(root.children, predicate, out);
  return out;
}
const byKey = (root: any, key: string): any => findAll(root, (n) => n.props?.key === key)[0];
const childKeys = (node: any): string[] => node.children.filter(Boolean).map((child: any) => child.props.key);

describe("narrow Assets list row", () => {
  const path = "projects/2026-12-27-dikey-tanitim-videosu/deliverables/dikey-tanitim.mp4";

  it("gives the filename its own line, with badges and actions below", () => {
    const env = makeEnv({ assetView: "list", assets: [{ path, kind: "video", companionPreview: "projects/p/sources/a.kdenlive" }] });
    const tree = env.load("modules/assets-module.js").renderAssets({}, env.host, "s1", { width: 320, isCompact: true });
    const row = byKey(tree, "asset-row");
    expect(row.kind).toBe("col");
    expect(row.props).toMatchObject({ w: "full", minW: 0, clip: true });
    expect(childKeys(row)).toEqual(["asset-row-head", "asset-badges", "asset-actions"]);
    expect(childKeys(byKey(row, "asset-row-head"))[1]).toBe("asset-meta");
    expect(childKeys(byKey(row, "asset-row-head"))).toHaveLength(2);
    expect(byKey(row, "asset-meta").props).toMatchObject({ grow: 1, shrink: true, minW: 0, clip: true });
    expect(byKey(row, "asset-badges").props).toMatchObject({ wrap: true, w: "full", minW: 0 });
    expect(byKey(row, "asset-actions").props).toMatchObject({ wrap: true, w: "full", minW: 0 });
    expect(byKey(byKey(row, "asset-badges"), "asset-companion")).toBeTruthy();
    expect(byKey(byKey(row, "asset-actions"), "asset-preview")).toBeTruthy();
    expect(findAll(tree, (n) => n.kind === "dragItem")).toHaveLength(1);
  });
});

describe("Assets project scope banner", () => {
  const render = (projects: any[]) => {
    const env = makeEnv({ activeProject: "p1", projects });
    return env.load("modules/assets-module.js").renderAssets({}, env.host, "s1", { width: 960, isWide: true });
  };

  it("is not repeated below the panel's project bar", () => {
    expect(byKey(render([{ id: "p1" }]), "assets-project-scope")).toBeUndefined();
  });

  it("stays when no project list is available", () => {
    expect(byKey(render([]), "assets-project-scope")).toBeTruthy();
  });
});

describe("narrow Compare", () => {
  const render = (state: Record<string, any>, width: number) => {
    const env = makeEnv(state);
    return env.load("modules/compare-module.js").renderCompare({}, env.host, "s1", { width, contentWidth: width });
  };

  it("wraps the hint, empty and unsupported texts", () => {
    const empty = render({}, 320);
    for (const key of ["compare-hint", "compare-empty", "compare-pane-empty-A", "compare-pane-empty-B"]) {
      expect(byKey(empty, key).props.wrap, key).toBe(true);
    }
    const other = render({ compareA: "a/notes.zip", compareB: "a/scene.kra" }, 320);
    expect(byKey(other, "compare-other-A").props.wrap).toBe(true);
    expect(byKey(other, "compare-master-empty-B").props.wrap).toBe(true);
  });

  it("stacks the two path fields only on narrow panes", () => {
    const narrow = byKey(render({}, 440), "compare-editors");
    expect(narrow.kind).toBe("col");
    expect(narrow.props).toMatchObject({ gap: 6, w: "full", minW: 0 });
    expect(childKeys(narrow)).toEqual(["compare-field-a", "compare-field-b"]);
    for (const field of narrow.children) expect(field.props.grow).toBeUndefined();
    expect(byKey(render({}, 700), "compare-editors").kind).toBe("row");
  });

  it("keeps both compare modules within 450 lines", () => {
    for (const file of ["compare-module.js", "compare-controls.js"]) {
      expect(readFileSync(join(guiDir, "modules", file), "utf8").split("\n").length, file).toBeLessThanOrEqual(451);
    }
  });
});

describe("Preview back label", () => {
  const label = (returnTo: any) => {
    const env = makeEnv({ previewPath: "projects/p1/brief.md", returnTo });
    const tree = env.load("modules/preview-module.js").renderPreview({}, env.host, "s1", { width: 700 });
    return byKey(tree, "preview-back").props.text;
  };

  it("says Back when returning to a tab other than Assets", () => {
    expect(label({ tab: "team" })).toBe(en["team.lab.back"]);
  });

  it("says Back to list for Assets or with no origin", () => {
    for (const origin of [null, { tab: "assets" }, { tab: "preview" }]) expect(label(origin)).toBe(en["preview.back"]);
  });
});

describe("Queue brand QA advisories", () => {
  const advisory = (id: string, minute: string, files = 8, role = "motion-designer") => ({
    id, kind: "qa", status: "pending", roleId: role, timestamp: `2026-12-27T14:${minute}:00Z`,
    label: `No brand-guardian QA yet for ${files} file(s) from ${role}`
  });
  const guardian = (id: string, started: string, ended = started, status = "completed") => ({
    id, roleId: "brand-guardian", status, startedAt: `2026-12-27T14:${started}:00Z`, endedAt: `2026-12-27T14:${ended}:00Z`
  });
  const review = (state: Record<string, any>): string[] => {
    const env = makeEnv(state);
    return env.load("modules/team-queue-model.js").collectQueue(env.host.state).review.map((item: any) => item.id);
  };

  it("drops advisories raised before the latest completed brand-guardian run started", () => {
    expect(review({
      workerHistory: [guardian("g1", "10"), guardian("g2", "25", "26")],
      activity: [advisory("same", "25"), advisory("older", "20", 3)]
    })).toEqual([]);
  });

  it("keeps advisories for production after that run", () => {
    expect(review({ workerHistory: [guardian("g1", "25")], activity: [advisory("new", "30"), advisory("old", "20")] })).toEqual(["new"]);
  });

  it("ignores brand-guardian runs that did not complete", () => {
    expect(review({ workerHistory: [guardian("g1", "25", "26", "failed")], activity: [advisory("a", "20")] })).toEqual(["a"]);
  });

  it("keeps an advisory raised while the guardian run was already under way", () => {
    expect(review({ workerHistory: [guardian("g1", "00", "06")], activity: [advisory("video", "05")] })).toEqual(["video"]);
  });

  it("keeps the advisory when the guardian start is unknown", () => {
    const { startedAt: _unknown, ...ended } = guardian("g1", "25");
    expect(review({ workerHistory: [ended], activity: [advisory("a", "20")] })).toEqual(["a"]);
  });

  it("allows a receipt written up to two seconds after the guardian started", () => {
    const at = (id: string, seconds: string, role: string) => ({ ...advisory(id, "25", 8, role), timestamp: `2026-12-27T14:25:${seconds}Z` });
    expect(review({
      workerHistory: [guardian("g1", "25", "26")],
      activity: [at("within", "02", "motion-designer"), at("beyond", "03", "art-director")]
    })).toEqual(["beyond"]);
  });

  it("collapses identical pending advisories per role", () => {
    expect(review({ activity: [advisory("a", "25"), advisory("b", "24"), advisory("c", "23", 2), advisory("d", "22", 8, "art-director")] }))
      .toEqual(["a", "c", "d"]);
  });
});
