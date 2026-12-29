import {
  existsSync, lstatSync, mkdirSync, readFileSync, readlinkSync, readdirSync, symlinkSync, writeFileSync,
} from "node:fs";
import { dirname, join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { planInstallTarget } from "../src/doctor/doctor-install-catalog.js";
import { applyDoctor } from "../src/doctor/doctor-installers.js";
import { inDataDir } from "../src/doctor/doctor-optional-tools.js";
import { extraPathDirs } from "../src/doctor/doctor-probe-helper.js";
import { runDoctor } from "../src/doctor/doctor-probes-env.js";
import { SESLEN_VOICE_FILES } from "../src/doctor/doctor-seslen-cache.js";
import { seslenTtsCliPath, seslenTtsVenvPython } from "../src/doctor/doctor-seslen-tts.js";
import {
  DOCTOR_ALL_TARGETS, DOCTOR_OPTIONAL_TARGETS, DOCTOR_TARGET_IDS, createDoctorDeps, doctorTargetTitle,
} from "../src/doctor/doctor-types.js";
import type { DoctorDeps, DoctorExec, DoctorReport, DoctorTargetId } from "../src/doctor/doctor-types.js";
import {
  applyUvInstall, probeUv, shouldAutoInjectUv, uvBinaryName, uvInstallDir,
} from "../src/doctor/doctor-uv.js";
import { loadUpstreamManifest, upstream } from "../src/doctor/upstream-manifest.js";
import {
  buildTestTarGz, cleanupTempDirs, execFail, execResult, makeRepoFixture,
} from "./doctor-fixtures.js";
import { buildTestZip, sha256Hex } from "./doctor-zip-fixture.js";

const DIGESTS = {
  "win32-x64": "4599e5fcab7f4eb1c1524c2ead0a95f825971b5d32015cdc22477193b4b7e27f",
  "win32-arm64": "8499027486706f43a068b484e8ff22cc2eafe84d9207da46de848832544ff404",
  "darwin-x64": "07fdb9ee2c47f75a690aa112499a47795d16f4d4c6003e1fb039d129a7f75f45",
  "darwin-arm64": "9f29a3f22aff771cb5695eb5e3f77e359177e6d09ea0278b0aa3928ec6b63fb1",
  "linux-x64": "5ef099434875a9c9178db4c6d058b829f9b0619aaf9258ee38dec848acc216b9",
  "linux-arm64": "8c02faed8eca1fba99194a9ee56c4795ff78d894bb28559cc2898257d7a88fef",
} as const;
type Key = keyof typeof DIGESTS;

afterEach(() => {
  for (const key of Object.keys(DIGESTS) as Key[]) upstream.uv.assets[key].sha256 = DIGESTS[key];
  cleanupTempDirs();
});

const posixOnly = describe.skipIf(process.platform === "win32");

const tarball = (): Buffer => buildTestTarGz([
  { name: "uv-x86_64-unknown-linux-gnu/", type: "5" },
  { name: "uv-x86_64-unknown-linux-gnu/uv", data: "#!/bin/sh\n", mode: 0o755 },
  { name: "uv-x86_64-unknown-linux-gnu/uvx", data: "#!/bin/sh\n", mode: 0o755 },
]);

function create(path: string, content = "#!/bin/sh\n"): void {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, content, { mode: 0o755 });
}

/** A fixture whose lookups never see tools installed on the machine running the tests. */
function sandbox(options: { platform?: NodeJS.Platform; archive?: Buffer; exec?: DoctorExec } = {}) {
  const platform = options.platform ?? "linux";
  const base = makeRepoFixture({ platform });
  const fetched: string[] = [];
  const calls: Array<{ file: string; args: string[] }> = [];
  const handler: DoctorExec = options.exec ?? (async (file, args) =>
    args[0] === "--version" && /uvx?(\.exe)?$/.test(file)
      ? execResult(file, args, { stdout: "uv 0.14.0" })
      : execFail(file, args));
  const deps = createDoctorDeps({
    ...base.deps,
    arch: "x64",
    existsSync: (candidate) => candidate.startsWith(base.root) && existsSync(candidate),
    exec: async (file, args, execOptions) => {
      calls.push({ file, args: [...args] });
      return handler(file, args, execOptions);
    },
    fetchImpl: (async (input: string | URL) => {
      fetched.push(String(input));
      return options.archive ? new Response(new Uint8Array(options.archive)) : new Response(null, { status: 503 });
    }) as typeof fetch,
  });
  const key = `${platform}-x64` as Key;
  if (options.archive) upstream.uv.assets[key].sha256 = sha256Hex(options.archive);
  return { ...base, deps, fetched, calls };
}

