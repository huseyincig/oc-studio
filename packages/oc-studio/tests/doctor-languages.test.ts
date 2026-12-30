import { existsSync, mkdirSync, readFileSync, symlinkSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { buildLanguageInstallPlan } from "../src/doctor/language-plan.js";
import { readProductionLanguages, saveProductionLanguages } from "../src/doctor/doctor-languages.js";
import type { DoctorItem, DoctorTargetId } from "../src/doctor/doctor-types.js";
import type { HardwareReport } from "../src/doctor/hardware-profile.js";
import { upstream } from "../src/doctor/upstream-manifest.js";
import { cleanupTempDirs, makeRepoFixture, makeTempDir } from "./doctor-fixtures.js";

// The legacy %APPDATA% lookup builds win32 paths, which cannot exist on a POSIX test host.
const legacy = vi.hoisted(() => ({ file: undefined as string | undefined, calls: [] as unknown[][] }));
vi.mock("../src/config-paths.js", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../src/config-paths.js")>();
  return {
    ...actual,
    resolveGlobalConfigFile: (...args: Parameters<typeof actual.resolveGlobalConfigFile>) => {
      if (legacy.file !== undefined && args[0] === undefined) {
        legacy.calls.push(args);
        return legacy.file;
      }
      return actual.resolveGlobalConfigFile(...args);
    },
  };
});

afterEach(() => {
  legacy.file = undefined;
  legacy.calls.length = 0;
  cleanupTempDirs();
});

function fixture() {
  const fx = makeRepoFixture();
  return {
    ...fx,
    globalPath: join(fx.homeDir, ".config", "opencode", "oc-studio.json"),
    preferredPath: join(fx.workspaceDir, ".opencode", "oc-studio.json"),
    rootPath: join(fx.workspaceDir, "oc-studio.json"),
  };
}

function put(path: string, value: unknown): void {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, typeof value === "string" ? value : JSON.stringify(value));
}

const json = (path: string): unknown => JSON.parse(readFileSync(path, "utf8"));

