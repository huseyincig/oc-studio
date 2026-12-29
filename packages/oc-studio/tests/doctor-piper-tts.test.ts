import { createHash } from "node:crypto";
import {
  existsSync, mkdirSync, readdirSync, readFileSync, statSync, truncateSync, writeFileSync,
} from "node:fs";
import { dirname, join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { planInstallTarget } from "../src/doctor/doctor-install-catalog.js";
import { applyDoctor } from "../src/doctor/doctor-installers.js";
import {
  installPiperTts, isPiperVoicesOnlyPending, PIPER_VOICES_CACHED, piperTtsBinPath, piperTtsVenvDir, piperVoicesDir,
  planPiperTtsInstall, probePiperTts,
} from "../src/doctor/doctor-piper-tts.js";
import { runDoctor } from "../src/doctor/doctor-probes-env.js";
import {
  DOCTOR_ALL_TARGETS, DOCTOR_OPTIONAL_TARGETS, DOCTOR_TARGET_IDS, doctorTargetTitle,
} from "../src/doctor/doctor-types.js";
import type { DoctorDeps, DoctorExec } from "../src/doctor/doctor-types.js";
import { shouldAutoInjectUv } from "../src/doctor/doctor-uv.js";
import { installSpec, upstream } from "../src/doctor/upstream-manifest.js";
import * as publicApi from "../src/index.js";
import { cleanupTempDirs, execFail, execResult, makeRepoFixture } from "./doctor-fixtures.js";

const PINNED_ASSETS = upstream["piper-voices"].assets;
type Assets = typeof PINNED_ASSETS;

afterEach(() => {
  upstream["piper-voices"].assets = PINNED_ASSETS;
  cleanupTempDirs();
});

const PIN = upstream["piper-tts"].version;
const SPEC = installSpec("piper-tts");
const VOICES = [
  "en_US-ljspeech-medium", "en_US-joe-medium", "de_DE-thorsten-medium", "de_DE-thorsten_emotional-medium",
  "de_DE-kerstin-medium", "fr_FR-siwis-medium", "fr_FR-gilles-medium",
];
const PIP_ARGS = ["-I", "-m", "pip", "install", "--upgrade", "--only-binary", ":all:", SPEC];

const body = (name: string): string => `voice:${name}`;
const sha = (text: string): string => createHash("sha256").update(text).digest("hex");
/** Tiny stand-ins with the pinned names and URLs, so installs can verify real digests. */
const FAKE_ASSETS = Object.fromEntries(Object.entries(PINNED_ASSETS).map(([name, asset]) => [
  name, { url: asset.url, sha256: sha(body(name)), bytes: Buffer.byteLength(body(name)) },
])) as Assets;

const nameOf = (url: string): string => {
  const file = url.slice(url.lastIndexOf("/") + 1);
  return file === "MODEL_CARD" ? Object.entries(PINNED_ASSETS).find(([, asset]) => asset.url === url)![0] : file;
};

interface World {
  deps: DoctorDeps;
  calls: Array<{ file: string; args: string[] }>;
  fetched: string[];
}

function world(options: {
  platform?: NodeJS.Platform; arch?: string; version?: string; uv?: boolean;
  respond?: (url: string) => Response;
} = {}): World {
  const fx = makeRepoFixture({ platform: options.platform ?? "linux", ...(options.arch ? { arch: options.arch } : {}) });
  const calls: World["calls"] = [];
  const fetched: string[] = [];
  const uv = join(fx.binDir, "uv");
  if (options.uv !== false) writeFileSync(uv, "#!/bin/sh\n", { mode: 0o755 });
  const norm = (value: string) => value.replace(/\\/g, "/");
  let installed = options.version;
  const exec: DoctorExec = async (file, args) => {
    calls.push({ file, args: [...args] });
    if (file === uv && args[0] === "venv") {
      create(join(args.at(-1)!, "bin", "python"));
      return execResult(file, args);
    }
    if (file.endsWith("python") && args.includes("pip")) {
      create(join(dirname(file), "piper"));
      installed = PIN;
      return execResult(file, args);
    }
    if (file.endsWith("python") && args[1] === "-c" && installed) return execResult(file, args, { stdout: `${installed}\n` });
    return execFail(file, args);
  };
  const deps: DoctorDeps = {
    ...fx.deps,
    exec,
    existsSync: (candidate) => norm(candidate).startsWith(norm(fx.root)) && existsSync(candidate),
    fetchImpl: (async (input: string | URL) => {
      const url = String(input);
      fetched.push(url);
      return options.respond ? options.respond(url) : new Response(body(nameOf(url)));
    }) as typeof fetch,
  };
  return { deps, calls, fetched };
}

function create(path: string, content = "#!/bin/sh\n"): void {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, content, { mode: 0o755 });
}