function virtualDeps(platform: NodeJS.Platform, files: string[], env: NodeJS.ProcessEnv = {}): DoctorDeps {
  const win = platform === "win32";
  const homeDir = win ? "C:\\Users\\Alice" : "/home/u";
  return createDoctorDeps({
    platform,
    homeDir,
    workspaceDir: homeDir,
    packageRoot: homeDir,
    env: { HOME: homeDir, USERPROFILE: homeDir, PATH: win ? "C:\\Tools" : "/usr/bin", ...env },
    existsSync: (candidate) => files.includes(candidate),
    exec: async (file, args) => execResult(file, args, { stdout: "uv 0.9.1 (abc 2025-01-01)" }),
  });
}

describe("uv manifest pin", () => {
  it("pins uv 0.14.0 with a digest for every platform and architecture", () => {
    expect(upstream.uv).toMatchObject({ policy: "artifact", version: "0.14.0" });
    expect(upstream.uv.releasePage).toBe("https://github.com/astral-sh/uv/releases/tag/0.14.0");
    const source = upstream.uv.source as { repo: string; assetPattern: string };
    expect(source.repo).toBe("astral-sh/uv");
    for (const [key, sha256] of Object.entries(DIGESTS)) {
      const asset = upstream.uv.assets[key as Key];
      expect(asset.sha256).toBe(sha256);
      expect(asset.url).toContain("https://github.com/astral-sh/uv/releases/download/0.14.0/uv-");
      expect(asset.url.endsWith(key.startsWith("win32") ? ".zip" : ".tar.gz")).toBe(true);
      expect(new RegExp(source.assetPattern).test(asset.url.split("/").at(-1)!)).toBe(true);
    }
  });

  it.each(Object.keys(DIGESTS))("rejects a manifest without the %s asset", (key) => {
    const raw = JSON.parse(readFileSync(new URL("../upstream-manifest.json", import.meta.url), "utf8"));
    delete raw.components.uv.assets[key];
    expect(() => loadUpstreamManifest(raw)).toThrow(`components.uv.assets.${key}`);
  });
});

describe("uv registration", () => {
  it("is the first target, is an add-on and belongs to all", async () => {
    expect(DOCTOR_TARGET_IDS[0]).toBe("uv");
    expect(DOCTOR_OPTIONAL_TARGETS).toContain("uv");
    expect(DOCTOR_ALL_TARGETS).toContain("uv");
    expect(doctorTargetTitle("uv")).toBe("uv (Python Manager)");
    const fx = sandbox();
    const report = await runDoctor({
      ...fx.deps, existsSync: (candidate) => candidate.startsWith(fx.root) && fx.deps.existsSync(candidate),
    }, { scope: "project" });
    expect(report.items.find((item) => item.target === "uv")).toMatchObject({ status: "missing", fixable: true });
    expect(report.missing).toContain("uv");
    expect((await planInstallTarget("uv", fx.deps))).toMatchObject({ kind: "internal", steps: [] });
  });

  it.each(["linux", "darwin", "win32"] as const)("keeps the managed directory on the search path on %s", (platform) => {
    const deps = virtualDeps(platform, []);
    expect(uvInstallDir(deps)).toBe(inDataDir(deps, "tools", "uv"));
    expect(extraPathDirs(deps)).toContain(uvInstallDir(deps));
    expect(uvBinaryName(platform)).toBe(platform === "win32" ? "uv.exe" : "uv");
  });
});