describe("saveProductionLanguages", () => {
  it("writes globally for all and global scopes and reads back fresh", () => {
    for (const scope of ["all", "global"] as const) {
      const fx = fixture();
      expect(readProductionLanguages(fx.deps)).toBeUndefined();
      const saved = saveProductionLanguages(fx.deps, scope, ["TR-tr", "eng"]);
      expect(saved).toEqual({ status: "saved", path: fx.globalPath, languages: ["tr", "en"], effective: ["tr", "en"] });
      expect(json(fx.globalPath)).toEqual({ global: { productionLanguages: ["tr", "en"] } });
      expect(existsSync(fx.preferredPath)).toBe(false);
      expect(readProductionLanguages(fx.deps)).toEqual(["tr", "en"]);
    }
  });

  it("reports unchanged without rewriting the file", () => {
    const fx = fixture();
    const text = '{"global":{"productionLanguages":["de"]}}';
    put(fx.globalPath, text);
    expect(saveProductionLanguages(fx.deps, "global", ["de"]).status).toBe("unchanged");
    expect(readFileSync(fx.globalPath, "utf8")).toBe(text);
  });

  it("keeps a flat file flat so its other settings stay effective", () => {
    const fx = fixture();
    put(fx.globalPath, { defaultEffort: "deep", custom: { keep: 1 }, roles: {} });
    saveProductionLanguages(fx.deps, "global", ["tr"]);
    expect(json(fx.globalPath)).toEqual({
      defaultEffort: "deep", custom: { keep: 1 }, roles: {}, productionLanguages: ["tr"],
    });
  });

  it("writes under global and preserves unrelated keys", () => {
    const fx = fixture();
    const doc = { $schema: "x", global: { directorId: "creative-director" }, roles: { copywriter: { model: "a/b" } } };
    put(fx.globalPath, doc);
    saveProductionLanguages(fx.deps, "global", ["de"]);
    expect(json(fx.globalPath)).toEqual({
      ...doc, global: { directorId: "creative-director", productionLanguages: ["de"] },
    });
  });

  it("writes the project file only for explicit project scope", () => {
    const fx = fixture();
    const saved = saveProductionLanguages(fx.deps, "project", ["de"]);
    expect(saved.path).toBe(fx.preferredPath);
    expect(existsSync(fx.globalPath)).toBe(false);
  });

  it("updates an existing root project file instead of shadowing it", () => {
    const fx = fixture();
    put(fx.rootPath, { global: { defaultEffort: "low" } });
    expect(saveProductionLanguages(fx.deps, "project", ["en"]).path).toBe(fx.rootPath);
    expect(existsSync(fx.preferredPath)).toBe(false);
    expect(json(fx.rootPath)).toEqual({ global: { defaultEffort: "low", productionLanguages: ["en"] } });
  });

  it("prefers an existing .opencode project file over the root file", () => {
    const fx = fixture();
    put(fx.rootPath, {});
    put(fx.preferredPath, {});
    expect(saveProductionLanguages(fx.deps, "project", ["en"]).path).toBe(fx.preferredPath);
  });

  it("honors the legacy Windows %APPDATA% global file", () => {
    const fx = makeRepoFixture({ platform: "win32" });
    const legacyPath = join(fx.root, "appdata", "opencode", "oc-studio.json");
    put(legacyPath, { defaultEffort: "deep" });
    legacy.file = legacyPath;
    const saved = saveProductionLanguages(fx.deps, "global", ["tr"]);
    expect(saved.path).toBe(legacyPath);
    expect(saved.effective).toEqual(["tr"]);
    expect(json(legacyPath)).toEqual({ defaultEffort: "deep", productionLanguages: ["tr"] });
    expect(legacy.calls[0]).toEqual([undefined, fx.deps.env, "win32", fx.homeDir]);
  });

  it.each(["file", "directory", "root"])("rejects a symlinked project %s", (kind) => {
    const fx = fixture();
    const outside = makeTempDir("oc-outside-");
    const target = join(outside, "oc-studio.json");
    writeFileSync(target, "{}");
    if (kind === "directory") {
      symlinkSync(outside, join(fx.workspaceDir, ".opencode"), "dir");
    } else {
      const link = kind === "root" ? fx.rootPath : fx.preferredPath;
      mkdirSync(dirname(link), { recursive: true });
      symlinkSync(target, link);
    }
    expect(() => saveProductionLanguages(fx.deps, "project", ["tr"])).toThrow(/symlinked or out-of-workspace/);
    expect(readFileSync(target, "utf8")).toBe("{}");
  });

  it("throws on invalid JSON before writing", () => {
    const fx = fixture();
    put(fx.globalPath, "{ broken");
    expect(() => saveProductionLanguages(fx.deps, "global", ["tr"])).toThrow(/config-invalid/);
    expect(readFileSync(fx.globalPath, "utf8")).toBe("{ broken");
  });

  it("throws when no language is valid and writes nothing", () => {
    const fx = fixture();
    expect(() => saveProductionLanguages(fx.deps, "global", ["turkish"])).toThrow(/language/i);
    expect(existsSync(fx.globalPath)).toBe(false);
  });

  it("reports the project override as the effective value", () => {
    const fx = fixture();
    put(fx.preferredPath, { global: { productionLanguages: ["de"] } });
    const saved = saveProductionLanguages(fx.deps, "global", ["tr"]);
    expect(saved.languages).toEqual(["tr"]);
    expect(saved.effective).toEqual(["de"]);
  });
});

const item = (target: DoctorTargetId, installed: boolean): DoctorItem => ({
  id: target,
  target,
  title: target,
  status: installed ? "ok" : "missing",
  summary: "",
  fixable: !installed,
});

const memory = (totalMemMiB: number) => ({ totalMemMiB }) as HardwareReport;
const WHISPER = ["whisper-cpp", "whisper-model"];
const whisperMB = Math.round(upstream["whisper-model"].assets["ggml-small"].bytes / 1_000_000);

