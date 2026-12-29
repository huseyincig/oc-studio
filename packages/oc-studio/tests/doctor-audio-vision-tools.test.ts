import { createHash } from "node:crypto";
import {
  existsSync, lstatSync, mkdirSync, readFileSync, readdirSync, readlinkSync, statSync, writeFileSync,
} from "node:fs";
import { dirname, join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import {
  applyClipOnnxInstall, applyDeepFilterNetInstall, applyRhubarbInstall, clipModelCacheDir, deepFilterNetBinPath,
  probeClipOnnx, probeDeepFilterNet, probeRhubarb, rhubarbBinPath, rhubarbInstallDir,
} from "../src/doctor/doctor-audio-vision-tools.js";
import { planInstallTarget } from "../src/doctor/doctor-install-catalog.js";
import { applyDoctor } from "../src/doctor/doctor-installers.js";
import { managedNpmPrefixDir } from "../src/doctor/doctor-probe-helper.js";
import { runDoctor } from "../src/doctor/doctor-probes-env.js";
import {
  DOCTOR_ALL_TARGETS, DOCTOR_OPTIONAL_TARGETS, DOCTOR_TARGET_IDS, doctorTargetTitle,
} from "../src/doctor/doctor-types.js";
import type { DoctorDeps, DoctorExec } from "../src/doctor/doctor-types.js";
import { upstream } from "../src/doctor/upstream-manifest.js";
import { cleanupTempDirs, execFail, execResult, makeRepoFixture } from "./doctor-fixtures.js";
import { buildTestZip } from "./doctor-zip-fixture.js";

const TARGETS = ["echarts", "katex", "viz", "clip-onnx", "deepfilternet", "rhubarb"] as const;

const restores: Array<() => void> = [];
/** Swaps manifest digests for test bytes and restores them afterwards. */
function repin(asset: { sha256: string; bytes?: number }, body: Buffer): void {
  const before = { ...asset };
  restores.push(() => Object.assign(asset, before));
  Object.assign(asset, pin(body));
}
afterEach(() => {
  for (const restore of restores.splice(0)) restore();
  cleanupTempDirs();
});

const pin = (body: Buffer) => ({ sha256: createHash("sha256").update(body).digest("hex"), bytes: body.length });

function put(path: string, content: string | Buffer = "", mode = 0o755): void {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, content, { mode });
}

interface World {
  deps: DoctorDeps;
  homeDir: string;
  binDir: string;
  calls: string[][];
  urls: string[];
}

function world(options: {
  arch?: string;
  platform?: NodeJS.Platform;
  respond?: (url: string) => Response;
  exec?: DoctorExec;
} = {}): World {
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
  });
  return { deps: { ...fx.deps, arch: options.arch ?? "x64" }, homeDir: fx.homeDir, binDir: fx.binDir, calls, urls };
}

const answering = (stdout: string): DoctorExec => async (file, args) => execResult(file, args, { stdout });
const serve = (body: Buffer) => () => new Response(new Uint8Array(body));
const redirect = (location: string) => new Response(null, { status: 302, headers: { location } });

describe("audio and vision target registration", () => {
  it("adds six non-blocking add-ons right after earshot", () => {
    const at = DOCTOR_TARGET_IDS.indexOf("earshot");
    expect(DOCTOR_TARGET_IDS.slice(at + 1, at + 7)).toEqual([...TARGETS]);
    expect(DOCTOR_TARGET_IDS).toHaveLength(35);
    expect(DOCTOR_ALL_TARGETS).toHaveLength(32);
    for (const target of TARGETS) {
      expect(DOCTOR_OPTIONAL_TARGETS).toContain(target);
      expect(DOCTOR_ALL_TARGETS).toContain(target);
    }
    expect(TARGETS.map(doctorTargetTitle)).toEqual([
      "Apache ECharts (echarts)",
      "KaTeX math renderer (katex)",
      "Viz.js Graphviz WASM (@viz-js/viz)",
      "CLIP ViT-B/32 ONNX (@huggingface/transformers)",
      "DeepFilterNet speech denoiser (deep-filter)",
      "Rhubarb Lip Sync (rhubarb)",
    ]);
  });

  it("reports all six in runDoctor without failing the report", async () => {
    const report = await runDoctor(makeRepoFixture().deps, { scope: "project" });
    for (const target of TARGETS) {
      expect(report.items.find((item) => item.target === target)).toMatchObject({ status: "ok", fixable: true });
      expect(report.missing).not.toContain(target);
      expect(report.outdated).not.toContain(target);
    }
  });
});

