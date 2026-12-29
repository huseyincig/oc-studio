import { createHash } from "node:crypto";
import {
  existsSync, lstatSync, mkdirSync, readFileSync, readlinkSync, rmSync, writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, describe, expect, it, vi } from "vitest";
import { planInstallTarget } from "../src/doctor/doctor-install-catalog.js";
import { applyDoctor } from "../src/doctor/doctor-installers.js";
import {
  applyEarshotInstall, earshotCliPath, earshotVenvDir, earshotVenvPython, findThree, linkEarshot,
  planGltfTransformInstall, planOpenPencilInstall, planThreeInstall,
  probeEarshot, probeGltfTransform, probeOpenPencil, probeThree,
  planEChartsInstall, planKatexInstall, planVizInstall, probeECharts, probeKatex, probeViz,
  planZxingInstall, probeZxing,
} from "../src/doctor/doctor-media-extensions.js";
import { managedNpmPrefixDir } from "../src/doctor/doctor-probe-helper.js";
import { runDoctor } from "../src/doctor/doctor-probes-env.js";
import {
  DOCTOR_ALL_TARGETS, DOCTOR_OPTIONAL_TARGETS, DOCTOR_TARGET_IDS, doctorTargetTitle,
} from "../src/doctor/doctor-types.js";
import type { DoctorDeps, DoctorExec, DoctorExecOptions } from "../src/doctor/doctor-types.js";
import { PYTHON_UV_CONSUMERS } from "../src/doctor/doctor-uv.js";
import { loadUpstreamManifest, upstream } from "../src/doctor/upstream-manifest.js";
import { cleanupTempDirs, execFail, execResult, makeRepoFixture } from "./doctor-fixtures.js";

/** Injects a tarball write that leaves partial bytes behind and then throws. */
const fault = vi.hoisted(() => ({ code: undefined as string | undefined, paths: [] as string[] }));
vi.mock("node:fs", async (importOriginal) => {
  const actual = await importOriginal<typeof import("node:fs")>();
  return {
    ...actual,
    writeFileSync: (...args: Parameters<typeof actual.writeFileSync>) => {
      if (fault.code && String(args[0]).endsWith(".tar.gz")) {
        actual.writeFileSync(args[0], "partial");
        fault.paths.push(String(args[0]));
        throw Object.assign(new Error(`${fault.code}: injected`), { code: fault.code });
      }
      actual.writeFileSync(...args);
    },
  };
});

afterEach(() => {
  fault.code = undefined;
  for (const path of fault.paths.splice(0)) rmSync(path, { force: true });
  cleanupTempDirs();
});

const healthy: DoctorExec = async (file, args) => execResult(file, args, { stdout: "1.0.0" });

const TARGETS = ["openpencil", "three", "gltf-transform", "earshot"] as const;
const manifestText = readFileSync(fileURLToPath(new URL("../upstream-manifest.json", import.meta.url)), "utf8");

function fakeDeps(
  platform: NodeJS.Platform,
  files: Record<string, string> = {},
  exec: DoctorExec = async (file, args) => execFail(file, args),
): DoctorDeps {
  const win = platform === "win32";
  const homeDir = win ? "C:\\Users\\Alice" : "/home/u";
  return {
    platform,
    env: { HOME: homeDir, USERPROFILE: homeDir, PATH: "" },
    homeDir,
    workspaceDir: homeDir,
    packageRoot: homeDir,
    exec,
    existsSync: (candidate) => Object.hasOwn(files, candidate),
    readText: (candidate) => files[candidate],
    readDir: () => [],
    mtimeMs: () => undefined,
    fetchImpl: (async () => new Response("")) as typeof fetch,
  };
}

const PREFIX = {
  linux: "/home/u/.local/share/oc-studio/npm",
  win32: "C:\\Users\\Alice\\AppData\\Local\\oc-studio\\npm",
};

const CLI = [
  { target: "openpencil", pkg: ["@open-pencil", "cli"], bin: "openpencil", probe: probeOpenPencil, plan: planOpenPencilInstall },
  { target: "gltf-transform", pkg: ["@gltf-transform", "cli"], bin: "gltf-transform", probe: probeGltfTransform, plan: planGltfTransformInstall },
] as const;

