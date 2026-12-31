import { describe, expect, it } from "vitest";
import { auditSvgDocument } from "../src/svg-audit";
import { tracePathSubpaths } from "../src/svg-path-bounds";

const audit = (body: string, size = 400) => auditSvgDocument({ svgXml: `<svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}" viewBox="0 0 ${size} ${size}">${body}</svg>` });
const of = (body: string, code: string) => audit(body).issues.filter((issue) => issue.code === code);
const hits = (body: string) => of(body, "text_leader_overlap").map((issue) => issue.severity);
// Estimated box: x 100..210, y 184..204.
const label = `<text id="t" x="100" y="200" font-size="20" fill="#000000">ABCDEFGHIJ</text>`;
const line = (x1: number, y1: number, x2: number, y2: number, extra = "") => `<line x1="${x1}" y1="${y1}" x2="${x2}" y2="${y2}" stroke="#000000" ${extra}/>`;
const path = (d: string, extra = `fill="none" stroke="#000000"`) => `<path d="${d}" ${extra}/>`;

describe("audit work budgets", () => {
  it("still finds a crossed label among 205 labels", () => {
    const labels = Array.from({ length: 205 }, (_, i) => `<text id="n${i}" x="${(i % 10) * 90 + 10}" y="${Math.floor(i / 10) * 30 + 30}" font-size="12">abc</text>`).join("");
    const report = audit(`${labels}${line(20, 5, 20, 45)}`, 1000);
    expect(report.issues.some((issue) => issue.code === "text_leader_overlap" && issue.severity === "error")).toBe(true);
    expect(report.complete).toBe(false);
    expect(report.issues.filter((issue) => issue.code === "audit_pair_budget_reached").every((issue) => issue.severity === "warning")).toBe(true);
  });

  it("does not let shapes painted after the text consume the contrast budget", () => {
    const later = Array.from({ length: 1000 }, (_, i) => `<rect x="${i % 100}" y="0" width="2" height="2"/>`).join("");
    const texts = Array.from({ length: 30 }, (_, i) => `<text x="5" y="${i * 12 + 20}" font-size="10">a</text>`).join("");
    expect(audit(`${texts}${later}`).complete).toBe(true);
  });

  it("completes a small document", () => {
    expect(audit(label).complete).toBe(true);
  });

  it("stays bounded for high-vertex leader and cover paths and says so", () => {
    const zigzag = Array.from({ length: 60_000 }, (_, i) => `L${100 + (i % 110)} ${185 + (i % 2) * 18}`).join(" ");
    const started = Date.now();
    const report = audit(`${path(`M100 185 ${zigzag}`)}${path(`M90 170 ${zigzag} Z`, `fill="#ffffff"`)}${label}`);
    expect(Date.now() - started).toBeLessThan(5000);
    expect(report.complete).toBe(false);
    expect(of(`${path(`M100 185 ${zigzag}`)}${label}`, "audit_pair_budget_reached")[0]?.severity).toBe("warning");
  });
});

describe("scaled geometry", () => {
  it("scales stroke width into root space", () => {
    const scaled = (extra: string) => `<g transform="scale(10)">${line(5, 22, 30, 22, `stroke-width="1" ${extra}`)}</g>${label}`;
    expect(hits(scaled(""))).toHaveLength(0);
    // Centreline at y=220; a 1-unit stroke is 10px thick but stays below the box, 4 units reaches it.
    expect(hits(`<g transform="scale(10)">${line(15, 12, 15, 18, `stroke-width="1"`)}</g>${label}`)).toEqual(["error"]);
    expect(hits(`<g transform="scale(10)">${line(15, 12, 15, 18, `stroke-width="1" vector-effect="non-scaling-stroke"`)}</g>${label}`)).toHaveLength(0);
  });

  it("scales font size for the underline exemption", () => {
    const text = `<g transform="scale(4)"><text x="25" y="50" font-size="5">ABCDEFGHIJ</text></g>`;
    expect(hits(`${text}${line(101, 203, 208, 203, `stroke-width="4"`)}`)).toHaveLength(0);
    expect(hits(`${text}${line(101, 194, 208, 194, `stroke-width="12"`)}`)).toEqual(["error"]);
  });
});

