import { describe, expect, it } from "vitest";
import { auditSvgDocument } from "../src/svg-audit";

const audit = (body: string) => auditSvgDocument({
  svgXml: `<svg xmlns="http://www.w3.org/2000/svg" width="400" height="400" viewBox="0 0 400 400">${body}</svg>`,
});
const of = (body: string, code: string) => audit(body).issues.filter((issue) => issue.code === code);
// Estimated box: x 100..210, y 184..204 (10 chars x 20px x 0.55; baseline 200).
const label = `<text id="t" x="100" y="200" font-size="20" fill="#000000">ABCDEFGHIJ</text>`;
const line = (id: string, x1: number, y1: number, x2: number, y2: number, extra = "") => `<line id="${id}" x1="${x1}" y1="${y1}" x2="${x2}" y2="${y2}" stroke="#000000" stroke-width="1" ${extra}/>`;

describe("text_leader_overlap refinements", () => {
  it("reports a vertical leader slicing through a label as an error that fails the audit", () => {
    const report = audit(`${line("leader", 160, 120, 160, 260)}<text id="hole" x="100" y="200" font-size="20" fill="#000000">Çekiş deliği</text>`);
    const issue = report.issues.find((entry) => entry.code === "text_leader_overlap");
    expect(issue?.severity).toBe("error");
    expect(report.passed).toBe(false);
  });

  it.each([
    ["rect pill", `<rect x="90" y="178" width="130" height="32" rx="16" fill="#ffffff"/>`],
    ["path pill", `<path d="M90 178 H220 V210 H90 Z" fill="#ffffff"/>`],
    ["translated rect pill", `<g transform="translate(90 178)"><rect width="130" height="32" fill="#ffffff"/></g>`],
  ])("ignores a leader passing under an opaque %s behind the text", (_name, pill) => {
    expect(of(`${line("leader", 160, 120, 160, 260)}${pill}${label}`, "text_leader_overlap")).toEqual([]);
  });

  it.each([
    ["translucent fill", `<rect x="90" y="178" width="130" height="32" fill="#ffffff" fill-opacity="0.5"/>`],
    ["translucent group", `<g opacity="0.5"><rect x="90" y="178" width="130" height="32" fill="#ffffff"/></g>`],
    ["no fill", `<rect x="90" y="178" width="130" height="32" fill="none"/>`],
    ["partial cover", `<rect x="90" y="178" width="130" height="12" fill="#ffffff"/>`],
  ])("still flags a leader under a pill with %s", (_name, pill) => {
    expect(of(`${line("leader", 160, 120, 160, 260)}${pill}${label}`, "text_leader_overlap")).toHaveLength(1);
  });

  it("still flags a leader painted above the pill", () => {
    const pill = `<rect x="90" y="178" width="130" height="32" fill="#ffffff"/>`;
    expect(of(`${pill}${line("leader", 160, 120, 160, 260)}${label}`, "text_leader_overlap")).toHaveLength(1);
  });

  it("does not treat a stroked closed pill path behind its own label as a leader", () => {
    expect(of(`<path d="M90 176 H220 V212 H90 Z" fill="#ffffff" stroke="#000000"/>${label}`, "text_leader_overlap")).toEqual([]);
  });

  it.each([
    ["underline line", line("rule", 100, 202, 210, 202)],
    ["underline path", `<path d="M100 203 H212" fill="none" stroke="#000000"/>`],
    ["strikethrough", line("rule", 101, 194, 208, 194)],
  ])("exempts an intentional %s", (_name, rule) => {
    expect(of(`${label}${rule}`, "text_leader_overlap")).toEqual([]);
  });

  it.each([
    ["horizontal leader entering from outside at the underline zone", line("l", 20, 202, 150, 202)],
    ["horizontal leader entering from outside through the middle", line("l", 20, 194, 150, 194)],
    ["diagonal through glyphs", line("l", 110, 186, 200, 202)],
    ["thick bar", `<line x1="101" y1="194" x2="208" y2="194" stroke="#000000" stroke-width="8"/>`],
  ])("still flags a %s", (_name, leader) => {
    expect(of(`${label}${leader}`, "text_leader_overlap")).toHaveLength(1);
  });

  it("ignores a line running parallel beside rotated text", () => {
    const rotated = `<text id="rt" x="100" y="100" font-size="20" fill="#000000" transform="rotate(45 100 100)">ABCDEFGHIJ</text>`;
    expect(of(`${rotated}<line x1="100" y1="100" x2="180" y2="180" transform="translate(12 -12)" stroke="#000000"/>`, "text_leader_overlap")).toEqual([]);
  });

  it("keeps a barely visible decorative stroke at warning severity", () => {
    const [issue] = of(`${line("l", 160, 120, 160, 260, 'opacity="0.1"')}${label}`, "text_leader_overlap");
    expect(issue.severity).toBe("warning");
  });
});

