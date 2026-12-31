import { describe, expect, it } from "vitest";
import { findById, getEffectiveStyle, parseSvg, queryNodes } from "../src/svg-xml";
import { applyEditBatch } from "../src/svg-edit";
import { auditSvgDocument } from "../src/svg-audit";
import { buildProof } from "../src/svg-proof";
import { listPages } from "../src/svg-pages";
import { SVG_HEAD } from "./pro-harness";
import type { EditOp } from "../src/types";

describe("page, clone and knockout edges", () => {
  it("keeps the first page in step with resize_canvas", () => {
    const result = applyEditBatch(`${SVG_HEAD}</svg>`, [{ op: "add_page", id: "p2" }, { op: "resize_canvas", width: 400, height: 300 }] as EditOp[]);
    expect(listPages(parseSvg(result.svg))[0]).toMatchObject({ x: 0, y: 0, width: 400, height: 300 });
  });
  it("does not pass contrast over a <use> of a raster image", () => {
    const svg = `${SVG_HEAD}<defs><image id="src" width="200" height="200" href="data:image/png;base64,iVBORw0KGgo="/></defs><use href="#src"/><text x="20" y="100" fill="#ffffff">Hi</text></svg>`;
    expect(auditSvgDocument({ svgXml: svg }).issues.map((issue) => issue.code)).toContain("unmeasurable_over_raster");
  });
  it("keeps white knockouts on the logo sheet and inverts them for the reversed proof", () => {
    const sheet = buildProof(parseSvg(`${SVG_HEAD}<circle id="mark" cx="100" cy="100" r="80" fill="#e11d48"/><rect id="hole" x="80" y="80" width="40" height="40" fill="#fff"/></svg>`), "logo_sheet");
    expect(getEffectiveStyle(findById(sheet, "mark")!, "fill")).toBe("#000000");
    expect(getEffectiveStyle(findById(sheet, "hole")!, "fill")).toBe("#ffffff");
    expect(queryNodes(sheet, "feColorMatrix")[0].attrs.values).toBe("-1 0 0 0 1 0 -1 0 0 1 0 0 -1 0 1 0 0 0 1 0");
  });
  it("treats an all-white mark as ink instead of erasing it", () => {
    const sheet = buildProof(parseSvg(`${SVG_HEAD}<circle id="mark" cx="100" cy="100" r="80" fill="white"/></svg>`), "logo_sheet");
    expect(getEffectiveStyle(findById(sheet, "mark")!, "fill")).toBe("#000000");
  });
});