function managedFiles(platform: "linux" | "win32", pkg: readonly string[], bin: string, version: string) {
  const sep = platform === "win32" ? "\\" : "/";
  const root = PREFIX[platform];
  const modules = platform === "win32" ? [root, "node_modules"] : [root, "lib", "node_modules"];
  const binary = platform === "win32" ? [root, `${bin}.cmd`] : [root, "bin", bin];
  return {
    binary: binary.join(sep),
    manifest: [...modules, ...pkg, "package.json"].join(sep),
    files: {
      [binary.join(sep)]: "",
      [[...modules, ...pkg, "package.json"].join(sep)]: JSON.stringify({ version }),
    } as Record<string, string>,
  };
}

describe("media extension manifest pins", () => {
  it("declares the npm pins", () => {
    expect(upstream.openpencil).toMatchObject({
      policy: "tested", source: { type: "npm", name: "@open-pencil/cli" }, version: "0.19.0", spec: "@open-pencil/cli@0.19.0",
    });
    expect(upstream.three).toMatchObject({
      policy: "tested", source: { type: "npm", name: "three" }, version: "0.188.0", spec: "three@0.188.0",
    });
    expect(upstream["gltf-transform"]).toMatchObject({
      policy: "tested", source: { type: "npm", name: "@gltf-transform/cli" }, version: "4.5.1",
      spec: "@gltf-transform/cli@4.5.1",
    });
  });

  it("pins the Earshot source archive by digest and size", () => {
    expect(upstream.earshot).toEqual({
      policy: "artifact",
      source: { type: "github", repo: "Leonxlnx/earshot" },
      version: "1.0.0",
      releasePage: "https://github.com/Leonxlnx/earshot/releases/tag/v1.0.0",
      assets: {
        source: {
          url: "https://github.com/Leonxlnx/earshot/archive/refs/tags/v1.0.0.tar.gz",
          sha256: "ec948fb6bce3b15b110c244b1ec5ab9c151c86ef162ee2832a399f9e3f92eba1",
          bytes: 35524005,
        },
      },
    });
  });

  it.each<[string, (components: any) => void]>([
    ["openpencil.spec", (c) => { delete c.openpencil.spec; }],
    ["three.version", (c) => { delete c.three.version; }],
    ["gltf-transform.source", (c) => { delete c["gltf-transform"].source; }],
    ["earshot.releasePage", (c) => { delete c.earshot.releasePage; }],
    ["earshot.assets.source.sha256", (c) => { c.earshot.assets.source.sha256 = "abc"; }],
    ["earshot.assets.source.bytes", (c) => { delete c.earshot.assets.source.bytes; }],
  ])("rejects an invalid %s", (path, mutate) => {
    const manifest = JSON.parse(manifestText);
    mutate(manifest.components);
    expect(() => loadUpstreamManifest(manifest)).toThrow(`upstream-manifest-invalid: components.${path}`);
  });
});

describe("media extension doctor targets", () => {
  it("registers four non-blocking add-ons included in all", () => {
    const at = DOCTOR_TARGET_IDS.indexOf("antv-infographic");
    expect(DOCTOR_TARGET_IDS.slice(at + 1, at + 5)).toEqual([...TARGETS]);
    for (const target of TARGETS) {
      expect(DOCTOR_OPTIONAL_TARGETS).toContain(target);
      expect(DOCTOR_ALL_TARGETS).toContain(target);
    }
    expect(DOCTOR_ALL_TARGETS).toHaveLength(33);
    expect(TARGETS.map(doctorTargetTitle)).toEqual([
      "OpenPencil CLI (@open-pencil/cli)",
      "Three.js offline library (three)",
      "glTF Transform CLI (@gltf-transform/cli)",
      "Earshot procedural SFX (base CPU)",
    ]);
    expect(PYTHON_UV_CONSUMERS).toContain("earshot");
  });

  it("reports all four in runDoctor without failing the report", async () => {
    const report = await runDoctor(makeRepoFixture().deps, { scope: "project" });
    for (const target of TARGETS) {
      expect(report.items.find((item) => item.target === target)).toMatchObject({ status: "ok", fixable: true });
      expect(report.missing).not.toContain(target);
      expect(report.outdated).not.toContain(target);
    }
  });
});