const BINARIES = [
  {
    target: "deepfilternet", command: "deep-filter", label: (version: string) => `deep_filter ${version}`,
    probe: probeDeepFilterNet, path: deepFilterNetBinPath, apply: applyDeepFilterNetInstall,
    install: (deps: DoctorDeps) => put(deepFilterNetBinPath(deps), "bin"),
    unsupported: [["win32", "arm64"]],
  },
  {
    target: "rhubarb", command: "rhubarb", label: (version: string) => `Rhubarb Lip Sync version ${version}`,
    probe: probeRhubarb, path: rhubarbBinPath, apply: applyRhubarbInstall,
    install: (deps: DoctorDeps) => {
      put(rhubarbBinPath(deps), "bin");
      put(join(rhubarbInstallDir(deps), "res", "sphinx", "model"), "x");
    },
    unsupported: [["win32", "arm64"], ["linux", "arm64"]],
  },
] as const;

describe.each(BINARIES)("$target probe", ({ target, command, label, probe, path, apply, install, unsupported }) => {
  const tested = () => upstream[target].version;

  it("covers missing, ok, outdated, newer and broken", async () => {
    expect(await probe(world().deps)).toMatchObject({ target, fixable: true, optionalState: "not-installed" });

    const ok = world({ exec: answering(label(tested())) });
    install(ok.deps);
    const item = await probe(ok.deps);
    expect(item).toMatchObject({ status: "ok", fixable: false, version: tested(), path: path(ok.deps) });
    expect(ok.calls).toContainEqual([path(ok.deps), "--version"]);

    for (const [version, expected] of [
      ["0.0.1", { fixable: true, optionalState: "update-available" }],
      ["999.0.0", { fixable: false, version: "999.0.0" }],
    ] as const) {
      const other = world({ exec: answering(label(version)) });
      install(other.deps);
      expect(await probe(other.deps)).toMatchObject(expected);
    }

    const broken = world();
    install(broken.deps);
    expect(await probe(broken.deps)).toMatchObject({ status: "ok", fixable: true, optionalState: "needs-repair" });
  });

  it("never exposes an unmanaged PATH binary as runnable", async () => {
    const { deps, homeDir, calls } = world();
    const unmanaged = join(homeDir, ".local", "bin", command);
    put(unmanaged);
    const item = await probe(deps);
    expect(item).toMatchObject({ fixable: true, detail: expect.stringContaining(unmanaged) });
    expect(item).not.toHaveProperty("path");
    expect(calls.some((call) => call[0] === unmanaged)).toBe(false);
  });

  it.each(unsupported)("is unavailable on %s-%s and refuses before downloading", async (platform, arch) => {
    const { deps, urls, calls } = world({ platform, arch });
    const item = await probe(deps);
    expect(item).toMatchObject({ status: "ok", fixable: false, optionalState: "unavailable" });
    expect(item.summary).toContain(`${platform}-${arch}`);
    expect(await apply(deps)).toMatchObject({ target, status: "skipped", errorCode: "unsupported" });
    expect((await planInstallTarget(target, deps)).manualCommand).toContain(`${platform}-${arch}`);
    expect(urls).toEqual([]);
    expect(calls).toEqual([]);
  });

  it("is an internal plan that names the pinned digest", async () => {
    const plan = await planInstallTarget(target, world().deps);
    expect(plan).toMatchObject({ kind: "internal", steps: [] });
    expect(plan.manualCommand).toContain(upstream[target].assets["linux-x64"].sha256);
  });
});