describe("buildLanguageInstallPlan", () => {
  it.each([
    [["tr"], ["seslen-tts", "cmudict"], ["piper-tts"], ["tur"]],
    [["en"], ["piper-tts"], ["seslen-tts", "cmudict"], ["eng"]],
    [["de"], ["piper-tts"], ["seslen-tts", "cmudict"], ["deu"]],
    [["tr", "en"], ["piper-tts", "seslen-tts", "cmudict"], [], ["tur", "eng"]],
    [["fr"], ["piper-tts"], ["seslen-tts", "cmudict"], ["fra"]],
    [["other"], [], ["piper-tts", "seslen-tts", "cmudict"], ["eng"]],
    [["es"], [], ["piper-tts", "seslen-tts", "cmudict"], ["eng"]],
    [["undecided"], ["piper-tts"], ["seslen-tts", "cmudict"], ["eng"]],
    [undefined, ["piper-tts"], ["seslen-tts", "cmudict"], ["tur", "deu", "eng", "fra"]],
  ])("plans %j", (languages, needed, deferred, ocr) => {
    const plan = buildLanguageInstallPlan(languages, undefined, []);
    expect(plan.configured).toBe(languages !== undefined);
    expect(plan.languages).toEqual(languages ?? []);
    expect(plan.recommendedTargets).toEqual([...needed, ...WHISPER]);
    expect(plan.deferredTargets).toEqual(deferred);
    expect(plan.alreadyInstalled).toEqual([]);
    expect(plan.ocrLanguages).toEqual(ocr);
  });

  it("separates installed targets using real item state", () => {
    const items = [item("seslen-tts", true), item("cmudict", false), item("whisper-model", true)];
    items.push({ ...item("whisper-cpp", false), status: "missing" });
    const plan = buildLanguageInstallPlan(["tr"], undefined, items);
    expect(plan.alreadyInstalled).toEqual(["seslen-tts", "whisper-model"]);
    expect(plan.recommendedTargets).toEqual(["cmudict", "whisper-cpp"]);
    expect(plan.upfrontDownloads.map((entry) => entry.target)).toEqual(["cmudict", "whisper-cpp"]);
    expect(plan.firstUseDownloads.map((entry) => entry.approxMB)).toEqual([330, 360]);
  });

  it("still discloses first-run voice weights after the packages are installed", () => {
    const installed = [item("seslen-tts", true)];
    const plan = buildLanguageInstallPlan(["tr"], memory(4096), installed);
    expect(plan.firstUseDownloads.map((entry) => [entry.target, entry.approxMB]))
      .toEqual([["seslen-tts", 330], ["seslen-tts", 360]]);
    expect(plan.firstUseDownloads.every((entry) => entry.label.includes("unless already cached"))).toBe(true);
  });

  it("notes only the languages without a managed voice, and never Kokoro or edge-tts", () => {
    for (const code of ["es", "ar", "ja", "other"]) {
      expect(buildLanguageInstallPlan([code], undefined, []).notes.join("\n"))
        .toContain(`No managed offline voice for: ${code}.`);
    }
    const covered = buildLanguageInstallPlan(["tr", "en", "de", "fr"], undefined, []);
    expect(covered.notes.join("\n")).not.toContain("No managed offline voice");
    expect(JSON.stringify([covered, buildLanguageInstallPlan(["es"], undefined, [])])).not.toMatch(/edge-tts|kokoro/i);
  });

  it("discloses the pinned Piper download from the manifest and skips uv for voices only", () => {
    const voicesMB = Math.round(
      Object.values(upstream["piper-voices"].assets).reduce((total, asset) => total + asset.bytes, 0) / 1_000_000,
    );
    expect(voicesMB).toBe(456);
    const fresh = buildLanguageInstallPlan(["fr"], undefined, [item("uv", false)]);
    expect(fresh.upfrontDownloads.find((entry) => entry.target === "piper-tts")!.approxMB).toBe(voicesMB);
    const voicesOnly: DoctorItem = {
      ...item("piper-tts", false), version: upstream["piper-tts"].version, detail: "voices: missing",
    };
    const pending = buildLanguageInstallPlan(["fr"], undefined, [item("uv", false), voicesOnly]);
    expect(pending.recommendedTargets).toContain("piper-tts");
    expect(pending.recommendedTargets).not.toContain("uv");
  });

  it("does not recommend Piper where no wheel exists", () => {
    const unsupported: DoctorItem = {
      ...item("piper-tts", true), status: "unsupported", errorCode: "unsupported",
    };
    const plan = buildLanguageInstallPlan(["en"], undefined, [item("uv", false), unsupported]);
    expect(plan.notes.join("\n")).toContain("Piper TTS is not available on this platform");
    expect(plan.recommendedTargets).not.toContain("piper-tts");
    expect(plan.recommendedTargets).not.toContain("uv");
    expect(plan.alreadyInstalled).not.toContain("piper-tts");
  });

  it("lists one shared whisper model with its manifest size", () => {
    const plan = buildLanguageInstallPlan(["tr", "en", "de"], undefined, []);
    const models = plan.upfrontDownloads.filter((entry) => entry.target === "whisper-model");
    expect(models).toHaveLength(1);
    expect(models[0]!.label).toContain("ggml-small.bin");
    expect(models[0]!.approxMB).toBe(whisperMB);
    expect(plan.upfrontDownloads.find((entry) => entry.target === "piper-tts")!.approxMB).toBe(456);
    expect(plan.upfrontDownloads.find((entry) => entry.target === "cmudict")!.approxMB).toBe(4);
  });

  const seslen = (version: string | undefined, cached: boolean): DoctorItem => ({
    ...item("seslen-tts", cached && version !== undefined),
    ...(version ? { version } : {}),
    detail: cached ? "voice-weights: cached" : "voice-weights: missing",
  });
  const seslenMB = (entries: ReadonlyArray<{ target: string; approxMB: number | null }>) =>
    entries.filter((entry) => entry.target === "seslen-tts").map((entry) => entry.approxMB);

  it("discloses uncached voice weights upfront, once, with uv first", () => {
    const plan = buildLanguageInstallPlan(["tr"], undefined, [item("uv", false), seslen(undefined, false)]);
    expect(plan.recommendedTargets.slice(0, 2)).toEqual(["uv", "seslen-tts"]);
    expect(plan.upfrontDownloads[0]).toEqual({ target: "uv", label: "uv Python environment manager", approxMB: 30 });
    expect(plan.upfrontDownloads[1]).toEqual({
      target: "seslen-tts", label: "Seslen TTS packages and voice weights", approxMB: 330,
    });
    expect(seslenMB(plan.firstUseDownloads)).toEqual([360]);
    expect(plan.firstUseDownloads.every((entry) => entry.label.includes("unless already cached"))).toBe(true);
    expect(plan.notes.join("\n")).toContain("1.45 GiB");
  });

  it("pre-warms an installed Seslen without asking for uv", () => {
    const installed = seslen(upstream["seslen-tts"].version, false);
    const plan = buildLanguageInstallPlan(["tr"], undefined, [item("uv", false), installed]);
    expect(plan.recommendedTargets).not.toContain("uv");
    expect(plan.upfrontDownloads[0]).toEqual({
      target: "seslen-tts", label: "Seslen TTS voice weights pre-warm", approxMB: 330,
    });
    expect(seslenMB(plan.firstUseDownloads)).toEqual([360]);
  });

  it("omits cached voice weights from both lists", () => {
    for (const version of [upstream["seslen-tts"].version, undefined]) {
      const plan = buildLanguageInstallPlan(["tr"], undefined, [seslen(version, true)]);
      expect(seslenMB(plan.upfrontDownloads)).toEqual(version ? [] : [null]);
      expect(seslenMB(plan.firstUseDownloads)).toEqual([360]);
    }
  });

  it("adds uv only for a Python voiceover tool and only when it is missing", () => {
    expect(buildLanguageInstallPlan(["en"], undefined, [item("uv", false)]).recommendedTargets[0]).toBe("uv");
    expect(buildLanguageInstallPlan(["en"], undefined, [item("uv", true)]).recommendedTargets).not.toContain("uv");
    const done = [item("uv", false), item("piper-tts", true)];
    expect(buildLanguageInstallPlan(["en"], undefined, done).recommendedTargets).not.toContain("uv");
  });

  it("never suggests the removed EMA Lightning voice, even on low memory hosts", () => {
    const plan = buildLanguageInstallPlan(["tr"], memory(4096), []);
    expect(JSON.stringify(plan)).not.toMatch(/ema[- ]lightning|torch/i);
    expect(plan).toEqual(buildLanguageInstallPlan(["tr"], undefined, []));
  });

  it("notes languages without a pinned OCR pack", () => {
    expect(buildLanguageInstallPlan(["es", "tr"], undefined, []).notes.join("\n")).toMatch(/No pinned OCR.*es/);
    expect(buildLanguageInstallPlan(["fr", "tr"], undefined, []).notes.join("\n")).not.toContain("No pinned OCR");
    expect(buildLanguageInstallPlan(["en"], undefined, []).notes).toEqual([]);
  });
});
