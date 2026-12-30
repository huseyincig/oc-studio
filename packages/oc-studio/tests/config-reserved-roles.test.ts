import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, describe, expect, it } from "vitest";
import { loadConfig } from "../src/config.js";

const packageRoot = join(dirname(fileURLToPath(import.meta.url)), "..");
const RESERVED = ["__proto__", "constructor", "prototype", "toString", "valueOf", "hasOwnProperty"];
let workspace = "";

afterEach(() => rmSync(workspace, { recursive: true, force: true }));

describe("reserved role ids", () => {
  it("ignores prototype-chain role names from project config files", () => {
    workspace = mkdtempSync(join(tmpdir(), "oc-studio-reserved-"));
    mkdirSync(join(workspace, ".opencode"), { recursive: true });
    const entries = RESERVED.map((id) => `${JSON.stringify(id)}:{"model":"p/m"}`).join(",");
    writeFileSync(join(workspace, ".opencode", "oc-studio.json"), `{"roles":{${entries}}}`, "utf8");
    const { config, warnings } = loadConfig({ workspaceDir: workspace, packageRoot, userConfigDir: workspace });
    for (const id of RESERVED) {
      expect(Object.hasOwn(config.roles, id)).toBe(false);
      expect(warnings.some((warning) => warning.includes(`"${id}"`))).toBe(true);
    }
    expect(Object.getPrototypeOf(config.roles)).toBe(Object.prototype);
  });
});