describe.each(CLI)("$target CLI", ({ target, pkg, bin, probe, plan }) => {
  const tested = () => upstream[target].version;

  it.each(["linux", "win32"] as const)("probes missing, managed, outdated, broken and unmanaged on %s", async (platform) => {
    expect(await probe(fakeDeps(platform))).toMatchObject({ target, fixable: true, optionalState: "not-installed" });

    const ok = managedFiles(platform, pkg, bin, tested());
    const calls: Array<[string, string[]]> = [];
    const item = await probe(fakeDeps(platform, ok.files, async (file, args) => {
      calls.push([file, args]);
      return execResult(file, args);
    }));
    expect(item).toMatchObject({ status: "ok", fixable: false, version: tested(), path: ok.binary });
    expect(item.optionalState).toBeUndefined();
    expect(calls).toEqual([[ok.binary, ["--version"]]]);

    expect(await probe(fakeDeps(platform, managedFiles(platform, pkg, bin, "0.0.1").files, healthy)))
      .toMatchObject({ fixable: true, optionalState: "update-available", version: "0.0.1" });
    expect(await probe(fakeDeps(platform, managedFiles(platform, pkg, bin, "999.0.0").files, healthy)))
      .toMatchObject({ fixable: false, version: "999.0.0" });

    // Present on disk but unable to run.
    const broken = await probe(fakeDeps(platform, ok.files));
    expect(broken).toMatchObject({
      status: "ok", fixable: true, optionalState: "needs-repair", version: tested(), path: ok.binary,
    });
    expect(broken.summary).toContain("--version");
    expect(await probe(fakeDeps(platform, { [ok.manifest]: ok.files[ok.manifest]! })))
      .toMatchObject({ fixable: true, optionalState: "needs-repair" });

    const unmanaged = platform === "win32" ? `C:\\Users\\Alice\\.local\\bin\\${bin}.cmd` : `/home/u/.local/bin/${bin}`;
    const found = await probe(fakeDeps(platform, { [unmanaged]: "" }));
    expect(found).toMatchObject({
      fixable: true, optionalState: "update-available", detail: `Unmanaged binary on PATH: ${unmanaged}`,
    });
    expect(found).not.toHaveProperty("path");
  });

  it.each(["linux", "darwin", "win32"] as const)("plans a pinned, script-free managed global install on %s", async (platform) => {
    const deps = fakeDeps(platform);
    const planned = plan(deps);
    expect(planned.steps).toHaveLength(1);
    expect(planned.steps[0]).toMatchObject({ file: "npm", cwd: tmpdir() });
    expect(planned.steps[0]?.args).toEqual([
      "install", "-g", "--prefix", managedNpmPrefixDir(deps),
      "--no-audit", "--no-fund", "--ignore-scripts", `${pkg.join("/")}@${tested()}`,
    ]);
    expect(planned.manualCommand).not.toContain("@latest");
    expect((await planInstallTarget(target, deps)).steps[0]?.args).toEqual(planned.steps[0]?.args);
  });
});