describe("deepfilternet install", () => {
  const body = Buffer.from("verified-deep-filter-binary");
  const asset = () => ({ url: upstream.deepfilternet.assets["linux-x64"].url, ...pin(body) });

  it("writes a verified executable once and links it", async () => {
    const release = "https://release-assets.githubusercontent.com/deep-filter";
    const { deps, urls, homeDir } = world({
      respond: (url) => url === release ? new Response(body) : redirect(release),
    });
    expect(await applyDeepFilterNetInstall(deps, undefined, asset())).toMatchObject({ status: "installed" });
    const binary = deepFilterNetBinPath(deps);
    expect(readFileSync(binary)).toEqual(body);
    expect(statSync(binary).mode & 0o777).toBe(0o755);
    expect(readdirSync(dirname(binary))).toEqual(["deep-filter"]);
    expect(readlinkSync(join(homeDir, ".local", "bin", "deep-filter"))).toBe(binary);
    expect(urls).toEqual([asset().url, release]);
    expect(await applyDeepFilterNetInstall(deps, undefined, asset())).toMatchObject({ status: "already_ok" });
    expect(urls).toHaveLength(2);
  });

  it("never replaces a user file in ~/.local/bin", async () => {
    const { deps, homeDir } = world({ respond: serve(body) });
    const userFile = join(homeDir, ".local", "bin", "deep-filter");
    put(userFile, "mine");
    expect(await applyDeepFilterNetInstall(deps, undefined, asset())).toMatchObject({ status: "installed" });
    expect(lstatSync(userFile).isSymbolicLink()).toBe(false);
    expect(readFileSync(userFile, "utf8")).toBe("mine");
  });

  it.each<[string, () => Response, Partial<ReturnType<typeof asset>>, RegExp]>([
    ["a foreign redirect", () => redirect("https://evil.example/x"), {}, /host is not allowed/],
    ["a codeload host", serve(body), { url: "https://codeload.github.com/x" }, /host is not allowed/],
    ["a digest mismatch", serve(body), { sha256: "0".repeat(64) }, /SHA-256 mismatch/],
    ["a size mismatch", serve(body), { bytes: body.length + 1 }, /size mismatch/],
  ])("rejects %s without writing", async (_label, respond, override, message) => {
    const { deps } = world({ respond });
    expect(await applyDeepFilterNetInstall(deps, undefined, { ...asset(), ...override }))
      .toMatchObject({ status: "failed", message: expect.stringMatching(message) });
    expect(existsSync(deepFilterNetBinPath(deps))).toBe(false);
  });

  it("skips when cancelled before or during the download", async () => {
    const early = new AbortController();
    early.abort();
    const first = world({ respond: serve(body) });
    expect(await applyDeepFilterNetInstall(first.deps, early.signal, asset()))
      .toMatchObject({ status: "skipped", errorCode: "aborted" });
    expect(first.urls).toEqual([]);

    const during = new AbortController();
    const second = world({ respond: () => { during.abort(); return new Response(body); } });
    expect(await applyDeepFilterNetInstall(second.deps, during.signal, asset()))
      .toMatchObject({ status: "skipped", errorCode: "aborted" });
    expect(existsSync(deepFilterNetBinPath(second.deps))).toBe(false);
  });
});

