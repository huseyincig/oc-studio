import { execFileSync, spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import {
  existsSync, lstatSync, mkdirSync, readFileSync, readdirSync, readlinkSync, symlinkSync, writeFileSync,
} from "node:fs";
import { dirname, join } from "node:path";
import { gunzipSync } from "node:zlib";
import { afterEach, describe, expect, it } from "vitest";
import {
  applyGmicInstall, applyTypstInstall, gmicBinPath, probeGmic, probeTypst, typstBinPath,
} from "../src/doctor/doctor-gmic-typst.js";
import { planInstallTarget } from "../src/doctor/doctor-install-catalog.js";
import { applyDoctor } from "../src/doctor/doctor-installers.js";
import { runDoctor } from "../src/doctor/doctor-probes-env.js";
import { runCapture } from "../src/doctor/doctor-proc.js";
import {
  DOCTOR_ALL_TARGETS, DOCTOR_OPTIONAL_TARGETS, DOCTOR_TARGET_IDS, doctorTargetTitle,
} from "../src/doctor/doctor-types.js";
import type { DoctorDeps, DoctorExec } from "../src/doctor/doctor-types.js";
import { upstream } from "../src/doctor/upstream-manifest.js";
import {
  buildTestTarGz, cleanupTempDirs, execFail, execResult, makeRepoFixture, type TestTarEntry,
} from "./doctor-fixtures.js";
import { buildTestZip } from "./doctor-zip-fixture.js";

const restores: Array<() => void> = [];
const pin = (body: Buffer) => ({ sha256: createHash("sha256").update(body).digest("hex"), bytes: body.length });
function repin(asset: { sha256: string; bytes: number }, body: Buffer): void {
  const before = { ...asset };
  restores.push(() => Object.assign(asset, before));
  Object.assign(asset, pin(body));
}
afterEach(() => {
  for (const restore of restores.splice(0)) restore();
  cleanupTempDirs();
});

function put(path: string, content: string | Buffer = ""): void {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, content, { mode: 0o755 });
}