describe("zxing", () => {
  const FILES = ["dist/es/full/index.js", "dist/full/zxing_full.wasm"];
  const dirs = [
    ["linux", `${PREFIX.linux}/lib/node_modules/zxing-wasm`],
    ["win32", `${PREFIX.win32}\\node_modules\\zxing-wasm`],
  ] as const;
  const files = (platform: NodeJS.Platform, dir: string, version: string, present = FILES) => {
    const sep = platform === "win32" ? "\\" : "/";
    return {
      [`${dir}${sep}package.json`]: JSON.stringify({ version }),
      ...Object.fromEntries(present.map((name) => [[dir, ...name.split("/")].join(sep), ""])),
    };
  };

  it("registers after rhubarb as a non-blocking add-on included in all", () => {
    expect(upstream.zxing).toEqual({
      policy: "tested", source: { type: "npm", name: "zxing-wasm" }, version: "3.1.9", spec: "zxing-wasm@3.1.9",
    });
    expect(DOCTOR_TARGET_IDS[DOCTOR_TARGET_IDS.indexOf("rhubarb") + 1]).toBe("zxing");
    expect(DOCTOR_TARGET_IDS).toHaveLength(36);
    expect(DOCTOR_OPTIONAL_TARGETS).toContain("zxing");
    expect(DOCTOR_ALL_TARGETS).toContain("zxing");
    expect(doctorTargetTitle("zxing")).toBe("ZXing-C++ QR/barcode WASM (zxing-wasm)");
  });

  it("is reported by runDoctor without failing the report", async () => {
    const report = await runDoctor(makeRepoFixture().deps, { scope: "project" });
    expect(report.items.find((item) => item.target === "zxing"))
      .toMatchObject({ status: "ok", fixable: true, optionalState: "not-installed" });
    expect(report.missing).not.toContain("zxing");
  });

  it.each(dirs)("probes a healthy managed module on %s", async (platform, dir) => {
    const item = await probeZxing(fakeDeps(platform, files(platform, dir, upstream.zxing.version)));
    expect(item).toMatchObject({
      target: "zxing", status: "ok", fixable: false, version: "3.1.9", path: dir,
      detail: "Load dist/es/full/index.js with local dist/full/zxing_full.wasm via wasmBinary; no CDN.",
    });
    expect(item.optionalState).toBeUndefined();
  });

  it("reports missing, broken and outdated installs", async () => {
    const dir = `${PREFIX.linux}/lib/node_modules/zxing-wasm`;
    const version = upstream.zxing.version;
    expect(await probeZxing(fakeDeps("linux"))).toMatchObject({ fixable: true, optionalState: "not-installed" });
    for (const present of [[], [FILES[0]!], [FILES[1]!]]) {
      expect(await probeZxing(fakeDeps("linux", files("linux", dir, version, present))))
        .toMatchObject({ fixable: true, optionalState: "needs-repair" });
    }
    expect(await probeZxing(fakeDeps("linux", files("linux", dir, "3.0.0"))))
      .toMatchObject({ fixable: true, optionalState: "update-available", version: "3.0.0" });
  });

  it.each(["linux", "darwin", "win32"] as const)("plans a pinned, script-free managed global install on %s", async (platform) => {
    const deps = fakeDeps(platform);
    const planned = planZxingInstall(deps);
    expect(planned.steps).toHaveLength(1);
    expect(planned.steps[0]).toMatchObject({ file: "npm", cwd: tmpdir() });
    expect(planned.steps[0]?.args).toEqual([
      "install", "-g", "--prefix", managedNpmPrefixDir(deps),
      "--no-audit", "--no-fund", "--ignore-scripts", "zxing-wasm@3.1.9",
    ]);
    expect((await planInstallTarget("zxing", deps)).steps[0]?.args).toEqual(planned.steps[0]?.args);
  });
});

