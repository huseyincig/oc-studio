/** PowerShell 5.1 `Set-Content -Encoding UTF8` and Notepad prefix user JSON with a UTF-8 BOM. */
import { createHash } from "node:crypto";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, describe, expect, it } from "vitest";
import { brandSummaryFor } from "../src/brand-summary.js";
import { loadConfig } from "../src/config.js";
import { applyDoctor } from "../src/doctor/doctor-installers.js";
import { loadOcStudioModelsPreset, readTargetDocument } from "../src/doctor/doctor-models.js";
import { probeOcStudioConfig } from "../src/doctor/doctor-probes-env.js";
import { writeQaReport } from "../src/qa/qa-report.js";
import { annotateQaStatus } from "../src/qa/qa-status.js";
import { cleanupTempDirs, makeRepoFixture } from "./doctor-fixtures.js";

const PRESET = readFileSync(
  join(dirname(fileURLToPath(import.meta.url)), "..", "examples", "oc-studio.opencode-go.json"),
  "utf8",
);
const REPORT = "projects/p1/qa/qa-report.json";
const HERO = "projects/p1/exports/hero.png";

afterEach(cleanupTempDirs);

const put = (path: string, content: string): void => {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, content, "utf8");
};
const withBom = (value: unknown): string => `\uFEFF${JSON.stringify(value)}`;

describe("BOM-prefixed user JSON", () => {
  it("loads project settings without warnings", () => {
    const fx = makeRepoFixture();
    const path = join(fx.workspaceDir, ".opencode", "oc-studio.json");
    put(path, withBom({ global: { sharedLibraryDir: "brand-library", defaultEffort: "deep" } }));
    const loaded = loadConfig({
      workspaceDir: fx.workspaceDir,
      packageRoot: fx.packageRoot,
      userConfigDir: join(fx.homeDir, "config"),
    });
    expect(loaded.warnings).toEqual([]);
    expect(loaded.loadedPaths).toContain(path);
    expect(loaded.config.global).toMatchObject({ sharedLibraryDir: "brand-library", defaultEffort: "deep" });
  });

  it("passes the doctor config probe", () => {
    const fx = makeRepoFixture();
    put(join(fx.workspaceDir, ".opencode", "oc-studio.json"), withBom({ global: { defaultEffort: "deep" } }));
    const probe = probeOcStudioConfig(fx.deps);
    expect(probe.status).toBe("ok");
    expect(JSON.stringify(probe)).not.toMatch(/failed to parse/);
  });

  it("reads and patches the role model config", async () => {
    const fx = makeRepoFixture({
      listModels: async () => [{ providerID: "opencode-go", id: "muse-ember-1.1", modelID: "muse-ember-1.1" }],
    });
    put(join(fx.packageRoot, "examples", "oc-studio.opencode-go.json"), PRESET);
    const path = join(fx.workspaceDir, ".opencode", "oc-studio.json");
    put(path, withBom({ global: { sharedLibraryDir: "brand-library" } }));
    expect(readTargetDocument(fx.deps, path)).toEqual({
      ok: true,
      doc: { global: { sharedLibraryDir: "brand-library" } },
    });
    const result = await applyDoctor(fx.deps, { confirm: true, targets: ["oc-studio-models"], scope: "project" });
    expect(result.actions.map((action) => action.status)).toEqual(["fixed"]);
    const written = JSON.parse(readFileSync(path, "utf8")) as { global: Record<string, unknown>; roles: object };
    expect(written.global.sharedLibraryDir).toBe("brand-library");
    expect(Object.keys(written.roles).length).toBeGreaterThan(0);
  });

  it("loads a re-saved role model preset", () => {
    const fx = makeRepoFixture();
    put(join(fx.packageRoot, "examples", "oc-studio.opencode-go.json"), `\uFEFF${PRESET}`);
    expect(Object.keys(loadOcStudioModelsPreset(fx.deps)?.roles ?? {}).length).toBeGreaterThan(0);
  });

  it("summarizes the brand kit", () => {
    const fx = makeRepoFixture();
    put(join(fx.workspaceDir, "brand", "brand-kit.json"), withBom({ client: "Acme", colors: ["#fff"] }));
    expect(brandSummaryFor(fx.workspaceDir)).toMatchObject({ hasKit: true, brandName: "Acme", colors: ["#fff"] });
  });

  it("verifies hashes from a QA report", async () => {
    const fx = makeRepoFixture();
    put(join(fx.workspaceDir, HERO), "one");
    const sha256 = createHash("sha256").update("one").digest("hex");
    put(join(fx.workspaceDir, REPORT), withBom({
      checked: [HERO],
      fileHashes: [{ path: HERO, sha256, sizeBytes: 3, checkedAt: "now" }],
    }));
    const [row] = await annotateQaStatus(fx.workspaceDir, [{ path: REPORT, kind: "document" }]);
    expect(row!.qa).toMatchObject({ hashStatus: "verified", stale: false });
  });

  it("merges into an existing QA report", async () => {
    const fx = makeRepoFixture();
    const path = join(fx.workspaceDir, REPORT);
    put(path, withBom({ notes: "keep me" }));
    await writeQaReport(fx.workspaceDir, REPORT, { status: "pass", files: [], findings: [] }, "now");
    expect(JSON.parse(readFileSync(path, "utf8"))).toMatchObject({ notes: "keep me" });
  });
});
