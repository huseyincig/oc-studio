import { existsSync, readFileSync, readdirSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, describe, expect, it } from "vitest";
import { createDefaultConfig } from "../src/config.js";
import { createContextHook } from "../src/delegation.js";
import { createHardwareBudget } from "../src/hardware-budget.js";
import { cleanupTempDirs, makeRepoFixture } from "./doctor-fixtures.js";

afterEach(cleanupTempDirs);

const PACKAGE_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");

describe("prompt-cache stability", () => {
  it.each(["creative-director", "art-director"])("builds byte-identical system parts for %s across turns", async (agent) => {
    let probes = 0;
    const fx = makeRepoFixture({
      // Machine readings that drift between turns must not reach the prompt.
      system: () => ({ cpuModel: "CPU", threads: 16 + probes, totalMemBytes: (32 + probes++) * 1024 ** 3 }),
      readDir: () => [],
    });
    const config = createDefaultConfig();
    const hook = createHardwareBudget({ deps: fx.deps, getConfig: () => config })
      .withDirectorHint(createContextHook(config));
    const turn = async (): Promise<string> => {
      const event = {
        agent,
        tools: { oc_delegate: {}, oc_doctor: {}, oc_doctor_apply: {}, read: {} },
        system: [{ type: "text" as const, text: "base prompt" }],
      };
      await hook(event);
      return JSON.stringify({ system: event.system, tools: Object.keys(event.tools) });
    };
    const first = await turn();
    for (let i = 0; i < 4; i += 1) expect(await turn()).toBe(first);
    expect(probes).toBeLessThanOrEqual(1);
    expect(first.includes("[Hardware budget]")).toBe(agent === "creative-director");
  });
});

describe("package contents", () => {
  const manifest = JSON.parse(readFileSync(join(PACKAGE_ROOT, "package.json"), "utf8")) as {
    files: string[];
    exports: Record<string, string | Record<string, string>>;
  };
  const present = (path: string): boolean => existsSync(join(PACKAGE_ROOT, path));

  it("lists the runtime directories", () => {
    expect(manifest.files).toEqual(expect.arrayContaining(
      ["dist", "gui-experimental", "mcps", "skills", "prompts", "upstream-manifest.json"]));
  });

  it("resolves every published file and entrypoint", () => {
    // `mcps/` is generated at prepack from the workspace servers.
    const missing = manifest.files.filter((path) => path !== "mcps" && !present(path));
    const targets = Object.values(manifest.exports)
      .flatMap((value) => (typeof value === "string" ? [value] : Object.values(value)));
    expect([...missing, ...targets.filter((path) => !present(path))]).toEqual([]);
    for (const dir of ["dist", "gui-experimental", "skills", "prompts"]) {
      expect(readdirSync(join(PACKAGE_ROOT, dir)).length, dir).toBeGreaterThan(0);
    }
  });

  it("has a source server, and a bundled one once generated, for each MCP", () => {
    for (const name of ["oc-inkscape", "oc-gimp", "oc-krita", "oc-pixabay"]) {
      expect(existsSync(join(PACKAGE_ROOT, "../../mcps", name, "src/index.ts")), name).toBe(true);
      if (present("mcps")) expect(present(`mcps/${name}/dist/index.js`), name).toBe(true);
    }
  });
});
