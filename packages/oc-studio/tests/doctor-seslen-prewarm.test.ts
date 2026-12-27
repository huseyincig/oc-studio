import { mkdirSync, readlinkSync, unlinkSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { applyDoctor } from "../src/doctor/doctor-installers.js";
import { SESLEN_VOICE_FILES } from "../src/doctor/doctor-seslen-cache.js";
import { planSeslenTtsPrewarm, seslenTtsCliPath, seslenTtsVenvPython } from "../src/doctor/doctor-seslen-tts.js";
import type { DoctorDeps } from "../src/doctor/doctor-types.js";
import { upstream } from "../src/doctor/upstream-manifest.js";
import { cleanupTempDirs, execFail, execResult, makeRepoFixture } from "./doctor-fixtures.js";

const PIN = upstream["seslen-tts"].version;
const SHA = "0123456789abcdef".repeat(3).slice(0, 40);
const REPO_DIR = "models--seslen-tr--seslen-tts";

afterEach(cleanupTempDirs);

describe.skipIf(process.platform === "win32")("seslen-tts pre-warm apply", () => {
  function create(path: string): void {
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(path, "#!/bin/sh\n", { mode: 0o755 });
  }

  function fixture(options: { installed: boolean; cached?: boolean; prewarmFails?: boolean }) {
    const fx = makeRepoFixture();
    const python = seslenTtsVenvPython(fx.deps);
    const cli = seslenTtsCliPath(fx.deps);
    const warm = (): void => {
      const snapshot = join(fx.homeDir, ".cache", "huggingface", "hub", REPO_DIR, "snapshots", SHA);
      for (const name of SESLEN_VOICE_FILES) create(join(snapshot, name));
    };
    if (options.installed) for (const path of [python, cli]) create(path);
    if (options.cached) warm();
    const installs: string[] = [];
    const deps: DoctorDeps = {
      ...fx.deps,
      existsSync: (candidate) => candidate.startsWith(fx.root) && fx.deps.existsSync(candidate),
      exec: async (file, args) => {
        if (args[0] === "venv") {
          installs.push("venv");
          create(python);
          return execResult(file, args);
        }
        if (file !== python) return execFail(file, args);
        if (args.includes("pip")) {
          installs.push("pip");
          create(cli);
          return execResult(file, args);
        }
        if (args.at(-1)!.includes("model_klasoru")) {
          installs.push("prewarm");
          if (options.prewarmFails) return execFail(file, args, "network is unreachable");
          warm();
          return execResult(file, args);
        }
        return execResult(file, args, { stdout: `${PIN}\n` });
      },
    };
    create(join(fx.binDir, "uv"));
    return { fx, deps, installs, cli };
  }

  const apply = (deps: DoctorDeps) => applyDoctor(deps, { confirm: true, targets: ["seslen-tts"] });

  it("runs nothing when installed and cached", async () => {
    const { deps, installs } = fixture({ installed: true, cached: true });
    expect((await apply(deps)).actions).toMatchObject([{ target: "seslen-tts", status: "already_ok" }]);
    expect(installs).toEqual([]);
  });

  it("only pre-warms an installed venv, without adding uv", async () => {
    const { fx, deps, installs } = fixture({ installed: true });
    unlinkSync(join(fx.binDir, "uv"));
    const result = await apply(deps);
    expect(result.requested).toEqual(["seslen-tts"]);
    expect(result.actions).toMatchObject([{ target: "seslen-tts", status: "installed" }]);
    expect(result.actions[0]!.message).toContain("voice weights");
    expect(installs).toEqual(["prewarm"]);
    expect(result.diff.fixed).toEqual(["seslen-tts"]);
    expect(result.ok).toBe(true);
  });

  it("creates the venv, installs, then pre-warms on a fresh install", async () => {
    const { deps, installs } = fixture({ installed: false });
    expect((await apply(deps)).ok).toBe(true);
    expect(installs).toEqual(["venv", "pip", "prewarm"]);
  });

  it("keeps the CLI linked and stays honest when the download fails", async () => {
    const { fx, deps, cli } = fixture({ installed: false, prewarmFails: true });
    const result = await apply(deps);
    expect(result.ok).toBe(false);
    expect(result.diff.remaining).toEqual(["seslen-tts"]);
    expect(result.actions).toMatchObject([{ target: "seslen-tts", status: "failed" }]);
    expect(result.actions[0]!.message).toContain("first synthesis");
    expect(result.actions[0]!.message).toContain(`Manual command: ${planSeslenTtsPrewarm(deps).manualCommand}`);
    expect(readlinkSync(join(fx.homeDir, ".local", "bin", "seslen-tts"))).toBe(cli);
  });
});