function installVenv(deps: DoctorDeps): void {
  create(join(piperTtsVenvDir(deps), "bin", "python"));
  create(piperTtsBinPath(deps));
}

/** Sparse files of the pinned size: the probe checks size only. */
function placeVoices(deps: DoctorDeps, names = Object.keys(PINNED_ASSETS)): void {
  for (const name of names) {
    const path = join(piperVoicesDir(deps), name);
    create(path, "");
    truncateSync(path, PINNED_ASSETS[name as keyof Assets].bytes);
  }
}

describe("piper-tts manifest and registration", () => {
  it("pins the PyPI package and 21 voice assets at one commit", () => {
    expect(upstream["piper-tts"]).toMatchObject({
      policy: "tested", version: "1.9.3", source: { type: "pypi", name: "piper-tts" }, spec: "piper-tts==1.9.3",
    });
    const voices = upstream["piper-voices"];
    expect(voices).toMatchObject({ policy: "exact", version: "b35e8d70c72a6e090b48d2886a80bce91d8a9593" });
    expect(Object.keys(voices.assets).sort()).toEqual(
      VOICES.flatMap((voice) => [`${voice}.MODEL_CARD`, `${voice}.onnx`, `${voice}.onnx.json`]).sort(),
    );
    const base = `https://huggingface.co/rhasspy/piper-voices/resolve/${voices.version}/`;
    for (const [name, asset] of Object.entries(voices.assets)) {
      expect(asset.url.startsWith(base), name).toBe(true);
      expect(asset.url.endsWith(name.endsWith(".MODEL_CARD") ? "/MODEL_CARD" : `/${name}`), name).toBe(true);
      expect(asset.sha256, name).toMatch(/^[0-9a-f]{64}$/);
    }
    const total = Object.values(voices.assets).reduce((sum, asset) => sum + asset.bytes, 0);
    expect(Math.round(total / 1_000_000)).toBe(456);
  });

  it("is an optional target that belongs to all", () => {
    expect(DOCTOR_TARGET_IDS.indexOf("piper-tts")).toBe(DOCTOR_TARGET_IDS.indexOf("seslen-tts") + 1);
    expect(DOCTOR_OPTIONAL_TARGETS).toEqual(["uv", "tesseract", "seslen-tts", "piper-tts", "cmudict", "antv-infographic",
      "openpencil", "three", "gltf-transform", "earshot",
      "echarts", "katex", "viz", "clip-onnx", "deepfilternet", "rhubarb", "zxing",
    ]);
    expect(DOCTOR_ALL_TARGETS).toContain("piper-tts");
    expect(doctorTargetTitle("piper-tts")).toBe("Piper TTS offline English/German/French voiceover (optional)");
  });

  it("removes edge-tts from targets, the manifest and the public API", () => {
    expect(DOCTOR_TARGET_IDS).not.toContain("edge-tts");
    expect(DOCTOR_OPTIONAL_TARGETS).not.toContain("edge-tts");
    expect(Object.keys(upstream)).not.toContain("edge-tts");
    for (const name of ["edgeTtsVenvDir", "installEdgeTts", "planEdgeTtsInstall", "probeEdgeTts"]) {
      expect(publicApi).not.toHaveProperty(name);
    }
  });
});

