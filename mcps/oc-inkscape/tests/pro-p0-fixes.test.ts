import { afterEach, describe, expect, it } from "vitest";
import { findById, parseSvg } from "../src/svg-xml";
import { applyLpeToElement } from "../src/svg-builders";
import { applyAlignDistribute } from "../src/svg-edit";
import { auditSvgDocument } from "../src/svg-audit";
import type { BoundingBox, LpeKind } from "../src/types";
import { callTool, cleanupTempDirs, createProHarness, data, newDoc, SVG_HEAD } from "./pro-harness";

afterEach(cleanupTempDirs);
const box = (x: number, y: number, width: number, height: number): BoundingBox => ({ user: { x, y, width, height }, px: { x, y, width, height } });

describe("P0: Live Path Effect keys and control geometry", () => {
  const apply = (kind: LpeKind, params: Record<string, unknown> = {}) =>
    applyLpeToElement(parseSvg(`<svg viewBox="0 0 100 100"><path id="p" d="M 10 20 L 50 20 L 50 60 Z"/></svg>`), "p", kind, params).attrs;

  it.each([
    ["bend", "bend_path"], ["power_stroke", "powerstroke"], ["rotate_copies", "copy_rotate"],
    ["pattern_along_path", "skeletal"], ["perspective_envelope", "perspective-envelope"], ["envelope", "envelope"],
  ] as const)("maps %s to effect=%s", (kind, effect) => {
    expect(apply(kind).effect).toBe(effect);
  });

  it("writes real offset_points for powerstroke and rejects the fake offsets", () => {
    const attrs = apply("power_stroke");
    expect(attrs.offset_points).toMatch(/^[\d.]+,[\d.]+( \| [\d.]+,[\d.]+)+$/);
    expect(attrs).not.toHaveProperty("start_offset");
    expect(attrs).not.toHaveProperty("end_offset");
    expect(apply("power_stroke", { offsetPoints: [[0, 2], [1.5, 6]] }).offset_points).toBe("0,2 | 1.5,6");
    expect(() => apply("power_stroke", { startOffset: 5 })).toThrow(/offset_points/);
  });

  it("derives control geometry from the target bounds", () => {
    expect(apply("bend").bendpath).toBe("M 10,40 L 50,40");
    expect(apply("pattern_along_path").pattern).toMatch(/^M /);
    expect(apply("rotate_copies", { numCopies: 4 })).toMatchObject({ num_copies: "4", rotation_angle: "90", origin: "30,40" });
    expect(apply("perspective_envelope")).toMatchObject({ up_left_point: "10,20", up_right_point: "50,20", down_left_point: "10,60", down_right_point: "50,60" });
    expect(apply("envelope")).toMatchObject({ bendpath1: "M 10,20 L 50,20", bendpath3: "M 10,60 L 50,60" });
  });

  it("reports that headless export does not bake the effect", async () => {
    const { server } = createProHarness();
    const { docId } = await newDoc(server, `${SVG_HEAD}<path id="p" d="M 10 20 L 50 20"/></svg>`);
    const result = data(await callTool(server, "doc_lpe", { docId, targetId: "p", lpe: "perspective_envelope" }));
    expect(result).toMatchObject({ requiresLiveRecompute: true, effect: "perspective-envelope" });
    expect(result.note).toMatch(/bake/i);
  });
});

describe("P0: layers_png keeps definitions", () => {
  it("preserves root styles, gradients and defs nested in other layers", async () => {
    const { server, renderedSvgs } = createProHarness();
    const { docId } = await newDoc(server, `${SVG_HEAD}<style>.a{fill:url(#g1)}</style><linearGradient id="g1"><stop offset="0" stop-color="#f00"/></linearGradient><g id="l1" inkscape:groupmode="layer" inkscape:label="one"><defs><linearGradient id="g2"/></defs><rect id="shared" width="5" height="5"/></g><g id="l2" inkscape:groupmode="layer" inkscape:label="two"><rect class="a" width="10" height="10" style="stroke:url(#g2)"/><use href="#shared"/></g></svg>`);
    data(await callTool(server, "doc_export", { docId, profile: "layers_png", outputPath: "exports/l.png" }));
    const second = parseSvg(renderedSvgs.at(-1)!);
    expect(renderedSvgs.at(-1)).toContain("<style>");
    for (const id of ["g1", "g2", "shared", "l2"]) expect(findById(second, id), id).not.toBeNull();
    expect(findById(second, "l1")).toBeNull();
  });
});

describe("P0: alignment inside transformed groups", () => {
  it("converts root-space deltas into the parent's local space", () => {
    const svg = `${SVG_HEAD}<g transform="translate(50 50) scale(2)"><g transform="rotate(90)"><rect id="r" x="0" y="-10" width="10" height="10"/></g></g></svg>`;
    const result = applyAlignDistribute(svg, { r: box(50, 50, 20, 20) }, { mode: "left", targetIds: ["r"] });
    // local translate(tx,ty) maps to root (-2ty, 2tx); a root delta of (-50, 0) needs (0, 25)
    expect(findById(parseSvg(result.svg), "r")!.attrs.transform).toBe("translate(0, 25)");
  });
});

describe("P0: contrast over raster images", () => {
  const audit = (body: string) => auditSvgDocument({ svgXml: `${SVG_HEAD}${body}</svg>` }).issues;
  const label = (fill: string) => `<text id="t" x="20" y="100" style="font-size:20px;fill:${fill}">Hello</text>`;
  const image = `<image id="photo" x="0" y="0" width="200" height="200" href="data:image/png;base64,iVBORw0KGgo="/>`;

  it.each(["#ffffff", "#000000"])("reports %s text over a photo as unmeasurable", (fill) => {
    const issues = audit(image + label(fill));
    expect(issues.find((issue) => issue.code === "unmeasurable_over_raster")).toMatchObject({ elementId: "t", severity: "warning" });
    expect(issues.some((issue) => issue.code === "low_contrast")).toBe(false);
  });
  it("stays unmeasurable through a translucent scrim and measurable over an opaque plate", () => {
    const rect = (opacity: number) => `<rect x="0" y="0" width="200" height="200" style="fill:#000000;fill-opacity:${opacity}"/>`;
    expect(audit(image + rect(0.4) + label("#ffffff")).some((i) => i.code === "unmeasurable_over_raster")).toBe(true);
    expect(audit(image + rect(1) + label("#ffffff")).some((i) => i.code === "unmeasurable_over_raster")).toBe(false);
  });
  it("treats unsized images and image patterns as unmeasurable", () => {
    expect(audit(`<image href="data:image/png;base64,iVBORw0KGgo="/>${label("#ffffff")}`).some((i) => i.code === "unmeasurable_over_raster")).toBe(true);
    expect(audit(`<defs><pattern id="pat" width="200" height="200">${image}</pattern></defs><rect width="200" height="200" fill="url(#pat)"/>${label("#ffffff")}`).some((i) => i.code === "unmeasurable_over_raster")).toBe(true);
  });
});
