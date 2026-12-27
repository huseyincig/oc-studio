import { existsSync, readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { runInNewContext } from "node:vm";
import { describe, expect, it } from "vitest";

const guiDir = join(dirname(fileURLToPath(import.meta.url)), "..", "gui-experimental");

const node = (kind: string) => (props: any, children?: any) => ({ kind, props: props || {}, children: children || [] });
const ui = {
  text: (text: any, props?: any) => ({ kind: "text", props: { ...(props || {}), text }, children: [] }),
  row: node("row"), col: node("col"), box: node("box"),
};

function load(entry: string, fromDir: string = guiDir): any {
  const file = resolve(fromDir, entry);
  const mod = { exports: {} as any };
  runInNewContext(readFileSync(file, "utf8"), {
    module: mod, exports: mod.exports,
    require: (id: string) => (id === "@opencode/ui" ? ui : load(id, dirname(file))),
  }, { filename: file });
  return mod.exports;
}

const findAll = (root: any, match: (n: any) => boolean): any[] => {
  if (!root) return [];
  const own = match(root) ? [root] : [];
  return own.concat((root.children || []).flatMap((child: any) => findAll(child, match)));
};
const textNode = (root: any, text: string) => findAll(root, (n) => n.kind === "text" && n.props.text === text)[0];

describe("timeline idle tail", () => {
  const { buildTimeline } = load("modules/team-timeline-scale.js");
  const start = Date.UTC(2026, 11, 25, 9, 0);
  const later = start + 16 * 3600_000;
  const done = { timed: true, startedTs: start, endedTs: start + 60_000 };

  it("ends a completed session at its latest real timestamp", () => {
    const model = buildTimeline([done], [{ ts: start + 90_000 }], later);
    expect(model.max).toBe(start + 90_000);
    expect(model.breaks).toHaveLength(0);
    expect(model.activeMs).toBe(90_000);
  });

  it("does not stretch duration-only or marker spans to the refresh time", () => {
    const model = buildTimeline([
      { timed: true, startedTs: start, durationMs: 60_000 },
      { timed: true, startedTs: start + 1000, lastEventTs: start + 120_000 },
    ], [], later);
    expect(model.max).toBe(start + 120_000);
  });

  it("keeps the axis running to now while a worker is running", () => {
    const model = buildTimeline([done, { timed: true, startedTs: start + 30_000, running: true }], [], later);
    expect(model.max).toBe(later);
  });
});

describe("normalizeRoles model and effort", () => {
  const { normalizeRoles } = load("rpc-helpers.js");
  const t = (key: string) => key;

  it("preserves the reported model and default effort", () => {
    const [role] = normalizeRoles([{ id: "copywriter", model: "p/m", defaultEffort: "deep", disabled: true }], t);
    expect(role).toEqual({
      id: "copywriter", label: "role.copywriter", custom: false, disabled: true, model: "p/m", defaultEffort: "deep",
    });
  });

  it("uses empty strings when they are missing or not strings", () => {
    const rows = normalizeRoles(["copywriter", { id: "x", model: { id: 1 }, defaultEffort: 3 }], t);
    for (const role of rows) expect(role).toMatchObject({ model: "", defaultEffort: "" });
  });
});

describe("studio-ui primitives", () => {
  const studioUi = () => load("shell/studio-ui.js");

  it("exists and stays small", () => {
    const file = join(guiDir, "shell", "studio-ui.js");
    expect(existsSync(file)).toBe(true);
    expect(readFileSync(file, "utf8").split("\n").length).toBeLessThanOrEqual(220);
  });

  it("picks the usable width and detects wide panes", () => {
    const { usableWidth, isWidePane } = studioUi();
    expect(usableWidth({ contentWidth: 400, width: 500 })).toBe(400);
    expect(usableWidth({ contentWidth: 0, width: 500 })).toBe(500);
    expect(usableWidth({ contentWidth: NaN, width: Infinity }, 320)).toBe(320);
    expect(usableWidth(undefined)).toBe(440);
    expect(isWidePane({ width: 860 })).toBe(true);
    expect(isWidePane({ width: 859 })).toBe(false);
    expect(isWidePane({ width: 700 }, 640)).toBe(true);
  });

  it("turns Markdown into a plain excerpt", () => {
    const { plainExcerpt } = studioUi();
    const source = "<!-- note\n -->\n# Title\n\n- **bold** and __strong__\n* *soft* `code`\n1. [label](https://x.test/a_(b)) end";
    expect(plainExcerpt(source, 200)).toBe("Title bold and strong soft code label end");
  });

  it("keeps literal symbols", () => {
    const { plainExcerpt } = studioUi();
    expect(plainExcerpt("2 * 3 * 4 and *.png or *.jpg, snake_case_name `__init__`", 200))
      .toBe("2 * 3 * 4 and *.png or *.jpg, snake_case_name __init__");
  });

  it("caps with an ellipsis and never fabricates", () => {
    const { plainExcerpt } = studioUi();
    expect(plainExcerpt("abcdefghij", 5)).toBe("abcd…");
    expect(plainExcerpt("abcde", 5)).toBe("abcde");
    expect(plainExcerpt("<!-- only -->", 20)).toBe("");
    expect(plainExcerpt(undefined, 20)).toBe("");
  });

  it("formats clock durations", () => {
    const { formatDurationClock } = studioUi();
    expect([15, 125, 14.98, 3725].map(formatDurationClock)).toEqual(["00:15", "02:05", "00:15", "62:05"]);
    expect([0, -3, NaN, Infinity, undefined].map(formatDurationClock)).toEqual(["", "", "", "", ""]);
  });

  it("builds short type tags", () => {
    const { typeBadgeText } = studioUi();
    expect(["a/b.mp4", "x.PNG?v=1", "n.md", "art.kra", "i.html", "p.fcpxml"].map(typeBadgeText))
      .toEqual(["MP4", "PNG", "MD", "KRA", "HTML", "FCPXM"]);
    expect(["", "README", "dir.v2/file", ".gitignore", "end."].map(typeBadgeText)).toEqual(["", "", "", "", ""]);
  });

  it("lays out a short value beside its label", () => {
    const tree = studioUi().kvRow("k", "Codec", "H.264", { mono: true, selectable: true, color: "text-weak" });
    expect(tree.kind).toBe("row");
    expect(tree.props).toMatchObject({ key: "k", w: "full", minW: 0, clip: true });
    expect(textNode(tree, "H.264").props).toMatchObject({
      truncate: true, help: "H.264", mono: true, selectable: true, color: "text-weak",
    });
    const wrapper = findAll(tree, (n) => n.kind === "box" && n.children.includes(textNode(tree, "H.264")))[0];
    expect(wrapper.props).toMatchObject({ grow: 1, shrink: true, minW: 0, clip: true });
  });

  it("stacks when asked, compact or long", () => {
    const { kvRow } = studioUi();
    for (const tree of [
      kvRow("a", "L", "v", { stacked: true }), kvRow("b", "L", "v", { compact: true }), kvRow("c", "L", "v".repeat(60)),
    ]) expect(tree.kind).toBe("col");
    expect(kvRow("d", "L", "v".repeat(60), { stacked: false }).kind).toBe("row");
  });

  it("draws a metric tile", () => {
    const tree = studioUi().metricTile("m", "FPS", 29.97);
    expect(tree.props).toMatchObject({
      key: "m", fill: "surface-2", border: "border-weak", radius: 8, w: "full", minW: 0, clip: true,
    });
    expect(textNode(tree, "FPS").props.size).toBe(10);
    expect(textNode(tree, "29.97").props).toMatchObject({ size: 13, weight: "semibold", mono: true });
  });
});