describe("probeUv", () => {
  it.each(["linux", "darwin", "win32"] as const)("reports a missing uv as installable on %s", async (platform) => {
    const item = await probeUv(virtualDeps(platform, []));
    expect(item).toMatchObject({ target: "uv", status: "missing", fixable: true });
    expect(item.summary).toBe('uv (Python manager) is not installed; run /oc-doctor or oc_doctor_apply targets: ["all"] to install.');
  });

  it.each([
    ["linux", "/usr/bin/uv", {}],
    ["linux", "/home/u/.local/share/oc-studio/tools/uv/uv", {}],
    ["linux", "/home/u/.cargo/bin/uv", {}],
    ["darwin", "/opt/homebrew/bin/uv", {}],
    ["linux", "/opt/custom/uv", { UV_BIN: "/opt/custom/uv" }],
    ["win32", "C:\\Users\\Alice\\AppData\\Local\\uv\\bin\\uv.exe", { LOCALAPPDATA: "C:\\Users\\Alice\\AppData\\Local" }],
  ] as const)("keeps the existing uv on %s at %s", async (platform, path, env) => {
    const item = await probeUv(virtualDeps(platform, [path], env));
    expect(item).toMatchObject({ status: "ok", fixable: false, path, version: "0.9.1" });
  });

  it("ignores a UV_BIN that does not exist", async () => {
    const item = await probeUv(virtualDeps("linux", [], { UV_BIN: "/gone/uv" }));
    expect(item).toMatchObject({ fixable: true });
  });

  it("never offers to replace a user uv that fails to report a version, but repairs the managed one", async () => {
    const user = virtualDeps("linux", ["/usr/bin/uv"]);
    user.exec = async (file, args) => execFail(file, args);
    expect(await probeUv(user)).toMatchObject({ fixable: false, path: "/usr/bin/uv" });
    const managed = "/home/u/.local/share/oc-studio/tools/uv/uv";
    const broken = virtualDeps("linux", [managed]);
    broken.exec = async (file, args) => execFail(file, args);
    expect(await probeUv(broken)).toMatchObject({ fixable: true });
  });
});

describe("applyUvInstall refusals", () => {
  it("is idempotent when a uv already exists", async () => {
    const fx = sandbox({ archive: tarball() });
    create(join(fx.binDir, "uv"), "user");
    expect(await applyUvInstall(fx.deps)).toMatchObject({ target: "uv", status: "already_ok" });
    expect(fx.fetched).toEqual([]);
    expect(existsSync(uvInstallDir(fx.deps))).toBe(false);
  });

  it("reports an unsupported architecture without downloading", async () => {
    const fx = sandbox();
    const result = await applyUvInstall({ ...fx.deps, arch: "riscv64" });
    expect(result).toMatchObject({ status: "failed", errorCode: "unsupported" });
    expect(result.message).toContain("https://docs.astral.sh/uv/");
    expect(fx.fetched).toEqual([]);
  });

  it("rejects a digest mismatch before extracting anything", async () => {
    const fx = sandbox({ archive: tarball() });
    upstream.uv.assets["linux-x64"].sha256 = DIGESTS["linux-x64"];
    const result = await applyUvInstall(fx.deps);
    expect(result).toMatchObject({ status: "failed" });
    expect(result.message).toContain("SHA-256 mismatch");
    expect(fx.fetched).toEqual([upstream.uv.assets["linux-x64"].url]);
    expect(existsSync(dirname(uvInstallDir(fx.deps)))).toBe(false);
  });

  it.each(["linux", "win32"] as const)("rejects bad archive magic bytes on %s", async (platform) => {
    const fx = sandbox({ platform, archive: Buffer.from("<html>not an archive</html>") });
    const result = await applyUvInstall(fx.deps);
    expect(result).toMatchObject({ status: "failed" });
    expect(result.message).toContain("not a valid");
    expect(existsSync(uvInstallDir(fx.deps))).toBe(false);
  });

  it("rejects an archive without the uv binary and leaves no staging directory", async () => {
    const fx = sandbox({ archive: buildTestTarGz([{ name: "other/readme", data: "x" }]) });
    expect(await applyUvInstall(fx.deps)).toMatchObject({ status: "failed" });
    expect(readdirSync(dirname(uvInstallDir(fx.deps)))).toEqual([]);
  });

  it("does not install a binary that cannot run on this machine", async () => {
    const fx = sandbox({ archive: tarball(), exec: async (file, args) => execFail(file, args) });
    const result = await applyUvInstall(fx.deps);
    expect(result).toMatchObject({ status: "failed" });
    expect(existsSync(uvInstallDir(fx.deps))).toBe(false);
  });
});