describe("text_container_overflow", () => {
  const pill = (x: number, width: number, y = 176, height = 36) => `<rect id="pill" x="${x}" y="${y}" width="${width}" height="${height}" rx="18" fill="#eeeeee"/>`;

  it("is an error when the text clearly spills past its pill", () => {
    const report = audit(`${pill(90, 112)}${label}`);
    const issue = report.issues.find((entry) => entry.code === "text_container_overflow");
    expect(issue).toMatchObject({ severity: "error", elementId: "t" });
    expect(issue?.details?.containerId).toBe("pill");
    expect(report.passed).toBe(false);
  });

  it("is an error for a closed filled path container too", () => {
    expect(of(`<path d="M90 176 H202 V212 H90 Z" fill="#eeeeee"/>${label}`, "text_container_overflow")[0]?.severity).toBe("error");
  });

  it("warns about tight padding", () => {
    expect(of(`${pill(99, 112)}${label}`, "text_container_overflow")[0]?.severity).toBe("warning");
  });

  it.each([
    ["comfortable pill", pill(90, 130)],
    ["page background", `<rect x="0" y="0" width="400" height="400" fill="#ffffff"/>`],
    ["large card", `<rect x="90" y="100" width="130" height="200" fill="#ffffff"/>`],
    ["highlighter stripe", `<rect x="102" y="194" width="100" height="10" fill="#ffee00"/>`],
    ["pill painted over an outer card", `<rect x="96" y="180" width="118" height="28" fill="#000000"/>${pill(90, 130)}`],
  ])("stays quiet for a %s", (_name, shape) => {
    expect(of(`${shape}${label}`, "text_container_overflow")).toEqual([]);
  });

  it("ignores a rect painted after the text", () => {
    expect(of(`${label}${pill(90, 112)}`, "text_container_overflow")).toEqual([]);
  });
});

describe("leader_leader_crossing", () => {
  const tag = `<text id="tag" x="104" y="106" font-size="20">A</text><text id="tag-b" x="104" y="16" font-size="20">B</text>`;

  it("warns once when two labelled leaders cross", () => {
    const issues = of(`${line("a", 10, 10, 100, 100)}${line("b", 10, 100, 100, 10)}${tag}`, "leader_leader_crossing");
    expect(issues).toHaveLength(1);
    expect(issues[0].severity).toBe("warning");
    expect(issues[0].details?.pair).toEqual(["a", "b"]);
  });

  it.each([
    ["shared endpoint", `${line("a", 10, 10, 100, 100)}${line("b", 100, 101, 190, 10)}`],
    ["T junction", `${line("a", 10, 50, 100, 50)}${line("b", 50, 50.5, 50, 100)}`],
    ["collinear overlap", `${line("a", 10, 50, 100, 50)}${line("b", 50, 50, 150, 50)}`],
    ["parallel", `${line("a", 10, 50, 100, 50)}${line("b", 10, 60, 100, 60)}`],
    ["closed outline", `${line("a", 10, 50, 100, 50)}<path d="M40 30 H60 V70 H40 Z" fill="none" stroke="#000000"/>`],
    ["single self-crossing element", `<path d="M10 10 L100 100 M10 100 L100 10" fill="none" stroke="#000000"/>`],
  ])("stays quiet for a %s", (_name, body) => {
    expect(of(`${body}${tag}`, "leader_leader_crossing")).toEqual([]);
  });
});
