import { existsSync, lstatSync, mkdirSync, readFileSync, symlinkSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { autoFixableDoctorTargets } from "../src/doctor/doctor-choices.js";
import { applyDoctor } from "../src/doctor/doctor-installers.js";
import { runDoctor } from "../src/doctor/doctor-probes-env.js";
import { RETIRED_MANAGED_TOOLS, probeRetiredTools } from "../src/doctor/doctor-retired-tools.js";
import { formatDoctorReport } from "../src/doctor/doctor-tools.js";
import { DOCTOR_ALL_TARGETS, DOCTOR_TARGET_IDS } from "../src/doctor/doctor-types.js";
import type { DoctorDeps } from "../src/doctor/doctor-types.js";
import { cleanupTempDirs, makeRepoFixture } from "./doctor-fixtures.js";

afterEach(cleanupTempDirs);

function world() {
  const fx = makeRepoFixture();
  const venvs = join(fx.homeDir, ".local", "share", "oc-studio", "venvs");
  const userBin = join(fx.homeDir, ".local", "bin");
  mkdirSync(userBin, { recursive: true });
  return { ...fx, venvs, userBin };
}

function put(path: string, data = "x"): string {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, data);
  return path;
}

const present = (path: string): boolean => lstatSync(path, { throwIfNoEntry: false }) !== undefined;
const remove = (deps: DoctorDeps) => applyDoctor(deps, { confirm: true, targets: ["retired-tools"] });

describe("retired managed tools", () => {
  it("is a declared full-setup target", () => {
    expect(RETIRED_MANAGED_TOOLS).toEqual(["edge-tts", "ema-lightning"]);
    expect(DOCTOR_TARGET_IDS).toContain("retired-tools");
    expect(DOCTOR_ALL_TARGETS).toContain("retired-tools");
  });

  it("is ok and unfixable with no leftovers", () => {
    expect(probeRetiredTools(world().deps)).toMatchObject({ status: "ok", fixable: false });
  });

  it("reports leftovers by name through the report", async () => {
    const { deps, venvs } = world();
    put(join(venvs, "edge-tts", "bin", "edge-tts"));
    put(join(venvs, "ema-lightning", "bin", "python"));
    const report = await runDoctor(deps);
    const item = report.items.find((entry) => entry.target === "retired-tools");
    expect(item).toMatchObject({ status: "outdated", fixable: true });
    expect(item?.summary).toContain("edge-tts, ema-lightning");
    expect(report.outdated).toContain("retired-tools");
    expect(autoFixableDoctorTargets(report)).toContain("retired-tools");
    expect(formatDoctorReport(report)).not.toContain("environment OK");
  });

  it("removes managed venvs and their shims, then re-probes ok", async () => {
    const { deps, venvs, userBin } = world();
    symlinkSync(put(join(venvs, "edge-tts", "bin", "edge-tts")), join(userBin, "edge-tts"));
    symlinkSync(put(join(venvs, "ema-lightning", "bin", "ema")), join(userBin, "my-ema"));
    put(join(venvs, "rembg", "bin", "rembg"));
    const result = await remove(deps);
    expect(result.actions).toMatchObject([{ target: "retired-tools", status: "fixed" }]);
    expect(result.diff.fixed).toEqual(["retired-tools"]);
    expect(result.ok).toBe(true);
    for (const path of [join(venvs, "edge-tts"), join(venvs, "ema-lightning"),
      join(userBin, "edge-tts"), join(userBin, "my-ema")]) expect(present(path)).toBe(false);
    expect(existsSync(join(venvs, "rembg", "bin", "rembg"))).toBe(true);
    expect(probeRetiredTools(deps)).toMatchObject({ status: "ok", fixable: false });
    expect((await remove(deps)).actions).toMatchObject([{ status: "already_ok" }]);
  });

  it("is part of targets all", async () => {
    const { deps, venvs } = world();
    put(join(venvs, "edge-tts", "bin", "edge-tts"));
    const result = await applyDoctor(deps, { confirm: true, targets: ["all"] });
    expect(result.requested).toContain("retired-tools");
    expect(present(join(venvs, "edge-tts"))).toBe(false);
  });

  it("removes a dangling shim left by an already deleted venv", async () => {
    const { deps, venvs, userBin } = world();
    symlinkSync(join(venvs, "edge-tts", "bin", "edge-tts"), join(userBin, "edge-tts"));
    expect(probeRetiredTools(deps)).toMatchObject({ status: "outdated", fixable: true });
    await remove(deps);
    expect(present(join(userBin, "edge-tts"))).toBe(false);
  });

  it("deletes links into the venv but never user binaries or foreign links", async () => {
    const { deps, root, venvs, userBin } = world();
    const system = put(join(root, "bin", "edge-tts"), "system");
    put(join(userBin, "ema-lightning"), "mine");
    symlinkSync(system, join(userBin, "edge-tts"));
    put(join(venvs, "edge-tts", "bin", "edge-tts"));
    symlinkSync(system, join(venvs, "edge-tts", "bin", "python"));
    symlinkSync(join(venvs, "edge-tts", "bin", "python"), join(userBin, "edge-python"));
    const sibling = put(join(venvs, "edge-tts-user", "bin", "tool"));
    symlinkSync(sibling, join(userBin, "sibling"));
    await remove(deps);
    expect(readFileSync(system, "utf8")).toBe("system");
    expect(readFileSync(join(userBin, "ema-lightning"), "utf8")).toBe("mine");
    expect(present(join(userBin, "edge-python"))).toBe(false);
    for (const name of ["edge-tts", "sibling"]) expect(present(join(userBin, name))).toBe(true);
    expect(existsSync(sibling)).toBe(true);
  });

  it.each(["venv", "venvs"])("refuses a symlinked %s directory that leaves the data dir", async (level) => {
    const { deps, root, venvs, userBin } = world();
    const outside = join(root, "outside");
    const binary = put(join(outside, level === "venv" ? "" : "edge-tts", "bin", "edge-tts"));
    const link = level === "venv" ? join(venvs, "edge-tts") : venvs;
    mkdirSync(dirname(link), { recursive: true });
    symlinkSync(outside, link);
    symlinkSync(binary, join(userBin, "edge-tts"));
    expect(probeRetiredTools(deps)).toMatchObject({ status: "ok", fixable: false });
    await remove(deps);
    expect(existsSync(binary)).toBe(true);
    expect(present(join(userBin, "edge-tts"))).toBe(true);
  });
});