posixOnly("applyUvInstall extraction", () => {
  it("unwraps the tarball directory, marks binaries executable and links them for the user", async () => {
    const fx = sandbox({ archive: tarball() });
    expect(await applyUvInstall(fx.deps)).toMatchObject({ status: "installed" });
    const dir = uvInstallDir(fx.deps);
    expect(readdirSync(dir).sort()).toEqual(["uv", "uvx"]);
    expect(lstatSync(join(dir, "uv")).mode & 0o777).toBe(0o755);
    expect(readlinkSync(join(fx.homeDir, ".local", "bin", "uv"))).toBe(join(dir, "uv"));
    expect(readlinkSync(join(fx.homeDir, ".local", "bin", "uvx"))).toBe(join(dir, "uvx"));
    expect(readdirSync(dirname(dir))).toEqual(["uv"]);
  });

  it("installs the root-level Windows zip and copies uv and uvx but not uvw", async () => {
    const zip = buildTestZip([{ name: "uv.exe", data: "MZ" }, { name: "uvx.exe", data: "MZ" }, { name: "uvw.exe", data: "MZ" }]);
    const fx = sandbox({ platform: "win32", archive: zip });
    expect(await applyUvInstall(fx.deps)).toMatchObject({ status: "installed" });
    expect(readdirSync(uvInstallDir(fx.deps)).sort()).toEqual(["uv.exe", "uvw.exe", "uvx.exe"]);
    expect(readdirSync(join(fx.homeDir, ".local", "bin")).sort()).toEqual(["uv.exe", "uvx.exe"]);
  });

  it("never clobbers a user file or foreign link in ~/.local/bin", async () => {
    const fx = sandbox({ archive: tarball() });
    const binDir = join(fx.homeDir, ".local", "bin");
    const hidden = { ...fx.deps, existsSync: (candidate: string) => !candidate.startsWith(binDir) && fx.deps.existsSync(candidate) };
    create(join(binDir, "uv"), "user uv");
    symlinkSync(join(fx.root, "elsewhere"), join(binDir, "uvx"));
    expect(await applyUvInstall(hidden)).toMatchObject({ status: "installed" });
    expect(readFileSync(join(binDir, "uv"), "utf8")).toBe("user uv");
    expect(readlinkSync(join(binDir, "uvx"))).toBe(join(fx.root, "elsewhere"));
  });

  it("refuses a symlinked install destination", async () => {
    const fx = sandbox({ archive: tarball() });
    const outside = join(fx.root, "outside");
    mkdirSync(outside);
    mkdirSync(dirname(uvInstallDir(fx.deps)), { recursive: true });
    symlinkSync(outside, uvInstallDir(fx.deps));
    const result = await applyUvInstall(fx.deps);
    expect(result).toMatchObject({ status: "failed" });
    expect(result.message).toContain("symlink");
    expect(readdirSync(outside)).toEqual([]);
  });
});

describe("shouldAutoInjectUv", () => {
  const report = (items: DoctorReport["items"]) => ({ platform: "linux", items }) as DoctorReport;
  const entry = (target: DoctorTargetId, status: "ok" | "missing", fixable: boolean, extra = {}) =>
    ({ id: target, target, title: target, status, fixable, summary: "", ...extra });
  const uvMissing = entry("uv", "missing", true);
  const inject = (target: DoctorTargetId, item: ReturnType<typeof entry>, uv = uvMissing) =>
    shouldAutoInjectUv(new Set([target]), report([uv, item]), new Set([target]));

  it("injects uv only for a Python tool that really needs installing", () => {
    expect(inject("rembg", entry("rembg", "missing", true))).toBe(true);
    expect(inject("seslen-tts", entry("seslen-tts", "missing", true))).toBe(true);
    expect(inject("rembg", entry("rembg", "ok", false))).toBe(false);
    expect(inject("ffmpeg", entry("ffmpeg", "missing", true))).toBe(false);
    expect(inject("rembg", entry("rembg", "missing", true), entry("uv", "ok", false))).toBe(false);
  });

  it("skips uv when Seslen only needs its voice weights", () => {
    const prewarm = { ...entry("seslen-tts", "missing", true), status: "error" as const,
      version: upstream["seslen-tts"].version, detail: "voice-weights: missing",
    };
    expect(inject("seslen-tts", prewarm as unknown as ReturnType<typeof entry>)).toBe(false);
  });
});