describe("underline and highlight strokes", () => {
  it.each([
    ["curved underline", `${label}${path("M102 202 Q130 206 155 202 T208 203")}`],
    ["multi-segment underline", `${label}${path("M102 202 L140 204 L175 201 L208 203")}`],
    ["thicker underline", `${label}${line(101, 203, 208, 203, `stroke-width="5"`)}`],
    ["highlighter behind the text", `${line(102, 195, 208, 195, `stroke-width="14"`)}${label}`],
  ])("exempts a %s", (_name, body) => {
    expect(hits(body)).toEqual([]);
  });

  it("only warns about an uneven stroke behind the text", () => {
    expect(hits(`${path("M102 190 L150 200 L208 190", `fill="none" stroke="#000000" stroke-width="10"`)}${label}`)).toEqual(["warning"]);
  });

  it.each([
    ["curve entering from outside", `${label}${path("M20 240 Q60 200 150 201")}`],
    ["vertical leader behind the text", `${line(160, 186, 160, 202)}${label}`],
    ["thick stroke over the glyphs", `${label}${line(102, 195, 208, 195, `stroke-width="14"`)}`],
  ])("still blocks a %s", (_name, body) => {
    expect(hits(body)).toEqual(["error"]);
  });
});

describe("opaque covers", () => {
  const leader = line(155, 120, 155, 260);
  const fill = `fill="#ffffff"`;

  it("samples elliptical arcs", () => {
    const [circle] = tracePathSubpaths("M0 10 A10 10 0 0 1 20 10 A10 10 0 0 1 0 10 Z");
    expect(Math.min(...circle.points.map((point) => point.y))).toBeCloseTo(0, 0);
    expect(Math.max(...circle.points.map((point) => point.y))).toBeCloseTo(20, 0);
  });

  it("honours a two-arc circular badge", () => {
    expect(hits(`${leader}${path("M95 194 A60 60 0 0 1 215 194 A60 60 0 0 1 95 194 Z", fill)}${label}`)).toEqual([]);
  });

  it("fills overlapping same-direction subpaths under nonzero only", () => {
    const d = "M90 170 H170 V220 H90 Z M140 170 H230 V220 H140 Z";
    expect(hits(`${leader}${path(d, fill)}${label}`)).toEqual([]);
    expect(hits(`${leader}${path(d, `${fill} fill-rule="evenodd"`)}${label}`)).toEqual(["error"]);
  });

  it("combines adjacent plates", () => {
    const plate = (y: number, height: number) => `<rect x="90" y="${y}" width="140" height="${height}" fill="#ffffff"/>`;
    expect(hits(`${leader}${plate(170, 25)}${plate(195, 30)}${label}`)).toEqual([]);
  });
});

describe("callout-focused crossings", () => {
  const cross = (extra = "") => `${line(10, 10, 100, 100, extra)}${line(10, 100, 100, 10, extra)}`;

  it("ignores unlabelled hatching and grids", () => {
    expect(of(cross(), "leader_leader_crossing")).toEqual([]);
  });

  it.each([
    ["marker-ended strokes", cross(`marker-end="url(#m)"`)],
    ["callout groups", `<g inkscape:label="callout">${line(10, 10, 100, 100)}</g><g inkscape:label="callout">${line(10, 100, 100, 10)}</g>`],
  ])("flags %s", (_name, body) => {
    expect(of(body, "leader_leader_crossing")).toHaveLength(1);
  });

  it("aggregates a dense set of crossings", () => {
    const rows = Array.from({ length: 20 }, (_, i) => line(10, 20 + i * 10, 300, 20 + i * 10, `marker-end="url(#m)"`));
    const columns = Array.from({ length: 20 }, (_, i) => line(20 + i * 10, 10, 20 + i * 10, 300, `marker-end="url(#m)"`));
    const issues = of(`${rows.join("")}${columns.join("")}`, "leader_leader_crossing");
    expect(issues).toHaveLength(9);
    expect(issues.at(-1)?.details?.additional).toBe(392);
  });
});
