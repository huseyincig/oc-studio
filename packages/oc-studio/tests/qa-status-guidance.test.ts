import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { createDefaultConfig } from "../src/config.js";
import { registerQaProofTool } from "../src/qa/proof-tool.js";
import { registerQaTool } from "../src/qa/qa-tool.js";

const HERO = "projects/p1/exports/hero.svg";

let root: string;
beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), "qa-guidance-"));
  mkdirSync(join(root, "projects/p1/exports"), { recursive: true });
  writeFileSync(join(root, HERO), "<svg/>");
});
afterEach(() => rmSync(root, { recursive: true, force: true }));

function tool(register: typeof registerQaTool | typeof registerQaProofTool): any {
  const tools: any[] = [];
  register({ add: (entry: unknown) => tools.push(entry) }, {
    workspaceDir: root, ctx: {}, config: createDefaultConfig(),
  });
  return tools[0];
}

describe("reviewer guidance", () => {
  it("asks the reviewer for the final status without stamping one", async () => {
    const { content, output } = await tool(registerQaTool).execute({ files: [HERO] });
    const saved = JSON.parse(readFileSync(join(root, output.reportPath), "utf8"));
    expect(saved).not.toHaveProperty("status");
    expect(saved.technical.status).toBe(output.status);
    expect(content).toMatch(/top-level `status`.*pass.*fail.*incomplete/);
  });

  it("names regions when region_contrast is given crops", async () => {
    const input = {
      mode: "region_contrast", deliverable: "post", files: [HERO], crops: [{ x: 0, y: 0, width: 1, height: 1 }],
    };
    await expect(tool(registerQaProofTool).execute(input))
      .rejects.toThrow('Use "regions" instead of "crops" for region_contrast.');
  });
});