posixOnly("uv in an apply batch", () => {
  const PIN = upstream["seslen-tts"].version;

  function batch(archive: Buffer | undefined, pipx = false) {
    let fx!: ReturnType<typeof sandbox>;
    const exec: DoctorExec = async (file, args) => {
      const rembg = join(fx.homeDir, ".local", "bin", "rembg");
      const python = seslenTtsVenvPython(fx.deps);
      if (args[0] === "--version" && file.endsWith("/uv")) return execResult(file, args, { stdout: "uv 0.14.0" });
      if (file.endsWith("/rembg")) return execResult(file, args, { stdout: "rembg 2.0.67" });
      if (args[0] === "tool" || (file.endsWith("/pipx") && args[0] === "install")) {
        create(rembg);
        return execResult(file, args);
      }
      if (args[0] === "venv") {
        create(python);
        return execResult(file, args);
      }
      if (file === python && args.includes("pip")) {
        create(seslenTtsCliPath(fx.deps));
        return execResult(file, args);
      }
      if (file === python && args.at(-1)!.includes("model_klasoru")) {
        const snapshot = join(fx.homeDir, ".cache", "huggingface", "hub", "models--seslen-tr--seslen-tts", "snapshots", "a".repeat(40));
        for (const name of SESLEN_VOICE_FILES) create(join(snapshot, name), "x");
        return execResult(file, args);
      }
      if (file === python) return execResult(file, args, { stdout: `${PIN}\n` });
      return execFail(file, args);
    };
    fx = sandbox({ exec, ...(archive ? { archive } : {}) });
    if (pipx) create(join(fx.binDir, "pipx"));
    return fx;
  }

  it.each(["seslen-tts", "rembg"] as const)("installs uv first and lets %s reuse it", async (target) => {
    const fx = batch(tarball());
    const binDir = join(fx.homeDir, ".local", "bin");
    const deps = { ...fx.deps, existsSync: (candidate: string) => candidate !== join(binDir, "uv") && fx.deps.existsSync(candidate) };
    const result = await applyDoctor(deps, { confirm: true, targets: [target] });
    expect(result.actions.map((action) => [action.target, action.status]))
      .toEqual([["uv", "installed"], [target, "installed"]]);
    const managed = join(uvInstallDir(fx.deps), "uv");
    expect(fx.calls.some((call) => call.file === managed && (call.args[0] === "venv" || call.args[0] === "tool"))).toBe(true);
    expect(result.ok).toBe(true);
  });

  it("falls back to pipx when an auto-added uv cannot be downloaded", async () => {
    const fx = batch(undefined, true);
    const result = await applyDoctor(fx.deps, { confirm: true, targets: ["rembg"] });
    expect(result.actions.map((action) => [action.target, action.status]))
      .toEqual([["uv", "skipped"], ["rembg", "installed"]]);
    expect(result.actions[0]!.message).toContain("pipx");
    expect(result.diff.remaining).toEqual([]);
    expect(result.ok).toBe(true);
  });

  it("keeps the pipx fallback when all pulls in a uv that cannot be downloaded", async () => {
    const fx = batch(undefined, true);
    const result = await applyDoctor(fx.deps, { confirm: true, targets: ["all"] });
    expect(result.actions.find((action) => action.target === "uv")).toMatchObject({ status: "skipped" });
    expect(result.diff.remaining).not.toContain("uv");
  });

  it("reports an explicitly requested uv failure honestly", async () => {
    const fx = batch(undefined, true);
    const result = await applyDoctor(fx.deps, { confirm: true, targets: ["uv", "rembg"] });
    expect(result.actions[0]).toMatchObject({ target: "uv", status: "failed" });
    expect(result.diff.remaining).toEqual(["uv"]);
    expect(result.ok).toBe(false);
  });

  it("reports a failure when uv came from the language recommendation", async () => {
    const fx = batch(undefined, true);
    create(join(fx.homeDir, ".config", "opencode", "oc-studio.json"), '{"global":{"productionLanguages":["en"]}}');
    const result = await applyDoctor(fx.deps, { confirm: true, targets: ["rembg"], includeRecommended: true });
    expect(result.actions[0]).toMatchObject({ target: "uv", status: "failed" });
    expect(result.diff.remaining).toContain("uv");
  });
});