describe("rhubarb install", () => {
  const top = `Rhubarb-Lip-Sync-${upstream.rhubarb.version}-Linux`;
  const zip = buildTestZip([
    { name: `${top}/` },
    { name: `${top}/rhubarb`, data: "binary", method: 8 },
    { name: `${top}/res/sphinx/acoustic-model/means`, data: "model", method: 8 },
    ...Array.from({ length: 150 }, (_, index) => ({ name: `${top}/extras/file-${index}`, data: "x" })),
  ]);
  const asset = (body: Buffer = zip) => ({ url: upstream.rhubarb.assets["linux-x64"].url, ...pin(body) });

  it("strips the top directory, keeps res/ and links the binary", async () => {
    const { deps, homeDir, urls } = world({ respond: serve(zip) });
    expect(await applyRhubarbInstall(deps, undefined, asset())).toMatchObject({ status: "installed" });
    const dir = rhubarbInstallDir(deps);
    expect(rhubarbBinPath(deps)).toBe(join(dir, "rhubarb"));
    expect(statSync(rhubarbBinPath(deps)).mode & 0o777).toBe(0o755);
    expect(readFileSync(join(dir, "res", "sphinx", "acoustic-model", "means"), "utf8")).toBe("model");
    expect(existsSync(join(dir, top))).toBe(false);
    expect(readlinkSync(join(homeDir, ".local", "bin", "rhubarb"))).toBe(rhubarbBinPath(deps));
    expect(urls).toHaveLength(1);
  });

  it("reports a missing res directory as needing repair", async () => {
    const { deps } = world({ exec: answering(`Rhubarb Lip Sync version ${upstream.rhubarb.version}`) });
    put(rhubarbBinPath(deps), "bin");
    expect(await probeRhubarb(deps)).toMatchObject({ fixable: true, optionalState: "needs-repair" });
  });

  it("maps Apple silicon to the Intel build and says it needs Rosetta", async () => {
    const { deps } = world({ platform: "darwin", arch: "arm64" });
    const plan = await planInstallTarget("rhubarb", deps);
    expect(plan.manualCommand).toContain(upstream.rhubarb.assets["darwin-x64"].url);
    expect((await probeRhubarb(deps)).summary).toContain("Rosetta");
  });

  it.each<[string, Buffer]>([
    ["a zip-slip entry", buildTestZip([{ name: `${top}/rhubarb`, data: "b" }, { name: `${top}/../../evil`, data: "e" }])],
    ["a symlink entry", buildTestZip([{ name: `${top}/rhubarb`, data: "/etc", externalAttributes: (0o120777 << 16) >>> 0 }])],
    ["an archive without res/", buildTestZip([{ name: `${top}/rhubarb`, data: "b" }])],
    ["a corrupt archive", Buffer.from("not a zip")],
  ])("rejects %s and keeps the existing install", async (_label, body) => {
    const { deps } = world({ respond: serve(body) });
    put(rhubarbBinPath(deps), "old");
    expect(await applyRhubarbInstall(deps, undefined, asset(body))).toMatchObject({ status: "failed" });
    expect(readFileSync(rhubarbBinPath(deps), "utf8")).toBe("old");
    expect(existsSync(join(dirname(rhubarbInstallDir(deps)), "evil"))).toBe(false);
    expect(readdirSync(dirname(rhubarbInstallDir(deps)))).toEqual(["rhubarb"]);
  });

  it.each<[string, () => Response, Partial<ReturnType<typeof asset>>, RegExp]>([
    ["a foreign redirect", () => redirect("https://evil.example/x.zip"), {}, /host is not allowed/],
    ["a digest mismatch", serve(zip), { sha256: "0".repeat(64) }, /SHA-256 mismatch/],
    ["a size mismatch", serve(zip), { bytes: zip.length + 1 }, /size mismatch/],
  ])("rejects %s before extracting", async (_label, respond, override, message) => {
    const { deps } = world({ respond });
    expect(await applyRhubarbInstall(deps, undefined, { ...asset(), ...override }))
      .toMatchObject({ status: "failed", message: expect.stringMatching(message) });
    expect(existsSync(rhubarbInstallDir(deps))).toBe(false);
  });

  it("skips when cancelled during the download", async () => {
    const controller = new AbortController();
    const { deps } = world({ respond: () => { controller.abort(); return new Response(new Uint8Array(zip)); } });
    expect(await applyRhubarbInstall(deps, controller.signal, asset()))
      .toMatchObject({ status: "skipped", errorCode: "aborted" });
    expect(existsSync(rhubarbInstallDir(deps))).toBe(false);
  });
});

