import { createHash } from "node:crypto";
import { mkdirSync, writeFileSync } from "node:fs";
import { basename, dirname, join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { applyDoctor } from "../src/doctor/doctor-installers.js";
import { earshotCliPath, earshotVenvPython } from "../src/doctor/doctor-media-extensions.js";
import { managedNpmBinDir, managedNpmPrefixDir } from "../src/doctor/doctor-probe-helper.js";
import type { DoctorDeps, DoctorExec } from "../src/doctor/doctor-types.js";
import { upstream } from "../src/doctor/upstream-manifest.js";
import { cleanupTempDirs, execFail, execResult, makeRepoFixture } from "./doctor-fixtures.js";

const source = upstream.earshot.assets.source;
const pinned = { ...source };

afterEach(() => {
  Object.assign(source, pinned);
  cleanupTempDirs();
});

function put(path: string, content = ""): void {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, content, { mode: 0o755 });
}

/** A fixture whose fake installers leave the files the probes look for. */
function world(install: (args: string[], deps: DoctorDeps) => void) {
  const calls: string[][] = [];
  let deps!: DoctorDeps;
  const exec: DoctorExec = async (file, args) => {
    calls.push([file, ...args]);
    const name = basename(file);
    if (args.includes("install") || args[0] === "venv") {
      install(args, deps);
      return execResult(file, args);
    }
    if (name === "node") return execResult(file, args, { stdout: "v24.0.0" });
    if (name === "uv") return execResult(file, args, { stdout: `uv ${upstream.uv.version}` });
    if (args[0] === "-I") return execResult(file, args, { stdout: upstream.earshot.version });
    if (name === "openpencil") return execResult(file, args, { stdout: upstream.openpencil.version });
    return execFail(file, args);
  };
  const fx = makeRepoFixture({ exec });
  deps = fx.deps;
  for (const name of ["node", "uv"]) put(join(fx.binDir, name));
  return { deps, calls };
}

async function installsOnce(deps: DoctorDeps, calls: string[][], target: "openpencil" | "earshot") {
  const first = await applyDoctor(deps, { confirm: true, targets: [target] });
  expect(first.actions).toMatchObject([{ target, status: "installed" }]);
  expect(first.diff.fixed).toEqual([target]);
  expect(first.diff.remaining).toEqual([]);
  expect(first.ok).toBe(true);
  const installs = () => calls.filter((call) => call.includes("install")).length;
  const done = installs();
  const second = await applyDoctor(deps, { confirm: true, targets: [target] });
  expect(second.actions).toMatchObject([{ target, status: "already_ok" }]);
  expect(installs()).toBe(done);
}

describe("media extension apply dispatch", () => {
  it("installs openpencil through applyDoctor, once", async () => {
    const { deps, calls } = world((_args, current) => {
      put(join(managedNpmBinDir(current), "openpencil"));
      put(
        join(managedNpmPrefixDir(current), "lib", "node_modules", "@open-pencil", "cli", "package.json"),
        JSON.stringify({ version: upstream.openpencil.version }),
      );
    });
    await installsOnce(deps, calls, "openpencil");
  });

  it("installs earshot through applyDoctor, once", async () => {
    const body = "verified-source-tarball";
    Object.assign(source, { sha256: createHash("sha256").update(body).digest("hex"), bytes: body.length });
    const { deps, calls } = world((args, current) => {
      if (args[0] === "venv") return;
      put(earshotVenvPython(current));
      put(earshotCliPath(current));
    });
    await installsOnce({ ...deps, arch: "x64", fetchImpl: (async () => new Response(body)) as typeof fetch }, calls, "earshot");
  });
});