describe("piper-tts probe", () => {
  it("reports a missing install as optional and installable", async () => {
    const { deps } = world();
    const item = await probePiperTts(deps);
    expect(item).toMatchObject({ id: "piper-tts", status: "ok", fixable: true, optionalState: "not-installed" });
    const report = await runDoctor(deps, { scope: "project" });
    expect(report.items.find((entry) => entry.target === "piper-tts")).toMatchObject({ fixable: true });
    expect(report.items.map((entry) => entry.id)).not.toContain("edge-tts");
    expect(report.missing).not.toContain("piper-tts");
  });

  it("reports an incomplete venv as needing repair", async () => {
    const { deps } = world();
    create(join(piperTtsVenvDir(deps), "bin", "python"));
    expect(await probePiperTts(deps)).toMatchObject({ fixable: true, optionalState: "needs-repair" });
  });

  it.each([
    ["a missing voice file", (deps: DoctorDeps) => placeVoices(deps, Object.keys(PINNED_ASSETS).slice(1))],
    ["a truncated voice file", (deps: DoctorDeps) => {
      placeVoices(deps);
      truncateSync(join(piperVoicesDir(deps), "fr_FR-gilles-medium.onnx"), 10);
    }],
  ])("needs repair with %s", async (_name, prepare) => {
    const { deps } = world({ version: PIN });
    installVenv(deps);
    prepare(deps);
    const item = await probePiperTts(deps);
    expect(item).toMatchObject({ fixable: true, optionalState: "needs-repair", version: PIN });
    expect(isPiperVoicesOnlyPending(item)).toBe(true);
  });

  it("offers an update for an older package", async () => {
    const { deps } = world({ version: "1.0.0" });
    installVenv(deps);
    placeVoices(deps);
    const item = await probePiperTts(deps);
    expect(item).toMatchObject({ fixable: true, optionalState: "update-available", version: "1.0.0" });
    expect(item.summary).toContain(PIN);
    expect(isPiperVoicesOnlyPending(item)).toBe(false);
  });

  it("exposes the CLI path and voices directory when complete", async () => {
    const { deps } = world({ version: PIN });
    installVenv(deps);
    placeVoices(deps);
    const item = await probePiperTts(deps);
    expect(item).toMatchObject({ fixable: false, path: piperTtsBinPath(deps), version: PIN, detail: PIPER_VOICES_CACHED });
    expect(item.optionalState).toBeUndefined();
    expect(item.summary).toContain(piperVoicesDir(deps));
    expect(item.summary).toContain("--model");
  });

  it.each([
    ["no venv", () => {}],
    ["a leftover incomplete venv", (deps: DoctorDeps) => create(join(piperTtsVenvDir(deps), "Scripts", "python.exe"))],
  ])("does not attempt a source build on win32 arm64 with %s", async (_name, prepare) => {
    const { deps, calls, fetched } = world({ platform: "win32", arch: "arm64" });
    prepare(deps);
    const item = await probePiperTts(deps);
    expect(item).toMatchObject({ status: "ok", fixable: false, optionalState: "unavailable" });
    expect(item.summary).toMatch(/no prebuilt wheel/i);
    expect((await planPiperTtsInstall(deps)).steps).toEqual([]);
    expect(await installPiperTts(deps)).toMatchObject({ status: "failed", errorCode: "not-found" });
    const result = await applyDoctor(deps, { confirm: true, targets: ["piper-tts"] });
    expect(result.actions[0]).toMatchObject({ target: "piper-tts", status: "already_ok" });
    expect(result.actions[0]!.message).toMatch(/no prebuilt wheel/i);
    expect(calls.some((call) => call.args.includes("pip"))).toBe(false);
    expect(fetched).toEqual([]);
  });
});