const CLIP_FILES = [
  "config.json", "preprocessor_config.json", "tokenizer.json", "tokenizer_config.json", "onnx/model_quantized.onnx",
] as const;
const clipBody = (name: string) => Buffer.from(`clip:${name}`);
const clipAssets = () => Object.fromEntries(CLIP_FILES.map((name) => [
  name, { url: upstream["clip-model"].assets[name].url, ...pin(clipBody(name)) },
])) as typeof upstream["clip-model"]["assets"];
const clipRespond = (url: string): Response =>
  new Response(clipBody(CLIP_FILES.find((name) => url.endsWith(`/${name}`))!));

const moduleDir = (deps: DoctorDeps): string =>
  join(managedNpmPrefixDir(deps), "lib", "node_modules", "@huggingface", "transformers");
function putModule(deps: DoctorDeps, version = upstream["clip-onnx"].version): void {
  put(join(moduleDir(deps), "package.json"), JSON.stringify({ version }));
  put(join(moduleDir(deps), "dist", "transformers.js"));
}
const modelDir = (deps: DoctorDeps): string => join(clipModelCacheDir(deps), "Xenova", "clip-vit-base-patch32");
function putModels(deps: DoctorDeps): void {
  for (const name of CLIP_FILES) put(join(modelDir(deps), name), clipBody(name));
}
const npmInstalls: DoctorExec = async (file, args) => execResult(file, args);
const installCalls = (calls: string[][]) => calls.filter((call) => call.includes("install"));

describe("clip-onnx", () => {
  it("probes missing package, missing models, outdated and ready", async () => {
    const { deps } = world();
    expect(clipModelCacheDir(deps).endsWith(join("models", "clip-vit-base-patch32"))).toBe(true);
    putModels(deps);
    expect(await probeClipOnnx(deps, clipAssets())).toMatchObject({ fixable: true, optionalState: "not-installed" });

    putModule(deps);
    const ready = await probeClipOnnx(deps, clipAssets());
    expect(ready).toMatchObject({
      status: "ok", fixable: false, version: upstream["clip-onnx"].version, path: moduleDir(deps),
      detail: `Offline cacheDir: ${clipModelCacheDir(deps)}`,
    });
    expect(ready.optionalState).toBeUndefined();

    writeFileSync(join(modelDir(deps), "tokenizer.json"), "short");
    expect(await probeClipOnnx(deps, clipAssets())).toMatchObject({ fixable: true, optionalState: "needs-repair" });

    putModule(deps, "0.0.1");
    expect(await probeClipOnnx(deps, clipAssets())).toMatchObject({ fixable: true, optionalState: "update-available" });
  });

  it("installs the pinned package and all verified model files once", async () => {
    const { deps, calls, urls } = world({ exec: npmInstalls, respond: clipRespond });
    expect(await applyClipOnnxInstall(deps, undefined, clipAssets())).toMatchObject({ status: "installed" });
    expect(installCalls(calls)).toEqual([[
      "npm", "install", "-g", "--prefix", managedNpmPrefixDir(deps), "--no-audit", "--no-fund", "--ignore-scripts",
      `@huggingface/transformers@${upstream["clip-onnx"].version}`,
    ]]);
    expect(urls).toHaveLength(5);
    for (const name of CLIP_FILES) expect(readFileSync(join(modelDir(deps), name))).toEqual(clipBody(name));

    putModule(deps);
    expect(await applyClipOnnxInstall(deps, undefined, clipAssets())).toMatchObject({ status: "already_ok" });
    expect(installCalls(calls)).toHaveLength(1);
    expect(urls).toHaveLength(5);
  });

  it("only downloads what is missing when the package is current", async () => {
    const { deps, calls, urls } = world({ respond: clipRespond });
    putModule(deps);
    putModels(deps);
    writeFileSync(join(modelDir(deps), "config.json"), "corrupt");
    expect(await applyClipOnnxInstall(deps, undefined, clipAssets())).toMatchObject({ status: "installed" });
    expect(calls).toEqual([]);
    expect(urls).toHaveLength(1);
  });

  it.each<[string, () => Response, RegExp]>([
    ["a digest mismatch", () => new Response("tampered"), /mismatch/],
    ["a foreign redirect", () => redirect("https://evil.example/model"), /host is not allowed/],
  ])("rejects %s and leaves no file behind", async (_label, respond, message) => {
    const { deps } = world({ respond });
    putModule(deps);
    expect(await applyClipOnnxInstall(deps, undefined, clipAssets()))
      .toMatchObject({ status: "failed", message: expect.stringMatching(message) });
    expect(existsSync(modelDir(deps)) ? readdirSync(modelDir(deps)) : []).toEqual([]);
  });

  it("does not download after a failed npm install", async () => {
    const { deps, urls } = world({ respond: clipRespond });
    expect(await applyClipOnnxInstall(deps, undefined, clipAssets()))
      .toMatchObject({ status: "failed", errorCode: "command-failed" });
    expect(urls).toEqual([]);
  });

  it("skips when cancelled", async () => {
    const controller = new AbortController();
    const { deps } = world({ respond: (url) => { controller.abort(); return clipRespond(url); } });
    putModule(deps);
    expect(await applyClipOnnxInstall(deps, controller.signal, clipAssets()))
      .toMatchObject({ target: "clip-onnx", status: "skipped", errorCode: "aborted" });
  });

  it("is an internal plan with a pinned manual command", async () => {
    const plan = await planInstallTarget("clip-onnx", world().deps);
    expect(plan.kind).toBe("internal");
    expect(plan.manualCommand).toContain(`@huggingface/transformers@${upstream["clip-onnx"].version}`);
    expect(plan.manualCommand).not.toContain("@latest");
  });
});