function world(options: {
  arch?: string; platform?: NodeJS.Platform; respond?: (url: string) => Response; exec?: DoctorExec;
  existsSync?: DoctorDeps["existsSync"];
} = {}) {
  const calls: string[][] = [];
  const urls: string[] = [];
  const fx = makeRepoFixture({
    ...(options.platform ? { platform: options.platform } : {}),
    exec: async (file, args, execOptions) => {
      calls.push([file, ...args]);
      return options.exec ? options.exec(file, args, execOptions) : execFail(file, args);
    },
    fetchImpl: (async (input: RequestInfo | URL) => {
      urls.push(String(input));
      return options.respond ? options.respond(String(input)) : new Response(null, { status: 503 });
    }) as typeof fetch,
    ...(options.existsSync ? { existsSync: options.existsSync } : {}),
  });
  if (!options.platform || options.platform === "linux") fx.deps.env.PATH = `${fx.binDir}:/usr/bin`;
  const deps: DoctorDeps = {
    ...fx.deps,
    arch: options.arch ?? "x64",
    // Host installs of the tools under test must not leak into the fixtures.
    // `xz` is always present unless a test says otherwise.
    existsSync: options.existsSync ??
      ((path) => path === "/usr/bin/xz" || (!/^\/(usr|opt|bin)\//.test(path) && existsSync(path))),
  };
  return { deps, homeDir: fx.homeDir, binDir: fx.binDir, calls, urls };
}

const answering = (stdout: string): DoctorExec => async (file, args) => execResult(file, args, { stdout });
const serve = (body: Buffer) => () => new Response(new Uint8Array(body));
const redirect = (location: string) => new Response(null, { status: 302, headers: { location } });
const typstVersion = () => upstream.typst.version;
const gmicVersion = () => upstream.gmic.version;
const gmicBanner = (version: string) =>
  `\n gmic: GREYC's Magic for Image Computing: Command-line interface\n         Version ${version}\n`;

describe("registration", () => {
  const added = ["openpencil-skills", "typst", "gmic"] as const;

  it("adds three targets between zxing and scenedetect", () => {
    const at = DOCTOR_TARGET_IDS.indexOf("zxing");
    expect(DOCTOR_TARGET_IDS.slice(at + 1, at + 5)).toEqual([...added, "scenedetect"]);
    for (const target of added) {
      expect(DOCTOR_OPTIONAL_TARGETS).toContain(target);
      expect(DOCTOR_ALL_TARGETS).toContain(target);
    }
    expect(added.map(doctorTargetTitle)).toEqual([
      "OpenPencil upstream skill", "Typst CLI (typst)", "G'MIC CLI (gmic)",
    ]);
  });

  it("reports all three as missing in runDoctor", async () => {
    const report = await runDoctor(world().deps, { scope: "project" });
    for (const target of added) {
      expect(report.items.find((item) => item.target === target)).toMatchObject({ status: "missing", fixable: true });
    }
  });
});

describe("manifest pins", () => {
  it("expands the typst release assets for six platforms", () => {
    const { version, assets, source } = upstream.typst;
    expect(source).toEqual({ type: "github", repo: "typst/typst" });
    expect(Object.keys(assets).sort())
      .toEqual(["darwin-arm64", "darwin-x64", "linux-arm64", "linux-x64", "win32-arm64", "win32-x64"]);
    expect(assets["darwin-x64"]).toMatchObject({
      sha256: "7f9fdd9584866245de9a79e0add8f9236fae6f40a8a45e2c4771ccc14db4e0fa", bytes: 15635600,
    });
    for (const [key, asset] of Object.entries(assets)) {
      expect(asset.url).toContain(`https://github.com/typst/typst/releases/download/v${version}/typst-`);
      expect(asset.url.endsWith(key.startsWith("win32") ? ".zip" : ".tar.xz")).toBe(true);
    }
  });

  it("pins one gmic.eu archive for Windows x64", () => {
    expect(Object.keys(upstream.gmic.assets)).toEqual(["win32-x64"]);
    expect(upstream.gmic.assets["win32-x64"].url)
      .toBe(`https://gmic.eu/get_file.php?file=windows/gmic_${gmicVersion()}_cli_win64.zip`);
  });
});

describe("typst probe", () => {
  it("covers missing, ok, outdated, newer and broken managed installs", async () => {
    expect(await probeTypst(world().deps)).toMatchObject({ target: "typst", status: "missing", fixable: true });
    const ok = world({ exec: answering(`typst ${typstVersion()} (abc)`) });
    put(typstBinPath(ok.deps), "bin");
    expect(await probeTypst(ok.deps))
      .toMatchObject({ status: "ok", fixable: false, version: typstVersion(), path: typstBinPath(ok.deps) });
    expect(ok.calls).toContainEqual([typstBinPath(ok.deps), "--version"]);
    for (const [version, expected] of [["0.0.1", "outdated"], ["999.0.0", "ok"]] as const) {
      const other = world({ exec: answering(`typst ${version}`) });
      put(typstBinPath(other.deps), "bin");
      expect(await probeTypst(other.deps)).toMatchObject({ status: expected, version });
    }
    const broken = world();
    put(typstBinPath(broken.deps), "bin");
    expect(await probeTypst(broken.deps)).toMatchObject({ status: "error", fixable: true });
  });

  it("accepts a current binary from PATH", async () => {
    const made = world({ exec: answering(`typst ${typstVersion()}`) });
    const found = join(made.binDir, "typst");
    put(found);
    expect(await probeTypst(made.deps)).toMatchObject({ status: "ok", path: found });
  });

  it("uses the pinned archive on Intel macOS, even with Homebrew present", async () => {
    const { deps } = world({ platform: "darwin", existsSync: (path) => path === "/usr/local/bin/brew" });
    expect(await probeTypst(deps)).toMatchObject({ status: "missing", fixable: true });
    const plan = await planInstallTarget("typst", deps);
    expect(plan).toMatchObject({ kind: "internal", steps: [] });
    expect(plan.manualCommand).toContain(upstream.typst.assets["darwin-x64"].sha256);
    const older = world({
      platform: "darwin", exec: answering("typst 0.0.1"),
      existsSync: (path) => path === "/usr/local/bin/typst",
    });
    expect(await probeTypst(older.deps)).toMatchObject({ status: "outdated", version: "0.0.1" });
  });

  it("is unsupported where no archive exists", async () => {
    const { deps, urls } = world({ arch: "riscv64" });
    expect(await probeTypst(deps)).toMatchObject({ status: "unsupported", errorCode: "unsupported" });
    expect(await applyTypstInstall(deps)).toMatchObject({ status: "skipped", errorCode: "unsupported" });
    expect(urls).toEqual([]);
  });
});

const hasXz = process.platform !== "win32" && spawnSync("xz", ["--version"]).status === 0;

describe.skipIf(!hasXz)("typst .tar.xz install", () => {
  const top = "typst-x86_64-unknown-linux-musl";
  const script = () => `#!/bin/sh\necho "typst ${typstVersion()} (test)"\n`;
  const xz = (entries: TestTarEntry[]): Buffer =>
    execFileSync("xz", ["-zc"], { input: gunzipSync(buildTestTarGz(entries)) });
  const good = (): TestTarEntry[] => [
    { name: `${top}/`, type: "5" },
    { name: `${top}/LICENSE`, data: "license" },
    { name: `${top}/typst`, data: script(), mode: 0o755 },
  ];
  const real = (body: Buffer) => {
    const made = world({ respond: serve(body), exec: runCapture });
    made.deps.env.PATH = `${made.binDir}:/usr/bin:/bin`;
    repin(upstream.typst.assets["linux-x64"], body);
    return made;
  };

  it("installs only the typst member and links it", async () => {
    const { deps, homeDir, urls } = real(xz(good()));
    expect(await applyTypstInstall(deps)).toMatchObject({ target: "typst", status: "installed" });
    expect(readdirSync(dirname(typstBinPath(deps)))).toEqual(["typst"]);
    expect(lstatSync(typstBinPath(deps)).mode & 0o777).toBe(0o755);
    expect(readlinkSync(join(homeDir, ".local", "bin", "typst"))).toBe(typstBinPath(deps));
    expect(readdirSync(dirname(dirname(typstBinPath(deps))))).toEqual(["typst"]);
    expect(urls).toEqual([upstream.typst.assets["linux-x64"].url]);
  });

  it("never replaces a user file in ~/.local/bin", async () => {
    const { deps, homeDir } = real(xz(good()));
    const userFile = join(homeDir, ".local", "bin", "typst");
    put(userFile, "mine");
    expect(await applyTypstInstall(deps)).toMatchObject({ status: "installed" });
    expect(readFileSync(userFile, "utf8")).toBe("mine");
  });

  it.each<[string, () => TestTarEntry[], RegExp]>([
    ["a traversal entry", () => [...good(), { name: `${top}/../../evil`, data: "e" }], /unsafe/i],
    ["an absolute entry", () => [...good(), { name: "/tmp/oc-evil", data: "e" }], /unsafe/i],
    ["a symlink entry", () => [...good(), { name: `${top}/link`, type: "2", linkName: "/etc/passwd" }], /unsafe/i],
    ["a hard link entry", () => [...good(), { name: `${top}/hard`, type: "1", linkName: `${top}/typst` }], /unsafe/i],
    ["a fifo entry", () => [...good(), { name: `${top}/pipe`, type: "6" }], /unsafe/i],
    ["no typst member", () => [{ name: `${top}/LICENSE`, data: "l" }], /exactly one/],
    ["two typst members", () => [...good(), { name: `other/typst`, data: "x" }], /exactly one/],
    ["a binary that does not run", () => [{ name: `${top}/typst`, data: "#!/bin/sh\nexit 1\n" }], /--version/],
  ])("rejects %s and keeps the existing install", async (_label, entries, message) => {
    const { deps } = real(xz(entries()));
    put(typstBinPath(deps), "old");
    expect(await applyTypstInstall(deps))
      .toMatchObject({ status: "failed", message: expect.stringMatching(message) });
    expect(readFileSync(typstBinPath(deps), "utf8")).toBe("old");
    expect(readdirSync(dirname(dirname(typstBinPath(deps))))).toEqual(["typst"]);
  });

  it("refuses a symlinked tools directory", async () => {
    const { deps, homeDir, urls } = real(xz(good()));
    const tools = dirname(dirname(typstBinPath(deps)));
    const outside = join(homeDir, "outside");
    mkdirSync(outside, { recursive: true });
    mkdirSync(dirname(tools), { recursive: true });
    symlinkSync(outside, tools);
    expect(await applyTypstInstall(deps)).toMatchObject({ status: "failed" });
    expect(readdirSync(outside)).toEqual([]);
    expect(urls.length).toBeLessThanOrEqual(1);
  });

  it.each<[string, (body: Buffer) => () => Response, Partial<{ sha256: string; bytes: number }>, RegExp]>([
    ["a foreign redirect", () => () => redirect("https://evil.example/x"), {}, /host is not allowed/],
    ["a digest mismatch", serve, { sha256: "0".repeat(64) }, /SHA-256 mismatch/],
    ["a size mismatch", serve, { bytes: 1_000_000 }, /size mismatch/],
  ])("rejects %s before extracting", async (_label, respond, override, message) => {
    const body = xz(good());
    const { deps, calls } = world({ respond: respond(body) });
    repin(upstream.typst.assets["linux-x64"], body);
    Object.assign(upstream.typst.assets["linux-x64"], override);
    expect(await applyTypstInstall(deps))
      .toMatchObject({ status: "failed", message: expect.stringMatching(message) });
    expect(calls).toEqual([]);
    expect(existsSync(typstBinPath(deps))).toBe(false);
  });

  it("skips when cancelled during the download", async () => {
    const controller = new AbortController();
    const body = xz(good());
    const { deps } = world({ respond: () => { controller.abort(); return new Response(new Uint8Array(body)); } });
    repin(upstream.typst.assets["linux-x64"], body);
    expect(await applyTypstInstall(deps, controller.signal)).toMatchObject({ status: "skipped", errorCode: "aborted" });
    expect(existsSync(typstBinPath(deps))).toBe(false);
  });

  it("installs through applyDoctor", async () => {
    const { deps } = real(xz(good()));
    const result = await applyDoctor(deps, { confirm: true, targets: ["typst"] });
    expect(result.actions).toMatchObject([{ target: "typst", status: "installed" }]);
    expect(result.diff.fixed).toEqual(["typst"]);
  });
});

describe("typst xz preflight", () => {
  it("fails before downloading when Linux has no xz", async () => {
    const { deps, urls, calls } = world({ existsSync: () => false });
    const action = await applyTypstInstall(deps);
    expect(action).toMatchObject({ target: "typst", status: "failed", errorCode: "not-found" });
    expect(action.message).toMatch(/xz-utils.*Debian\/Ubuntu.*`xz`.*Fedora\/Arch/);
    expect(urls).toEqual([]);
    expect(calls.some((call) => call[0]!.endsWith("tar"))).toBe(false);
  });
});

describe("typst Windows zip install", () => {
  const zip = buildTestZip([
    { name: "typst-x86_64-pc-windows-msvc/" },
    { name: "typst-x86_64-pc-windows-msvc/typst.exe", data: "exe", method: 8 },
  ]);

  it("strips the top directory and verifies typst.exe", async () => {
    const { deps, calls } = world({
      platform: "win32", respond: serve(zip), exec: answering(`typst ${typstVersion()}`),
    });
    repin(upstream.typst.assets["win32-x64"], zip);
    expect(await applyTypstInstall(deps)).toMatchObject({ status: "installed" });
    expect(typstBinPath(deps).endsWith("typst.exe")).toBe(true);
    expect(readFileSync(typstBinPath(deps), "utf8")).toBe("exe");
    expect(calls.some((call) => call[0]!.endsWith("typst.exe") && call[1] === "--version")).toBe(true);
  });

  it("keeps the existing install when the new binary does not run", async () => {
    const { deps } = world({ platform: "win32", respond: serve(zip) });
    repin(upstream.typst.assets["win32-x64"], zip);
    put(typstBinPath(deps), "old");
    expect(await applyTypstInstall(deps)).toMatchObject({ status: "failed" });
    expect(readFileSync(typstBinPath(deps), "utf8")).toBe("old");
  });
});

describe("gmic probe", () => {
  it("parses the single-dash -version banner", async () => {
    const made = world({ exec: answering(gmicBanner("3.5.0")) });
    const found = join(made.binDir, "gmic");
    put(found);
    expect(await probeGmic(made.deps)).toMatchObject({ status: "ok", version: "3.5.0", path: found });
    expect(made.calls).toContainEqual([found, "-version"]);
  });

  it("finds Homebrew and system copies", async () => {
    for (const [platform, path] of [["darwin", "/opt/homebrew/bin/gmic"], ["linux", "/usr/bin/gmic"]] as const) {
      const made = world({
        platform, exec: answering(gmicBanner(gmicVersion())), existsSync: (candidate) => candidate === path,
      });
      expect(await probeGmic(made.deps)).toMatchObject({ status: "ok", path });
    }
  });

  it("holds the managed Windows copy to the pin", async () => {
    const old = world({ platform: "win32", exec: answering(gmicBanner("0.0.1")) });
    put(gmicBinPath(old.deps), "exe");
    expect(await probeGmic(old.deps)).toMatchObject({ status: "outdated", fixable: true });
    const current = world({ platform: "win32", exec: answering(gmicBanner(gmicVersion())) });
    put(gmicBinPath(current.deps), "exe");
    expect(await probeGmic(current.deps)).toMatchObject({ status: "ok", path: gmicBinPath(current.deps) });
    const broken = world({ platform: "win32" });
    put(gmicBinPath(broken.deps), "exe");
    expect(await probeGmic(broken.deps)).toMatchObject({ status: "error", fixable: true });
  });

  it("is unsupported on Windows arm64 without a copy", async () => {
    const { deps, urls } = world({ platform: "win32", arch: "arm64" });
    expect(await probeGmic(deps)).toMatchObject({ status: "unsupported", errorCode: "unsupported" });
    expect(await applyGmicInstall(deps)).toMatchObject({ status: "skipped", errorCode: "unsupported" });
    expect((await planInstallTarget("gmic", deps)).manualCommand).toContain("win32-arm64");
    expect(urls).toEqual([]);
  });
});

describe("gmic plans", () => {
  it.each([
    ["apt-get", ["install", "-y", "gmic"]],
    ["dnf", ["install", "-y", "gmic"]],
    ["pacman", ["-S", "--noconfirm", "gmic"]],
  ])("uses %s on Linux", async (manager, args) => {
    const { deps } = world({ existsSync: (path) => path === `/usr/bin/${manager}` || path === "/usr/bin/sudo" });
    const plan = await planInstallTarget("gmic", deps);
    expect(plan.kind).toBe("command");
    expect(plan.steps.at(-1)?.args.slice(-args.length)).toEqual(args);
  });

  it("uses Homebrew on macOS, or explains how to get it", async () => {
    const withBrew = world({ platform: "darwin", existsSync: (path) => path === "/opt/homebrew/bin/brew" });
    expect((await planInstallTarget("gmic", withBrew.deps)).steps[0]?.args).toEqual(["install", "gmic"]);
    const without = await planInstallTarget("gmic", world({ platform: "darwin", existsSync: () => false }).deps);
    expect(without.steps).toEqual([]);
    expect(without.manualCommand).toContain("brew install gmic");
  });

  it("is an internal plan naming the pinned digest on Windows", async () => {
    const plan = await planInstallTarget("gmic", world({ platform: "win32" }).deps);
    expect(plan).toMatchObject({ kind: "internal", steps: [] });
    expect(plan.manualCommand).toContain(upstream.gmic.assets["win32-x64"].sha256);
  });

  it("installs through the package manager via applyDoctor", async () => {
    let installed = false;
    const made = world({
      existsSync: (path) => path === "/usr/bin/apt-get" || (installed && path === "/usr/bin/gmic"),
      exec: async (file, args) => {
        if (args.includes("install")) installed = true;
        if (file === "/usr/bin/gmic") return execResult(file, args, { stdout: gmicBanner("3.4.0") });
        return execResult(file, args);
      },
    });
    const result = await applyDoctor(made.deps, { confirm: true, targets: ["gmic"] });
    expect(result.actions).toMatchObject([{ target: "gmic", status: "installed" }]);
    expect(result.diff.fixed).toEqual(["gmic"]);
  });
});

describe("gmic Windows install", () => {
  const top = `gmic-test-cli-win64`;
  const nested = buildTestZip([
    { name: `${top}/` },
    { name: `${top}/gmic.exe`, data: "exe", method: 8 },
    { name: `${top}/libfftw3-3.dll`, data: "dll" },
  ]);
  const flat = buildTestZip([{ name: "gmic.exe", data: "exe" }, { name: "libfftw3-3.dll", data: "dll" }]);
  const windows = (body: Buffer, respond = serve(body), exec = answering(gmicBanner(gmicVersion()))) => {
    const made = world({ platform: "win32", respond, exec });
    repin(upstream.gmic.assets["win32-x64"], body);
    return made;
  };

  it.each([["nested", nested], ["flat", flat]])("installs a %s archive keeping the DLLs beside gmic.exe", async (_l, body) => {
    const { deps, calls, urls } = windows(body);
    expect(await applyGmicInstall(deps)).toMatchObject({ target: "gmic", status: "installed" });
    expect(readdirSync(dirname(gmicBinPath(deps))).sort()).toEqual(["gmic.exe", "libfftw3-3.dll"]);
    expect(calls.some((call) => call[0]!.endsWith("gmic.exe") && call[1] === "-version")).toBe(true);
    expect(urls).toEqual([upstream.gmic.assets["win32-x64"].url]);
  });

  it.each<[string, () => Response]>([
    ["a foreign host", () => redirect("https://evil.example/x.zip")],
    ["a GitHub host", () => redirect("https://github.com/x.zip")],
    ["plain HTTP", () => redirect("http://gmic.eu/x.zip")],
  ])("refuses a redirect to %s", async (_label, respond) => {
    const { deps } = windows(nested, respond);
    expect(await applyGmicInstall(deps)).toMatchObject({ status: "failed" });
    expect(existsSync(gmicBinPath(deps))).toBe(false);
  });

  it.each<[string, Partial<{ sha256: string; bytes: number }>, RegExp]>([
    ["digest", { sha256: "0".repeat(64) }, /SHA-256 mismatch/],
    ["size", { bytes: nested.length + 1 }, /size mismatch/],
  ])("rejects a %s mismatch", async (_label, override, message) => {
    const { deps } = windows(nested);
    Object.assign(upstream.gmic.assets["win32-x64"], override);
    expect(await applyGmicInstall(deps))
      .toMatchObject({ status: "failed", message: expect.stringMatching(message) });
    expect(existsSync(gmicBinPath(deps))).toBe(false);
  });

  it.each<[string, Buffer]>([
    ["a zip-slip entry", buildTestZip([{ name: "gmic.exe", data: "b" }, { name: "../evil", data: "e" }])],
    ["an archive without gmic.exe", buildTestZip([{ name: "readme.txt", data: "r" }])],
  ])("rejects %s and keeps the existing install", async (_label, body) => {
    const { deps } = windows(body);
    put(gmicBinPath(deps), "old");
    expect(await applyGmicInstall(deps)).toMatchObject({ status: "failed" });
    expect(readFileSync(gmicBinPath(deps), "utf8")).toBe("old");
    expect(readdirSync(dirname(dirname(gmicBinPath(deps))))).toEqual(["gmic"]);
  });

  it("installs through applyDoctor", async () => {
    const { deps } = windows(nested);
    const result = await applyDoctor(deps, { confirm: true, targets: ["gmic"] });
    expect(result.actions).toMatchObject([{ target: "gmic", status: "installed" }]);
  });
});