describe("three", () => {
  const dirs = [
    ["linux", `${PREFIX.linux}/node_modules/three`],
    ["linux", `${PREFIX.linux}/lib/node_modules/three`],
    ["win32", `${PREFIX.win32}\\node_modules\\three`],
  ] as const;
  const BUILDS = ["three.module.js", "three.core.js"];
  const files = (platform: NodeJS.Platform, dir: string, version: string, builds = BUILDS) => {
    const sep = platform === "win32" ? "\\" : "/";
    return {
      [`${dir}${sep}package.json`]: JSON.stringify({ version }),
      ...Object.fromEntries(builds.map((name) => [[dir, "build", name].join(sep), ""])),
    };
  };

  it.each(dirs)("probes the managed module on %s at %s", async (platform, dir) => {
    const deps = fakeDeps(platform, files(platform, dir, upstream.three.version));
    expect(findThree(deps)).toEqual({ dir, version: upstream.three.version });
    const item = await probeThree(deps);
    expect(item).toMatchObject({ status: "ok", fixable: false, path: dir });
    expect(item.detail).toContain("build/three.module.js");
    expect(item.detail).toContain("three.core.js");
  });

  it("reports missing, outdated and broken installs", async () => {
    const dir = `${PREFIX.linux}/node_modules/three`;
    expect(await probeThree(fakeDeps("linux"))).toMatchObject({ fixable: true, optionalState: "not-installed" });
    expect(await probeThree(fakeDeps("linux", files("linux", dir, "0.0.1"))))
      .toMatchObject({ fixable: true, optionalState: "update-available" });
    for (const builds of [[], [BUILDS[0]!], [BUILDS[1]!]]) {
      expect(await probeThree(fakeDeps("linux", files("linux", dir, upstream.three.version, builds))))
        .toMatchObject({ fixable: true, optionalState: "needs-repair" });
    }
  });

  it("prefers the global install location over a stale local one on POSIX", () => {
    const global = `${PREFIX.linux}/lib/node_modules/three`;
    const deps = fakeDeps("linux", {
      ...files("linux", `${PREFIX.linux}/node_modules/three`, "0.0.1"),
      ...files("linux", global, upstream.three.version),
    });
    expect(findThree(deps)).toEqual({ dir: global, version: upstream.three.version });
  });

  it.each(["linux", "darwin", "win32"] as const)("plans a pinned, script-free install on %s", async (platform) => {
    const deps = fakeDeps(platform);
    const planned = planThreeInstall(deps);
    expect(planned.steps[0]?.args).toEqual([
      "install", "-g", "--prefix", managedNpmPrefixDir(deps),
      "--no-audit", "--no-fund", "--ignore-scripts", `three@${upstream.three.version}`,
    ]);
    expect((await planInstallTarget("three", deps)).steps[0]?.args).toEqual(planned.steps[0]?.args);
  });

  it("refuses npm installs on an unsupported Node.js", async () => {
    const fx = makeRepoFixture();
    const calls: string[][] = [];
    const result = await applyDoctor({
      ...fx.deps,
      existsSync: () => false,
      exec: async (file, args) => { calls.push(args); return execFail(file, args); },
    }, { confirm: true, targets: ["openpencil", "three", "gltf-transform"] });
    expect(result.actions.map((action) => action.errorCode)).toEqual(["node-too-old", "node-too-old", "node-too-old"]);
    expect(calls.some((args) => args[0] === "install")).toBe(false);
  });
});

const LIBRARIES = [
  {
    target: "echarts", pkg: ["echarts"], probe: probeECharts, plan: planEChartsInstall,
    files: ["dist/echarts.min.js", "dist/echarts.esm.min.mjs"], dirs: [],
  },
  {
    target: "katex", pkg: ["katex"], probe: probeKatex, plan: planKatexInstall,
    files: ["dist/katex.mjs", "dist/katex.min.css"], dirs: ["dist/fonts"],
  },
  {
    target: "viz", pkg: ["@viz-js", "viz"], probe: probeViz, plan: planVizInstall,
    files: ["dist/viz.js", "dist/viz.cjs"], dirs: [],
  },
] as const;

describe.each(LIBRARIES)("$target library", ({ target, pkg, probe, plan, files, dirs }) => {
  const tested = () => upstream[target].version;
  const required: string[] = [...files, ...dirs];
  const installed = (platform: "linux" | "win32", version: string, parts: string[] = required) => {
    const sep = platform === "win32" ? "\\" : "/";
    const dir = [PREFIX[platform], "node_modules", ...pkg].join(sep);
    return {
      dir,
      files: {
        [`${dir}${sep}package.json`]: JSON.stringify({ version }),
        ...Object.fromEntries(parts.map((part) => [[dir, ...part.split("/")].join(sep), ""])),
      },
    };
  };

  it.each(["linux", "win32"] as const)("probes missing, current, outdated and incomplete on %s", async (platform) => {
    expect(await probe(fakeDeps(platform))).toMatchObject({ target, fixable: true, optionalState: "not-installed" });
    const ok = installed(platform, tested());
    const item = await probe(fakeDeps(platform, ok.files));
    expect(item).toMatchObject({ status: "ok", fixable: false, version: tested(), path: ok.dir });
    expect(item.optionalState).toBeUndefined();
    expect(await probe(fakeDeps(platform, installed(platform, "0.0.1").files)))
      .toMatchObject({ fixable: true, optionalState: "update-available" });
    for (const missing of required) {
      const partial = installed(platform, tested(), required.filter((part) => part !== missing));
      const broken = await probe(fakeDeps(platform, partial.files));
      expect(broken).toMatchObject({ fixable: true, optionalState: "needs-repair" });
      expect(broken.summary).toContain(missing);
    }
  });

  it.each(["linux", "darwin", "win32"] as const)("plans a pinned, script-free install on %s", async (platform) => {
    const deps = fakeDeps(platform);
    const planned = plan(deps);
    expect(planned.steps[0]?.args).toEqual([
      "install", "-g", "--prefix", managedNpmPrefixDir(deps),
      "--no-audit", "--no-fund", "--ignore-scripts", `${pkg.join("/")}@${tested()}`,
    ]);
    expect((await planInstallTarget(target, deps)).steps[0]?.args).toEqual(planned.steps[0]?.args);
  });

  it("refuses an unsupported Node.js before npm runs", async () => {
    const calls: string[][] = [];
    const result = await applyDoctor({
      ...makeRepoFixture().deps,
      existsSync: () => false,
      exec: async (file, args) => { calls.push(args); return execFail(file, args); },
    }, { confirm: true, targets: [target] });
    expect(result.actions).toMatchObject([{ target, errorCode: "node-too-old" }]);
    expect(calls.some((args) => args[0] === "install")).toBe(false);
  });
});