describe("clip-onnx platform support", () => {
  const intelMac = () => world({ platform: "darwin", arch: "x64", respond: clipRespond, exec: npmInstalls });

  it("is unavailable on darwin-x64, even with the package and models on disk", async () => {
    const { deps, calls, urls } = intelMac();
    const unavailable = {
      target: "clip-onnx", status: "ok", fixable: false, optionalState: "unavailable",
      summary: "CLIP ViT-B/32 ONNX has no onnxruntime-node binary for darwin-x64.",
    };
    expect(await probeClipOnnx(deps, clipAssets())).toMatchObject(unavailable);
    putModule(deps);
    putModels(deps);
    expect(await probeClipOnnx(deps, clipAssets())).toMatchObject(unavailable);
    expect((await planInstallTarget("clip-onnx", deps)).manualCommand).toBe(unavailable.summary);
    expect({ calls, urls }).toEqual({ calls: [], urls: [] });
  });

  it("refuses an explicit install before npm or the network", async () => {
    const { deps, calls, urls } = intelMac();
    expect(await applyClipOnnxInstall(deps, undefined, clipAssets())).toEqual({
      target: "clip-onnx", status: "skipped", errorCode: "unsupported",
      message: "CLIP ViT-B/32 ONNX has no onnxruntime-node binary for darwin-x64.",
    });
    expect({ calls, urls }).toEqual({ calls: [], urls: [] });
  });

  it.each([["all"], ["clip-onnx"]])("installs nothing for targets [%s] through applyDoctor", async (requested) => {
    const { deps, calls, urls } = world({ platform: "darwin", arch: "x64" });
    const result = await applyDoctor(deps, { confirm: true, targets: [requested] });
    const action = result.actions.find((entry) => entry.target === "clip-onnx");
    if (requested === "all") expect(action).toBeUndefined();
    else expect(action?.message).toContain("darwin-x64");
    expect(result.diff.remaining).not.toContain("clip-onnx");
    expect(calls.some((call) => call.join(" ").includes("@huggingface/transformers"))).toBe(false);
    expect(urls.some((url) => url.includes("clip-vit-base-patch32"))).toBe(false);
  });

  it.each([
    ["linux", "x64"], ["linux", "arm64"], ["darwin", "arm64"], ["win32", "x64"], ["win32", "arm64"],
  ] as const)("stays installable on %s-%s", async (platform, arch) => {
    expect(await probeClipOnnx(world({ platform, arch }).deps))
      .toMatchObject({ fixable: true, optionalState: "not-installed" });
  });
});

