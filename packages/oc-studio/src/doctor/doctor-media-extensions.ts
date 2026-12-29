/** Lightweight add-on media tools: OpenPencil, glTF Transform, Earshot and the offline JS libraries. */
import { createHash, randomBytes } from "node:crypto";
import { unlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { classifyExecFailure, failedAction, failureDetail } from "./doctor-apply-results.js";
import type { DoctorInstallStep } from "./doctor-install-catalog.js";
import {
  basePathApi, findUserTool, inDataDir, linkVenvCli, optionalItem, planManagedVenvInstall, run,
} from "./doctor-optional-tools.js";
import { managedNpmBinDir, managedNpmPrefixDir } from "./doctor-probe-helper.js";
import { scrubInstallerEnv } from "./doctor-proc.js";
import type { DoctorApplyAction, DoctorDeps, DoctorItem } from "./doctor-types.js";
import { downloadBufferWithPolicy } from "./doctor-video-download.js";
import { installSpec, isOlderVersion, newerThanTestedNote, upstream } from "./upstream-manifest.js";

type NpmCli = "openpencil" | "gltf-transform";
type NpmLibrary = "three" | "echarts" | "katex" | "viz" | "zxing";
export type MediaTarget = NpmCli | NpmLibrary | "earshot" | "clip-onnx" | "deepfilternet" | "rhubarb";
export interface Plan { steps: DoctorInstallStep[]; manualCommand: string }

export const hint = (target: MediaTarget): string => `with oc_doctor_apply targets: ["${target}"]`;
export const joinFor = (deps: DoctorDeps, base: string, ...parts: string[]): string =>
  basePathApi(deps.platform, base).join(base, ...parts);

export function exists(deps: DoctorDeps, candidate: string): boolean {
  try { return deps.existsSync(candidate); } catch { return false; }
}

/** Only the managed prefix is trusted: a client workspace's node_modules is never inspected. */
export function managedModule(deps: DoctorDeps, name: string): { dir: string; version: string } | undefined {
  const prefix = managedNpmPrefixDir(deps);
  // `npm -g` writes to lib/ on POSIX, so it wins over a stale local copy.
  const roots = [...(deps.platform === "win32" ? [] : [["lib", "node_modules"]]), ["node_modules"]];
  for (const root of roots) {
    const dir = joinFor(deps, prefix, ...root, ...name.split("/"));
    const manifest = joinFor(deps, dir, "package.json");
    try {
      if (!deps.existsSync(manifest)) continue;
      const parsed = JSON.parse(deps.readText(manifest) ?? "") as { version?: unknown };
      if (typeof parsed.version === "string") return { dir, version: parsed.version };
    } catch {
      // An unreadable or corrupt manifest counts as not installed.
    }
  }
  return undefined;
}

/** Classifies an installed version against the tested pin. */
export function versioned(target: MediaTarget, label: string, version: string, path: string): DoctorItem {
  const tested = upstream[target].version;
  const older = isOlderVersion(version, tested);
  const note = newerThanTestedNote(version, tested);
  return optionalItem(target, {
    fixable: older,
    ...(older ? { optionalState: "update-available" as const } : {}),
    version,
    path,
    summary: older
      ? `${label} ${version} is older than the tested ${tested}; upgrade ${hint(target)}.`
      : `${label} ${version} is installed${note ? ` (${note})` : ""}.`,
  });
}

export function pending(
  target: MediaTarget, optionalState: "not-installed" | "needs-repair" | "update-available",
  summary: string, path?: string,
): DoctorItem {
  return optionalItem(target, { fixable: true, optionalState, summary, ...(path ? { path } : {}) });
}

/** No `path`: agents must not run an unverified binary that merely shares the name. */
export function unmanagedItem(target: MediaTarget, found: string, summary: string): DoctorItem {
  return { ...pending(target, "update-available", summary), detail: `Unmanaged binary on PATH: ${found}` };
}

async function probeNpmCli(deps: DoctorDeps, target: NpmCli, label: string): Promise<DoctorItem> {
  const binary = joinFor(deps, managedNpmBinDir(deps), deps.platform === "win32" ? `${target}.cmd` : target);
  const found = managedModule(deps, (upstream[target].source as { name: string }).name);
  const hasBinary = exists(deps, binary);
  if (found && hasBinary) {
    const result = await run(deps, binary, ["--version"], 15_000, tmpdir());
    if (result?.ok) return versioned(target, label, found.version, binary);
    return optionalItem(target, {
      fixable: true, optionalState: "needs-repair", version: found.version, path: binary,
      summary: `The managed ${label} failed its --version check; repair it ${hint(target)}.`,
    });
  }
  if (found || hasBinary) {
    return pending(target, "needs-repair", `The managed ${label} install is incomplete; repair it ${hint(target)}.`);
  }
  const unmanaged = await findUserTool(deps, target);
  if (unmanaged) {
    return unmanagedItem(target, unmanaged,
      `An unmanaged ${label} is installed (version not verified); install the managed copy ${hint(target)}.`);
  }
  return pending(target, "not-installed", `Optional ${label} is not installed; install on demand ${hint(target)}.`);
}

/** A pinned, script-free install into the managed npm prefix. */
// Global: a local install into the shared prefix could prune the other managed packages.
export function planNpmGlobalInstall(deps: DoctorDeps, target: NpmCli | NpmLibrary | "clip-onnx"): Plan {
  const prefix = managedNpmPrefixDir(deps);
  const args = [
    "install", "-g", "--prefix", prefix,
    "--no-audit", "--no-fund", "--ignore-scripts", installSpec(target),
  ];
  return {
    steps: [{ file: "npm", args, timeoutMs: 600_000, cwd: tmpdir() }],
    manualCommand: `npm ${args.map((arg) => (arg === prefix ? `"${arg}"` : arg)).join(" ")}`,
  };
}

export const probeOpenPencil = (deps: DoctorDeps): Promise<DoctorItem> =>
  probeNpmCli(deps, "openpencil", "OpenPencil CLI");
export const planOpenPencilInstall = (deps: DoctorDeps): Plan => planNpmGlobalInstall(deps, "openpencil");
export const probeGltfTransform = (deps: DoctorDeps): Promise<DoctorItem> =>
  probeNpmCli(deps, "gltf-transform", "glTF Transform CLI");
export const planGltfTransformInstall = (deps: DoctorDeps): Plan => planNpmGlobalInstall(deps, "gltf-transform");

/** Libraries that projects copy out of the managed prefix, with the files they need from it. */
const LIBRARIES: Record<NpmLibrary, { label: string; use: string; files: readonly string[]; detail: string }> = {
  three: {
    label: "Three.js", use: "offline HyperFrames 3D scenes",
    // The module build imports the core build.
    files: ["build/three.module.js", "build/three.core.js"],
    detail: "Copy build/three.module.js (and the three.core.js it imports) into the project; no CDN.",
  },
  echarts: {
    label: "Apache ECharts", use: "offline charts",
    files: ["dist/echarts.min.js", "dist/echarts.esm.min.mjs"],
    detail: "Copy dist/echarts.min.js or dist/echarts.esm.min.mjs into the project; no CDN.",
  },
  katex: {
    label: "KaTeX", use: "offline math typesetting",
    files: ["dist/katex.mjs", "dist/katex.min.css", "dist/fonts"],
    detail: "Copy dist/katex.mjs, dist/katex.min.css and dist/fonts into the project; no CDN.",
  },
  viz: {
    label: "Viz.js", use: "offline Graphviz diagrams",
    files: ["dist/viz.js", "dist/viz.cjs"],
    detail: "Copy dist/viz.js (ESM) into the project, or load dist/viz.cjs from Node; no CDN.",
  },
  zxing: {
    label: "ZXing-C++ WASM", use: "offline QR and barcode reading and writing",
    files: ["dist/es/full/index.js", "dist/full/zxing_full.wasm"],
    detail: "Load dist/es/full/index.js with local dist/full/zxing_full.wasm via wasmBinary; no CDN.",
  },
};

export const findThree = (deps: DoctorDeps): { dir: string; version: string } | undefined =>
  managedModule(deps, "three");

async function probeLibrary(deps: DoctorDeps, target: NpmLibrary): Promise<DoctorItem> {
  const { label, use, files, detail } = LIBRARIES[target];
  const found = managedModule(deps, (upstream[target].source as { name: string }).name);
  if (!found) {
    return pending(target, "not-installed", `Optional ${label} is not installed; install on demand ${hint(target)} for ${use}.`);
  }
  const missing = files.filter((file) => !exists(deps, joinFor(deps, found.dir, ...file.split("/"))));
  if (missing.length > 0) {
    return pending(target, "needs-repair", `${label} lacks ${missing.join(", ")}; repair it ${hint(target)}.`, found.dir);
  }
  return { ...versioned(target, label, found.version, found.dir), detail };
}

export const probeThree = (deps: DoctorDeps): Promise<DoctorItem> => probeLibrary(deps, "three");
export const planThreeInstall = (deps: DoctorDeps): Plan => planNpmGlobalInstall(deps, "three");
export const probeECharts = (deps: DoctorDeps): Promise<DoctorItem> => probeLibrary(deps, "echarts");
export const planEChartsInstall = (deps: DoctorDeps): Plan => planNpmGlobalInstall(deps, "echarts");
export const probeKatex = (deps: DoctorDeps): Promise<DoctorItem> => probeLibrary(deps, "katex");
export const planKatexInstall = (deps: DoctorDeps): Plan => planNpmGlobalInstall(deps, "katex");
export const probeViz = (deps: DoctorDeps): Promise<DoctorItem> => probeLibrary(deps, "viz");
export const planVizInstall = (deps: DoctorDeps): Plan => planNpmGlobalInstall(deps, "viz");
export const probeZxing = (deps: DoctorDeps): Promise<DoctorItem> => probeLibrary(deps, "zxing");
export const planZxingInstall = (deps: DoctorDeps): Plan => planNpmGlobalInstall(deps, "zxing");

export const earshotVenvDir = (deps: DoctorDeps): string => inDataDir(deps, "venvs", "earshot");

function venvBinary(deps: DoctorDeps, name: string): string {
  const dir = earshotVenvDir(deps);
  return deps.platform === "win32" ? joinFor(deps, dir, "Scripts", `${name}.exe`) : joinFor(deps, dir, "bin", name);
}

export const earshotVenvPython = (deps: DoctorDeps): string => venvBinary(deps, "python");
export const earshotCliPath = (deps: DoctorDeps): string => venvBinary(deps, "earshot");

// PyPI `earshot` is an unrelated project; importing `earshot.cli` keeps it from passing.
const EARSHOT_PROBE = [
  "import numpy, scipy, soundfile, soxr, numba, earshot.cli",
  "from importlib.metadata import version",
  'print(version("earshot"))',
].join("\n");
// Wheels only for the compiled dependencies; never add the `listen` extra (PyTorch, CLAP).
const EARSHOT_PIP_ARGS = [
  "-I", "-m", "pip", "install", "--upgrade", "--only-binary=numpy,scipy,soundfile,soxr,numba,llvmlite",
];
const EARSHOT_HOSTS: ReadonlySet<string> = new Set(["github.com", "codeload.github.com"]);

// numba and llvmlite publish no wheels elsewhere (notably win32-arm64).
const WHEEL_TARGETS: ReadonlySet<string> = new Set(["linux-x64", "linux-arm64", "darwin-x64", "darwin-arm64", "win32-x64"]);

export function earshotUnsupported(deps: DoctorDeps): string | undefined {
  const platform = `${deps.platform}-${deps.arch ?? process.arch}`;
  return WHEEL_TARGETS.has(platform)
    ? undefined
    : `Earshot has no prebuilt dependency wheels for ${platform}, and oc-studio does not build them from source.`;
}

export async function probeEarshot(deps: DoctorDeps): Promise<DoctorItem> {
  // Checked before the venv: a leftover one cannot be repaired without wheels either.
  const unsupported = earshotUnsupported(deps);
  if (unsupported) {
    return optionalItem("earshot", { fixable: false, optionalState: "unavailable", summary: unsupported });
  }
  const python = earshotVenvPython(deps);
  if (!exists(deps, python)) {
    const unmanaged = await findUserTool(deps, "earshot");
    if (unmanaged) {
      return unmanagedItem("earshot", unmanaged,
        `An unmanaged earshot command is installed (not verified); install the managed copy ${hint("earshot")}.`);
    }
    return pending("earshot", "not-installed",
      `Optional Earshot procedural SFX is not installed; install on demand ${hint("earshot")}.`);
  }
  const cli = earshotCliPath(deps);
  const result = exists(deps, cli) ? await run(deps, python, ["-I", "-c", EARSHOT_PROBE], 60_000, tmpdir()) : undefined;
  if (!result?.ok) {
    return pending("earshot", "needs-repair", `The Earshot environment is incomplete; repair it ${hint("earshot")}.`);
  }
  const version = result.stdout.trim().split(/\r?\n/).at(-1)?.trim() || "unknown";
  return versioned("earshot", "Earshot", version, cli);
}

export function linkEarshot(deps: DoctorDeps): void {
  linkVenvCli(deps, earshotCliPath(deps), earshotVenvDir(deps), "earshot");
}

/** Installs the MIT base package from the pinned source archive. `asset` is overridable for tests only. */
export async function applyEarshotInstall(
  deps: DoctorDeps, signal?: AbortSignal, asset = upstream.earshot.assets.source,
): Promise<DoctorApplyAction> {
  const target = "earshot" as const;
  const active = signal ?? deps.signal;
  const aborted = (): DoctorApplyAction =>
    ({ target, status: "skipped", message: "Earshot installation aborted.", errorCode: "aborted" });
  const manual =
    `Download ${asset.url}, verify SHA-256 ${asset.sha256}, then pip install that file into a dedicated venv at ${earshotVenvDir(deps)}.`;
  if (active?.aborted) return aborted();
  const unsupported = earshotUnsupported(deps);
  if (unsupported) return failedAction(target, `No installer is available for Earshot. ${unsupported}`, "not-found");
  const tarball = join(tmpdir(), `earshot-v${upstream.earshot.version}-${randomBytes(8).toString("hex")}.tar.gz`);
  let shouldUnlink = false;
  try {
    const data = await downloadBufferWithPolicy(deps.fetchImpl, asset.url, {
      allowedHost: (host) => EARSHOT_HOSTS.has(host), maxBytes: 64 * 1024 * 1024,
      maxRedirects: 5, timeoutMs: 180_000, ...(active ? { signal: active } : {}),
    });
    if (active?.aborted) return aborted();
    if (data.byteLength !== asset.bytes) {
      throw new Error(`Earshot archive size mismatch (expected ${asset.bytes} bytes, got ${data.byteLength}).`);
    }
    const digest = createHash("sha256").update(data).digest("hex");
    if (digest !== asset.sha256.toLowerCase()) {
      throw new Error(`Earshot archive SHA-256 mismatch (expected ${asset.sha256}, got ${digest}).`);
    }
    // Armed before writing so a partial write (ENOSPC, EIO) is removed too.
    shouldUnlink = true;
    try {
      writeFileSync(tarball, data, { flag: "wx", mode: 0o600 });
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === "EEXIST") shouldUnlink = false;
      throw error;
    }
    const plan = await planManagedVenvInstall(deps, {
      dir: earshotVenvDir(deps), python: earshotVenvPython(deps), pipArgs: EARSHOT_PIP_ARGS, spec: tarball,
    });
    if (plan.steps.length === 0) {
      return failedAction(target, `Install uv or Python 3.11-3.14 first. ${manual}`, "not-found");
    }
    for (const step of plan.steps) {
      if (active?.aborted) return aborted();
      const result = await deps.exec(step.file, step.args, {
        timeoutMs: step.timeoutMs,
        env: scrubInstallerEnv(deps.env),
        ...(step.cwd ? { cwd: step.cwd } : {}),
        ...(active ? { signal: active } : {}),
      });
      if (!result.ok) {
        const code = classifyExecFailure(result);
        if (code === "aborted") return aborted();
        return failedAction(
          target, `Installer failed: ${failureDetail(result)}. Manual action: ${manual}`,
          code, [step.file, ...step.args], result.status,
        );
      }
    }
    linkEarshot(deps);
    return { target, status: "installed", message: `Installed Earshot ${upstream.earshot.version} to ${earshotCliPath(deps)}.` };
  } catch (error) {
    if (active?.aborted) return aborted();
    const detail = error instanceof Error ? error.message : String(error);
    return failedAction(target, `Earshot installation failed: ${detail} Manual action: ${manual}`, "command-failed");
  } finally {
    if (shouldUnlink) {
      try { unlinkSync(tarball); } catch { /* best effort */ }
    }
  }
}