describe("earshot probe", () => {
  const managed = (platform: "linux" | "win32") => {
    const deps = fakeDeps(platform);
    return { [earshotVenvPython(deps)]: "", [earshotCliPath(deps)]: "" };
  };
  const answering = (stdout: string): DoctorExec => async (file, args) => execResult(file, args, { stdout });

  it.each(["linux", "win32"] as const)("covers missing, ok, outdated, broken and unmanaged on %s", async (platform) => {
    expect(await probeEarshot(fakeDeps(platform)))
      .toMatchObject({ target: "earshot", fixable: true, optionalState: "not-installed" });

    const calls: string[][] = [];
    const ok = await probeEarshot(fakeDeps(platform, managed(platform), async (file, args) => {
      calls.push(args);
      return execResult(file, args, { stdout: "1.0.0\n" });
    }));
    expect(ok).toMatchObject({ fixable: false, version: "1.0.0", path: earshotCliPath(fakeDeps(platform)) });
    expect(calls[0]?.slice(0, 2)).toEqual(["-I", "-c"]);
    // `earshot.cli` is what the unrelated PyPI package of the same name does not have.
    expect(calls[0]?.[2]).toContain("earshot.cli");

    expect(await probeEarshot(fakeDeps(platform, managed(platform), answering("0.0.1"))))
      .toMatchObject({ fixable: true, optionalState: "update-available" });
    expect(await probeEarshot(fakeDeps(platform, managed(platform))))
      .toMatchObject({ fixable: true, optionalState: "needs-repair" });

    const unmanaged = platform === "win32" ? "C:\\Users\\Alice\\.local\\bin\\earshot.exe" : "/home/u/.local/bin/earshot";
    const found = await probeEarshot(fakeDeps(platform, { [unmanaged]: "" }));
    expect(found).toMatchObject({
      fixable: true, optionalState: "update-available", detail: `Unmanaged binary on PATH: ${unmanaged}`,
    });
    expect(found).not.toHaveProperty("path");
  });

  it("is unavailable without prebuilt wheels and refuses before downloading", async () => {
    let fetched = 0;
    let ran = 0;
    const deps: DoctorDeps = {
      ...fakeDeps("win32", managed("win32"), async (file, args) => { ran += 1; return execResult(file, args); }),
      arch: "arm64",
      fetchImpl: (async () => { fetched += 1; return new Response(""); }) as typeof fetch,
    };
    const item = await probeEarshot(deps);
    expect(item).toMatchObject({ status: "ok", fixable: false, optionalState: "unavailable" });
    expect(item.summary).toContain("win32-arm64");
    expect(await applyEarshotInstall(deps))
      .toMatchObject({ status: "failed", errorCode: "not-found", message: expect.stringContaining("win32-arm64") });
    expect((await planInstallTarget("earshot", deps)).manualCommand).toContain("win32-arm64");
    expect({ fetched, ran }).toEqual({ fetched: 0, ran: 0 });
  });
});

