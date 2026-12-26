import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { runPathOps } from "../src/inkscape-runner";
import { auditSvgDocument } from "../src/svg-audit";
import { createDocumentSvg, createFilter } from "../src/svg-builders";
import { applyEditBatch } from "../src/svg-edit";
import { findById, parseSvg, serializeSvg } from "../src/svg-xml";
import type { InkscapeBinary, PathOpKind } from "../src/types";

const INKSCAPE_NS = "http://www.inkscape.org/namespaces/inkscape";
const svg = (body: string, attrs = `viewBox="0 0 100 100"`): string => `<svg xmlns="http://www.w3.org/2000/svg" xmlns:inkscape="${INKSCAPE_NS}" ${attrs}>${body}</svg>`;

describe("filter auto-region", () => {
  it("disables auto-region on every generated filter kind", () => {
    for (const kind of ["blur", "drop_shadow", "inner_shadow", "glow", "noise", "displacement", "morphology", "color_matrix", "custom"] as const) {
      const filter = createFilter({ id: "f", kind });
      expect(filter.attrs["inkscape:auto-region"], kind).toBe("false");
      expect(findById(parseSvg(svg(serializeSvg(filter))), "f")?.attrs["inkscape:auto-region"]).toBe("false");
    }
  });
  it("declares the inkscape namespace when the edited document lacks it", () => {
    const plain = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100"><rect id="r" width="10" height="10"/></svg>`;
    const result = applyEditBatch(plain, [{ op: "create_filter", id: "ds", kind: "drop_shadow", targetId: "r" }]);
    expect(parseSvg(result.svg).attrs["xmlns:inkscape"]).toBe(INKSCAPE_NS);
    expect(auditSvgDocument({ svgXml: result.svg }).issues.map((issue) => issue.code)).not.toContain("filter_auto_region");
    const created = applyEditBatch(createDocumentSvg(), [{ op: "create_filter", id: "ds", kind: "glow" }]);
    expect(created.svg.match(/xmlns:inkscape=/g)).toHaveLength(1);
  });
});

describe("Inkscape 1.4 audit warnings", () => {
  const rect = `<rect id="r" x="20" y="20" width="40" height="40" fill="#000000"/>`;
  const find = (body: string, code: string) => auditSvgDocument({ svgXml: svg(body + rect) }).issues.filter((issue) => issue.code === code);

  it("warns about feDropShadow", () => {
    const report = auditSvgDocument({ svgXml: svg(`<defs><filter id="f"><feDropShadow dx="2" dy="2"/></filter></defs>${rect}`) });
    expect(report.issues.find((issue) => issue.code === "fe_drop_shadow")).toMatchObject({ severity: "warning", elementId: "f" });
    expect(report.passed).toBe(true);
    expect(find(`<defs><filter id="f"><feGaussianBlur stdDeviation="2"/></filter></defs>`, "fe_drop_shadow")).toEqual([]);
  });
  it("warns about custom filter bounds without auto-region disabled", () => {
    for (const bounds of [`x="-25%"`, `y="-25%"`, `width="150%"`, `height="150%"`, `x="0" inkscape:auto-region="true"`]) {
      expect(find(`<defs><filter id="f" ${bounds}/></defs>`, "filter_auto_region"), bounds).toMatchObject([{ severity: "warning", elementId: "f" }]);
    }
    expect(find(`<defs><filter id="f" x="-25%" width="150%" inkscape:auto-region="false"/></defs>`, "filter_auto_region")).toEqual([]);
    expect(find(`<defs><filter id="f"/></defs>`, "filter_auto_region")).toEqual([]);
  });
  it("warns about an empty filter attribute", () => {
    expect(find(`<circle id="c" cx="50" cy="50" r="5" filter=""/>`, "empty_filter_attr")).toMatchObject([{ severity: "warning", elementId: "c" }]);
    expect(find(`<circle id="c" cx="50" cy="50" r="5" filter="url(#f)"/>`, "empty_filter_attr")).toEqual([]);
    expect(find("", "empty_filter_attr")).toEqual([]);
  });
});