describe("rhubarb on Apple silicon", () => {
  const top = `Rhubarb-Lip-Sync-${upstream.rhubarb.version}-macOS`;
  const zip = buildTestZip([{ name: `${top}/rhubarb`, data: "b" }, { name: `${top}/res/a`, data: "a" }]);
  const asset = () => ({ url: upstream.rhubarb.assets["darwin-x64"].url, ...pin(zip) });
  const mac = (exec?: DoctorExec) =>
    world({ platform: "darwin", arch: "arm64", respond: serve(zip), ...(exec ? { exec } : {}) });
  const onDisk = (deps: DoctorDeps) => {
    put(rhubarbBinPath(deps), "old");
    put(join(rhubarbInstallDir(deps), "res", "a"), "a");
  };
  const needsRosetta2 = {
    target: "rhubarb", status: "failed", errorCode: "unsupported",
    message: "Rhubarb uses the macOS Intel build on Apple Silicon; install Rosetta 2 with `softwareupdate --install-rosetta` and retry.",
  };

  it("asks for Rosetta 2 instead of downloading an existing install again", async () => {
    const { deps, urls, calls } = mac();
    onDisk(deps);
    const item = await probeRhubarb(deps);
    expect(item).toMatchObject({ fixable: true, optionalState: "needs-repair" });
    expect(item.summary).toContain("softwareupdate --install-rosetta");
    expect(item.summary).not.toContain("broken");

    for (let attempt = 0; attempt < 2; attempt += 1) {
      expect(await applyRhubarbInstall(deps, undefined, asset())).toEqual(needsRosetta2);
    }
    expect(calls).toContainEqual([rhubarbBinPath(deps), "--version"]);
    expect(urls).toEqual([]);
  });

  it("reports missing Rosetta 2 right after a fresh install and downloads only once", async () => {
    const { deps, urls } = mac();
    expect(await applyRhubarbInstall(deps, undefined, asset())).toEqual(needsRosetta2);
    expect(await applyRhubarbInstall(deps, undefined, asset())).toEqual(needsRosetta2);
    expect(urls).toHaveLength(1);
  });

  it("accepts a working install without downloading", async () => {
    const { deps, urls } = mac(answering(`version ${upstream.rhubarb.version}`));
    onDisk(deps);
    expect(await applyRhubarbInstall(deps, undefined, asset())).toMatchObject({ status: "already_ok" });
    expect(urls).toEqual([]);
  });

  it("still upgrades an outdated install", async () => {
    const { deps, urls } = mac(answering("version 0.0.1"));
    onDisk(deps);
    expect(await applyRhubarbInstall(deps, undefined, asset())).toMatchObject({ status: "installed" });
    expect(urls).toHaveLength(1);
  });
});

describe("explicit requests verify digests", () => {
  const request = (deps: DoctorDeps, target: "clip-onnx" | "deepfilternet") =>
    applyDoctor(deps, { confirm: true, targets: [target] });

  it("repairs a same-size corrupted CLIP model file", async () => {
    for (const name of CLIP_FILES) repin(upstream["clip-model"].assets[name], clipBody(name));
    const made = world({
      respond: clipRespond,
      exec: async (file, args) => execResult(file, args, { stdout: "v24.0.0" }),
    });
    put(join(made.binDir, "node"));
    putModule(made.deps);
    putModels(made.deps);
    const path = join(modelDir(made.deps), "tokenizer.json");
    writeFileSync(path, Buffer.alloc(clipBody("tokenizer.json").length, "x"));

    expect((await request(made.deps, "clip-onnx")).actions).toMatchObject([{ status: "installed" }]);
    expect(readFileSync(path)).toEqual(clipBody("tokenizer.json"));
    expect(made.urls).toHaveLength(1);
    expect(installCalls(made.calls)).toEqual([]);
  });

  it("repairs a same-size corrupted deep-filter binary", async () => {
    const body = Buffer.from("deep-filter");
    repin(upstream.deepfilternet.assets["linux-x64"], body);
    const { deps, urls } = world({ respond: serve(body), exec: answering(`deep_filter ${upstream.deepfilternet.version}`) });
    put(deepFilterNetBinPath(deps), Buffer.alloc(body.length, "x"));

    expect((await request(deps, "deepfilternet")).actions).toMatchObject([{ status: "installed" }]);
    expect(readFileSync(deepFilterNetBinPath(deps))).toEqual(body);
    expect(urls).toHaveLength(1);
  });
});