describe("piper-tts install", () => {
  it("plans a managed venv with wheels only", async () => {
    const { deps } = world();
    const plan = await planInstallTarget("piper-tts", deps);
    expect(plan.kind).toBe("command");
    expect(plan.steps.map((step) => step.args)).toEqual([
      ["venv", "--no-config", "--allow-existing", "--seed", "--python", "3.12", piperTtsVenvDir(deps)],
      PIP_ARGS,
    ]);
    expect(plan.manualCommand).toContain("--only-binary :all:");
  });

  it("installs the package and all 21 voices atomically, then skips valid files", async () => {
    const { deps, calls, fetched } = world();
    expect(await installPiperTts(deps, undefined, FAKE_ASSETS)).toMatchObject({ status: "installed" });
    expect(calls.map((call) => call.args)).toContainEqual(PIP_ARGS);
    expect(fetched).toHaveLength(21);
    expect(readdirSync(piperVoicesDir(deps)).sort()).toEqual(Object.keys(FAKE_ASSETS).sort());
    for (const name of Object.keys(FAKE_ASSETS)) {
      expect(readFileSync(join(piperVoicesDir(deps), name), "utf8")).toBe(body(name));
    }

    calls.length = 0;
    fetched.length = 0;
    expect(await installPiperTts(deps, undefined, FAKE_ASSETS)).toMatchObject({ status: "already_ok" });
    expect(fetched).toEqual([]);
    expect(calls.some((call) => call.args.includes("pip"))).toBe(false);

    // Same size, wrong content: the digest decides.
    const target = join(piperVoicesDir(deps), "en_US-joe-medium.onnx");
    writeFileSync(target, "x".repeat(statSync(target).size));
    expect(await installPiperTts(deps, undefined, FAKE_ASSETS)).toMatchObject({ status: "installed" });
    expect(fetched).toEqual([FAKE_ASSETS["en_US-joe-medium.onnx"].url]);
  });

  it("rejects a bad SHA-256 and leaves nothing behind", async () => {
    const { deps } = world({ respond: (url) => new Response("x".repeat(body(nameOf(url)).length)) });
    const action = await installPiperTts(deps, undefined, FAKE_ASSETS);
    expect(action).toMatchObject({ target: "piper-tts", status: "failed" });
    expect(action.message).toContain("SHA-256");
    expect(readdirSync(piperVoicesDir(deps))).toEqual([]);
  });

  it("rejects an oversized download", async () => {
    const { deps } = world({ respond: () => new Response("x".repeat(4096)) });
    const action = await installPiperTts(deps, undefined, FAKE_ASSETS);
    expect(action).toMatchObject({ status: "failed" });
    expect(action.message).toMatch(/limit/);
    expect(readdirSync(piperVoicesDir(deps))).toEqual([]);
  });

  it("refuses a redirect to a host outside Hugging Face", async () => {
    const { deps, fetched } = world({
      respond: () => new Response(null, { status: 302, headers: { location: "https://evil.example.com/a" } }),
    });
    const action = await installPiperTts(deps, undefined, FAKE_ASSETS);
    expect(action).toMatchObject({ status: "failed" });
    expect(action.message).toContain("evil.example.com");
    expect(fetched).toHaveLength(1);
  });

  it("goes through applyDoctor and re-probes clean", async () => {
    const { deps } = world();
    upstream["piper-voices"].assets = FAKE_ASSETS;
    const result = await applyDoctor(deps, { confirm: true, targets: ["piper-tts"] });
    expect(result.actions).toMatchObject([{ target: "piper-tts", status: "installed" }]);
    expect(result.after.items.find((item) => item.target === "piper-tts")).toMatchObject({
      fixable: false, version: PIN, path: piperTtsBinPath(deps),
    });
    expect(result.diff.fixed).toContain("piper-tts");
    expect(result.ok).toBe(true);
  });

  it("verifies digests on an explicit apply and repairs same-size corruption", async () => {
    const { deps, fetched } = world({ version: PIN, uv: false });
    upstream["piper-voices"].assets = FAKE_ASSETS;
    installVenv(deps);
    expect(await installPiperTts(deps)).toMatchObject({ status: "installed" });
    const apply = () => applyDoctor(deps, { confirm: true, targets: ["piper-tts"] });
    expect((await apply()).actions).toMatchObject([{ target: "piper-tts", status: "already_ok" }]);

    const target = join(piperVoicesDir(deps), "de_DE-kerstin-medium.onnx");
    writeFileSync(target, "x".repeat(statSync(target).size));
    fetched.length = 0;
    expect((await probePiperTts(deps)).fixable).toBe(false);
    const result = await apply();
    expect(result.actions).toMatchObject([{ target: "piper-tts", status: "installed" }]);
    expect(fetched).toEqual([FAKE_ASSETS["de_DE-kerstin-medium.onnx"].url]);
    expect(readFileSync(target, "utf8")).toBe(body("de_DE-kerstin-medium.onnx"));
    expect(result.ok).toBe(true);
  });

  it("does not add uv when only voice downloads are pending", async () => {
    const { deps } = world({ version: PIN, uv: false });
    const inject = async (): Promise<boolean> => {
      const report = await runDoctor(deps, { scope: "project" });
      return shouldAutoInjectUv(new Set(["piper-tts"]), report, new Set(["piper-tts"]));
    };
    expect(await inject()).toBe(true);
    installVenv(deps);
    expect(await inject()).toBe(false);
  });
});