describe("path operation geometry verification", () => {
  const binary: InkscapeBinary = { cliPath: "/usr/bin/inkscape", guiPath: "/usr/bin/inkscape", version: "1.4.0", platform: "linux", source: "path" } as InkscapeBinary;
  const dirs: string[] = [];
  afterEach(() => { for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true }); });

  async function run(before: string, after: string, op: PathOpKind = "simplify") {
    const dir = mkdtempSync(path.join(tmpdir(), "oc-geom-")); dirs.push(dir);
    const svgPath = path.join(dir, "work.svg"); writeFileSync(svgPath, before);
    return runPathOps(binary, svgPath, op, ["a", "b"], {
      executor: (invocation) => {
        const target = invocation.args.find((arg) => arg.startsWith("--export-filename="))!.slice("--export-filename=".length);
        writeFileSync(target, after);
        return { exitCode: 0, stdout: "", stderr: "" };
      },
    });
  }
  const shapes = svg(`<path id="a" d="M 10,10 H 30 V 30 Z"/><path id="b" d="M 40 40 C 50 40 60 50 60 60 S 70 80 80 80"/>`);

  it("flags a metadata and path-syntax rewrite as unchanged geometry", async () => {
    const rewritten = svg(`<metadata>resaved</metadata><path id="a" d="m 10,10 h 20 v 20 z" style="fill:#000000"/><path id="b" d="m 40,40 c 10,0 20,10 20,20 0,10 10,20 20,20"/>`);
    const result = await run(shapes, rewritten);
    expect(result).toMatchObject({ changed: true, verified: true, geometryChanged: false });
    expect(result.warning).toMatch(/visually/i);
  });
  it("reports real geometry, element count, transform and page changes", async () => {
    for (const after of [
      shapes.replace("H 30", "H 31"),
      shapes.replace(/<path id="b"[^>]*\/>/, ""),
      shapes.replace(`id="a"`, `id="a" transform="translate(5 0)"`),
      shapes.replace(`viewBox="0 0 100 100"`, `viewBox="10 10 70 70"`),
    ]) {
      const result = await run(shapes, after);
      expect(result).toMatchObject({ changed: true, geometryChanged: true });
      expect(result.warning).toBeUndefined();
    }
  });
  it("does not count shape-to-path conversion alone as a boolean result", async () => {
    const before = svg(`<rect id="a" x="10" y="10" width="20" height="20"/><polygon id="b" points="40,40 60,40 60,60"/>`);
    const converted = svg(`<path id="a" d="m 10,10 h 20 v 20 H 10 Z"/><path id="b" d="M 40,40 H 60 V 60 Z"/>`);
    expect(await run(before, converted, "union")).toMatchObject({ geometryChanged: false, warning: expect.any(String) });
    expect(await run(before, converted, "object_to_path")).toMatchObject({ geometryChanged: true });
  });
  const curved = {
    circle: {
      primitive: `<circle id="a" cx="30" cy="30" r="10"/>`,
      beziers: "M 40,30 C 40,35.522847 35.522847,40 30,40 24.477153,40 20,35.522847 20,30 20,24.477153 24.477153,20 30,20 c 5.522847,0 10,4.477153 10,10 z",
      arcs: "M 40,30 A 10,10 0 0 1 30,40 10,10 0 0 1 20,30 10,10 0 0 1 30,20 10,10 0 0 1 40,30 Z",
    },
    ellipse: {
      primitive: `<ellipse id="a" cx="30" cy="30" rx="20" ry="10" transform="translate(2 3)"/>`,
      beziers: "M 50,30 C 50,35.522847 41.045695,40 30,40 18.954305,40 10,35.522847 10,30 10,24.477153 18.954305,20 30,20 c 11.045695,0 20,4.477153 20,10 z",
      arcs: "M 50,30 A 20,10 0 0 1 30,40 20,10 0 0 1 10,30 20,10 0 0 1 30,20 20,10 0 0 1 50,30 Z",
    },
    "rounded rect": {
      primitive: `<rect id="a" x="40" y="40" width="40" height="30" rx="8" ry="8"/>`,
      beziers: "m 48,40 h 24 c 4.418278,0 8,3.581722 8,8 v 14 c 0,4.418278 -3.581722,8 -8,8 H 48 c -4.418278,0 -8,-3.581722 -8,-8 V 48 c 0,-4.418278 3.581722,-8 8,-8 z",
      arcs: "M 48,40 H 72 A 8,8 0 0 1 80,48 V 62 A 8,8 0 0 1 72,70 H 48 A 8,8 0 0 1 40,62 V 48 A 8,8 0 0 1 48,40 Z",
    },
  };
  const asPath = (primitive: string, d: string): string => `<path id="a" d="${d}"${/ transform="[^"]*"/.exec(primitive)?.[0] ?? ""}/>`;

  it.each(Object.entries(curved))("does not report a no-op boolean on a %s as a geometry change", async (_name, shape) => {
    for (const d of [shape.beziers, shape.arcs]) {
      const result = await run(svg(shape.primitive), svg(asPath(shape.primitive, d)), "union");
      expect(result).toMatchObject({ changed: true, geometryChanged: false, warning: expect.any(String) });
    }
  });
  it.each(Object.entries(curved))("still reports real boolean changes on a %s", async (_name, shape) => {
    const converted = asPath(shape.primitive, shape.beziers);
    for (const after of [
      asPath(shape.primitive, `${shape.beziers} M 29,29 h 2 v 2 h -2 z`),
      converted.replace(/ d="[^"]*"/, ` d="M 20,20 H 40 V 40 Z"`),
      converted.replace("<path", `<path transform="translate(9 9)"`).replace(/ transform="translate\(2 3\)"/, ""),
      converted + converted.replace(`id="a"`, `id="c"`),
    ]) {
      expect(await run(svg(shape.primitive), svg(after), "difference")).toMatchObject({ changed: true, geometryChanged: true });
    }
  });
  it("leaves a byte-identical result without a warning", async () => {
    const result = await run(shapes, shapes);
    expect(result).toMatchObject({ changed: false, geometryChanged: false });
    expect(result.warning).toBeUndefined();
  });
  it("warns instead of claiming a change when geometry cannot be parsed", async () => {
    const result = await run(shapes, "<svg><g></svg>");
    expect(result).toMatchObject({ changed: true, geometryChanged: false });
    expect(result.warning).toMatch(/could not be compared/i);
  });
});