describe("earshot install", () => {
  const body = "verified-source-tarball";
  const asset = {
    url: "https://github.com/Leonxlnx/earshot/archive/refs/tags/test.tar.gz",
    sha256: createHash("sha256").update(body).digest("hex"),
    bytes: body.length,
  };

  function world(platform: "linux" | "win32", options: { respond?: (url: string) => Response; pipFails?: boolean } = {}) {
    const uv = platform === "win32" ? "C:\\Users\\Alice\\.local\\bin\\uv.exe" : "/home/u/.local/bin/uv";
    const calls: Array<{ file: string; args: string[]; options?: DoctorExecOptions; tarball?: string }> = [];
    const urls: string[] = [];
    const deps: DoctorDeps = {
      ...fakeDeps(platform, { [uv]: "" }, async (file, args, execOptions) => {
        const spec = args.at(-1)!;
        const tarball = spec.endsWith(".tar.gz") ? readFileSync(spec, "utf8") : undefined;
        calls.push({
          file, args, ...(execOptions ? { options: execOptions } : {}),
          ...(tarball !== undefined ? { tarball } : {}),
        });
        return options.pipFails && args.includes("pip")
          ? execResult(file, args, { ok: false, status: 1, stderr: "pip boom" })
          : execResult(file, args);
      }),
      fetchImpl: (async (input: RequestInfo | URL) => {
        urls.push(String(input));
        return options.respond ? options.respond(String(input)) : new Response(body);
      }) as typeof fetch,
    };
    deps.env.PIP_CONFIG_FILE = "/tmp/hostile-pip.conf";
    return { deps, calls, urls, uv };
  }

  const pipSpec = (calls: Array<{ args: string[] }>) => calls.find((call) => call.args.includes("pip"))!.args.at(-1)!;

  it.each(["linux", "win32"] as const)("installs only the verified base package on %s and removes the tarball", async (platform) => {
    const { deps, calls, uv } = world(platform);
    expect(await applyEarshotInstall(deps, undefined, asset)).toMatchObject({ target: "earshot", status: "installed" });
    expect(calls).toHaveLength(2);
    expect(calls[0]).toMatchObject({ file: uv });
    expect(calls[0]?.args.at(-1)).toBe(earshotVenvDir(deps));
    expect(calls[1]?.file).toBe(earshotVenvPython(deps));
    expect(calls[1]?.args.slice(0, -1)).toEqual([
      "-I", "-m", "pip", "install", "--upgrade", "--only-binary=numpy,scipy,soundfile,soxr,numba,llvmlite",
    ]);
    const spec = pipSpec(calls);
    expect(dirname(spec)).toBe(tmpdir());
    expect(spec).toMatch(/earshot-v1\.0\.0-[0-9a-f]+\.tar\.gz$/);
    expect(calls[1]?.tarball).toBe(body);
    expect(existsSync(spec)).toBe(false);
    expect(calls.flatMap((call) => call.args).join(" ")).not.toMatch(/\[listen\]|torch|clap/i);
    for (const call of calls) expect(call.options?.env).not.toHaveProperty("PIP_CONFIG_FILE");
  });

  it("removes the tarball when pip fails", async () => {
    const { deps, calls } = world("linux", { pipFails: true });
    expect(await applyEarshotInstall(deps, undefined, asset))
      .toMatchObject({ status: "failed", errorCode: "command-failed", message: expect.stringContaining("pip boom") });
    expect(existsSync(pipSpec(calls))).toBe(false);
  });

  it("follows the codeload redirect only", async () => {
    const codeload = "https://codeload.github.com/Leonxlnx/earshot/tar.gz/refs/tags/test";
    const { deps, urls } = world("linux", {
      respond: (url) => url === asset.url
        ? new Response(null, { status: 302, headers: { location: codeload } })
        : new Response(body),
    });
    expect(await applyEarshotInstall(deps, undefined, asset)).toMatchObject({ status: "installed" });
    expect(urls).toEqual([asset.url, codeload]);
  });

  it.each<[string, Parameters<typeof world>[1], typeof asset, RegExp]>([
    ["a foreign redirect", {
      respond: () => new Response(null, { status: 302, headers: { location: "https://evil.example/x.tar.gz" } }),
    }, asset, /host is not allowed/],
    ["a release-asset host", {}, { ...asset, url: "https://objects.githubusercontent.com/x.tar.gz" }, /host is not allowed/],
    ["a digest mismatch", {}, { ...asset, sha256: "0".repeat(64) }, /SHA-256 mismatch/],
    ["a size mismatch", {}, { ...asset, bytes: asset.bytes + 1 }, /size mismatch/],
  ])("rejects %s before running anything", async (_label, options, pin, message) => {
    const { deps, calls } = world("linux", options);
    expect(await applyEarshotInstall(deps, undefined, pin))
      .toMatchObject({ status: "failed", message: expect.stringMatching(message) });
    expect(calls).toEqual([]);
  });

  it("is an internal plan that never names the PyPI package", async () => {
    const plan = await planInstallTarget("earshot", fakeDeps("linux"));
    expect(plan).toMatchObject({ kind: "internal", steps: [] });
    expect(plan.manualCommand).toContain(upstream.earshot.assets.source.sha256);
    expect(plan.manualCommand).not.toMatch(/pip install earshot/);
  });

  const aborted = { target: "earshot", status: "skipped", errorCode: "aborted", message: "Earshot installation aborted." };

  it.each(["ENOSPC", "EIO"])("removes a partially written tarball after %s", async (code) => {
    const { deps, calls } = world("linux");
    fault.code = code;
    expect(await applyEarshotInstall(deps, undefined, asset))
      .toMatchObject({ status: "failed", message: expect.stringContaining(code) });
    expect(fault.paths).toHaveLength(1);
    expect(existsSync(fault.paths[0]!)).toBe(false);
    expect(calls).toEqual([]);
  });

  it("never removes a file it did not create", async () => {
    const { deps } = world("linux");
    fault.code = "EEXIST";
    expect(await applyEarshotInstall(deps, undefined, asset)).toMatchObject({ status: "failed" });
    expect(existsSync(fault.paths[0]!)).toBe(true);
  });

  it("skips when cancelled before or during the download", async () => {
    const controller = new AbortController();
    const early = world("linux");
    controller.abort();
    expect(await applyEarshotInstall(early.deps, controller.signal, asset)).toEqual(aborted);
    expect(early.urls).toEqual([]);

    const during = new AbortController();
    const late = world("linux", { respond: () => { during.abort(); return new Response(body); } });
    expect(await applyEarshotInstall(late.deps, during.signal, asset)).toEqual(aborted);
    expect(late.calls).toEqual([]);
  });

  it.each(["between steps", "inside a step"])("skips and cleans up when cancelled %s", async (when) => {
    const controller = new AbortController();
    const { deps, calls } = world("linux");
    const exec = deps.exec;
    let spec: string | undefined;
    const cancelling: DoctorDeps = {
      ...deps,
      exec: async (file, args, options) => {
        const result = await exec(file, args, options);
        const isPip = args.includes("pip");
        if (isPip) spec = args.at(-1);
        if (when === "between steps") controller.abort();
        return when === "inside a step" && isPip
          ? execResult(file, args, { ok: false, status: null, aborted: true })
          : result;
      },
    };
    expect(await applyEarshotInstall(cancelling, controller.signal, asset)).toEqual(aborted);
    expect(calls).toHaveLength(when === "between steps" ? 1 : 2);
    if (spec) expect(existsSync(spec)).toBe(false);
  });

  it.skipIf(process.platform === "win32")("links the managed CLI without overwriting user files", () => {
    const fx = makeRepoFixture();
    const source = earshotCliPath(fx.deps);
    mkdirSync(dirname(source), { recursive: true });
    writeFileSync(source, "cli");
    const link = join(fx.homeDir, ".local", "bin", "earshot");
    linkEarshot(fx.deps);
    expect(readlinkSync(link)).toBe(source);

    const other = makeRepoFixture();
    const otherSource = earshotCliPath(other.deps);
    mkdirSync(dirname(otherSource), { recursive: true });
    writeFileSync(otherSource, "cli");
    const userFile = join(other.homeDir, ".local", "bin", "earshot");
    mkdirSync(dirname(userFile), { recursive: true });
    writeFileSync(userFile, "mine");
    linkEarshot(other.deps);
    expect(lstatSync(userFile).isSymbolicLink()).toBe(false);
    expect(readFileSync(userFile, "utf8")).toBe("mine");
  });
});