describe("deepfilternet cancellation with an existing install", () => {
  it.each(["argument", "deps"] as const)("skips before touching the file (%s signal)", async (source) => {
    const body = Buffer.from("deep-filter");
    const asset = { url: upstream.deepfilternet.assets["linux-x64"].url, ...pin(body) };
    const { deps, homeDir } = world();
    put(deepFilterNetBinPath(deps), body, 0o644);
    const controller = new AbortController();
    controller.abort();
    const result = source === "argument"
      ? await applyDeepFilterNetInstall(deps, controller.signal, asset)
      : await applyDeepFilterNetInstall({ ...deps, signal: controller.signal }, undefined, asset);
    expect(result).toEqual({
      target: "deepfilternet", status: "skipped", message: "DeepFilterNet installation aborted.", errorCode: "aborted",
    });
    expect(statSync(deepFilterNetBinPath(deps)).mode & 0o777).toBe(0o644);
    expect(existsSync(join(homeDir, ".local", "bin", "deep-filter"))).toBe(false);
  });
});

describe("audio and vision apply dispatch", () => {
  async function installsOnce(deps: DoctorDeps, target: (typeof TARGETS)[number]) {
    const first = await applyDoctor(deps, { confirm: true, targets: [target] });
    expect(first.actions).toMatchObject([{ target, status: "installed" }]);
    expect(first.diff.fixed).toEqual([target]);
    expect(first.diff.remaining).toEqual([]);
    expect(first.ok).toBe(true);
    const second = await applyDoctor(deps, { confirm: true, targets: [target] });
    expect(second.actions).toMatchObject([{ target, status: "already_ok" }]);
  }

  it("installs deepfilternet through applyDoctor, once", async () => {
    const body = Buffer.from("deep-filter");
    repin(upstream.deepfilternet.assets["linux-x64"], body);
    const { deps, urls } = world({ respond: serve(body), exec: answering(`deep_filter ${upstream.deepfilternet.version}`) });
    await installsOnce(deps, "deepfilternet");
    expect(urls).toHaveLength(1);
  });

  it("installs rhubarb through applyDoctor, once", async () => {
    const top = `Rhubarb-Lip-Sync-${upstream.rhubarb.version}-Linux`;
    const zip = buildTestZip([{ name: `${top}/rhubarb`, data: "b" }, { name: `${top}/res/a`, data: "a" }]);
    repin(upstream.rhubarb.assets["linux-x64"], zip);
    const { deps, urls } = world({ respond: serve(zip), exec: answering(`version ${upstream.rhubarb.version}`) });
    await installsOnce(deps, "rhubarb");
    expect(urls).toHaveLength(1);
  });

  it("installs clip-onnx through applyDoctor, once, and gates on Node.js", async () => {
    for (const name of CLIP_FILES) repin(upstream["clip-model"].assets[name], clipBody(name));
    let installs = 0;
    let node = "v18.0.0";
    let deps!: DoctorDeps;
    const made = world({
      respond: clipRespond,
      exec: async (file, args) => {
        if (args.includes("install")) {
          installs += 1;
          putModule(deps);
          return execResult(file, args);
        }
        return file.endsWith("node") ? execResult(file, args, { stdout: node }) : execFail(file, args);
      },
    });
    deps = made.deps;
    put(join(made.binDir, "node"));

    const gated = await applyDoctor(deps, { confirm: true, targets: ["clip-onnx"] });
    expect(gated.actions).toMatchObject([{ target: "clip-onnx", status: "failed", errorCode: "node-too-old" }]);
    expect({ installs, urls: made.urls }).toEqual({ installs: 0, urls: [] });

    node = "v24.0.0";
    await installsOnce(deps, "clip-onnx");
    expect(installs).toBe(1);
  });
});
