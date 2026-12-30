import { createHash } from "node:crypto";
import {
  existsSync, lstatSync, mkdirSync, readFileSync, readdirSync, rmSync, symlinkSync, writeFileSync,
} from "node:fs";
import { dirname, join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { planInstallTarget } from "../src/doctor/doctor-install-catalog.js";
import { applyDoctor } from "../src/doctor/doctor-installers.js";
import {
  applyOpenPencilSkillsInstall, openPencilSkillInstallDir, probeOpenPencilSkills,
} from "../src/doctor/doctor-openpencil-skills.js";
import type { DoctorDeps } from "../src/doctor/doctor-types.js";
import { upstream } from "../src/doctor/upstream-manifest.js";
import { cleanupTempDirs, makeRepoFixture } from "./doctor-fixtures.js";

const FILES = [
  "LICENSE.txt", "SKILL.md", "references/cli.md", "references/design-authoring.md",
  "references/mcp-setup.md", "references/scripting.md",
] as const;
const RECEIPT = ".oc-studio-managed.json";
const body = (name: string) => Buffer.from(`upstream:${name}`);
const sha = (data: string | Buffer) => createHash("sha256").update(data).digest("hex");

const restores: Array<() => void> = [];
afterEach(() => {
  for (const restore of restores.splice(0)) restore();
  cleanupTempDirs();
});

function world(respond?: (url: string) => Response) {
  for (const name of FILES) {
    const asset = upstream["openpencil-skills"].assets[name];
    const before = { ...asset };
    restores.push(() => Object.assign(asset, before));
    Object.assign(asset, { sha256: sha(body(name)), bytes: body(name).length });
  }
  const urls: string[] = [];
  let reloads = 0;
  const fx = makeRepoFixture({
    fetchImpl: (async (input: RequestInfo | URL) => {
      urls.push(String(input));
      const url = String(input);
      return respond ? respond(url) : new Response(body(FILES.find((name) => url.endsWith(`/open-pencil/${name}`))!));
    }) as typeof fetch,
    reloadSkill: () => { reloads += 1; },
  });
  const dir = openPencilSkillInstallDir(fx.deps);
  return { deps: fx.deps as DoctorDeps, homeDir: fx.homeDir, workspaceDir: fx.workspaceDir, dir, urls, reloads: () => reloads };
}

function put(path: string, content: string | Buffer): void {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, content);
}
const putCopy = (dir: string, files: readonly string[] = FILES, prefix = "custom:") => {
  for (const name of files) put(join(dir, name), `${prefix}${name}`);
};
const putOldRelease = (dir: string) => {
  putCopy(dir, FILES, "old:");
  const files = Object.fromEntries(FILES.map((name) => [name, sha(`old:${name}`)]));
  put(join(dir, RECEIPT), JSON.stringify({ component: "openpencil-skills", version: "0.0.1", files }));
};

describe("openpencil-skills manifest", () => {
  it("pins six files to the tested OpenPencil release", () => {
    const { version, assets, policy } = upstream["openpencil-skills"];
    expect(policy).toBe("exact");
    expect(version).toBe(upstream.openpencil.version);
    expect(Object.keys(assets).sort()).toEqual([...FILES].sort());
    for (const [name, asset] of Object.entries(assets)) {
      expect(asset.url).toBe(
        `https://raw.githubusercontent.com/open-pencil/open-pencil/v${version}/skills/open-pencil/${name}`,
      );
    }
  });
});

describe("openpencil-skills install", () => {
  it("reports missing, installs atomically with a receipt, reloads and is idempotent", async () => {
    const { deps, homeDir, dir, urls, reloads } = world();
    expect(dir).toBe(join(homeDir, ".config", "opencode", "skills", "open-pencil"));
    expect(await probeOpenPencilSkills(deps)).toMatchObject({ status: "missing", fixable: true });
    expect(await applyOpenPencilSkillsInstall(deps)).toMatchObject({ target: "openpencil-skills", status: "installed" });
    for (const name of FILES) expect(readFileSync(join(dir, name))).toEqual(body(name));
    expect(existsSync(join(dir, RECEIPT))).toBe(true);
    expect(readdirSync(dirname(dir))).toEqual(["open-pencil"]);
    expect(urls).toHaveLength(6);
    expect(reloads()).toBe(1);
    expect(await probeOpenPencilSkills(deps)).toMatchObject({ status: "ok", fixable: false });
    expect(await applyOpenPencilSkillsInstall(deps)).toMatchObject({ status: "already_ok" });
    expect(urls).toHaveLength(6);
  });

  it("records each installed file's digest in the receipt", async () => {
    const { deps, dir } = world();
    await applyOpenPencilSkillsInstall(deps);
    expect(JSON.parse(readFileSync(join(dir, RECEIPT), "utf8")).files)
      .toEqual(Object.fromEntries(FILES.map((name) => [name, sha(body(name))])));
  });

  it.each<[string, (path: string) => void]>([
    ["a missing", (path) => rmSync(path)],
    ["an empty", (path) => writeFileSync(path, "")],
  ])("repairs %s managed file", async (_label, corrupt) => {
    const { deps, dir } = world();
    await applyOpenPencilSkillsInstall(deps);
    corrupt(join(dir, "references", "cli.md"));
    expect(await probeOpenPencilSkills(deps)).toMatchObject({ status: "error", fixable: true });
    expect(await applyOpenPencilSkillsInstall(deps)).toMatchObject({ status: "installed" });
    expect(readFileSync(join(dir, "references", "cli.md"))).toEqual(body("references/cli.md"));
  });

  it("repairs a broken receipt over otherwise pristine files", async () => {
    const { deps, dir } = world();
    await applyOpenPencilSkillsInstall(deps);
    writeFileSync(join(dir, RECEIPT), "{broken");
    expect(await probeOpenPencilSkills(deps)).toMatchObject({ status: "error", fixable: true });
    expect(await applyOpenPencilSkillsInstall(deps)).toMatchObject({ status: "installed" });
  });

  it("reports an untouched managed copy of another release as outdated", async () => {
    const { deps, dir } = world();
    putOldRelease(dir);
    expect(await probeOpenPencilSkills(deps)).toMatchObject({ status: "outdated", fixable: true });
    expect(await applyOpenPencilSkillsInstall(deps)).toMatchObject({ status: "installed" });
    expect(readFileSync(join(dir, "SKILL.md"))).toEqual(body("SKILL.md"));
  });

  it.each<[string, (dir: string) => string, boolean]>([
    ["an edited file at the same version", (dir) => join(dir, "SKILL.md"), false],
    ["an added file across a version bump", (dir) => join(dir, "references", "my-notes.md"), true],
    ["an added folder across a version bump", (dir) => join(dir, "mine", "notes.md"), true],
    ["an edited file beside a missing one", (dir) => {
      rmSync(join(dir, "references", "cli.md"));
      return join(dir, "SKILL.md");
    }, false],
    ["an edited file under a broken receipt", (dir) => {
      writeFileSync(join(dir, RECEIPT), "{broken");
      return join(dir, "SKILL.md");
    }, false],
  ])("preserves %s", async (_label, change, oldRelease) => {
    const { deps, dir, urls } = world();
    if (oldRelease) putOldRelease(dir);
    else await applyOpenPencilSkillsInstall(deps);
    const downloaded = urls.length;
    const mine = change(dir);
    put(mine, "my own words");
    const probe = await probeOpenPencilSkills(deps);
    expect(probe).toMatchObject({ status: "warning", fixable: false });
    expect(probe.summary).toMatch(/move .*aside/i);
    expect(await applyOpenPencilSkillsInstall(deps))
      .toMatchObject({ status: "failed", message: expect.stringMatching(/your changes/) });
    expect(readFileSync(mine, "utf8")).toBe("my own words");
    expect(urls).toHaveLength(downloaded);
  });

  it("keeps an edit made while the new release was downloading", async () => {
    let edit: (() => void) | undefined;
    const { deps, dir } = world((url) => {
      edit?.();
      return new Response(body(FILES.find((name) => url.endsWith(`/open-pencil/${name}`))!));
    });
    putOldRelease(dir);
    edit = () => writeFileSync(join(dir, "SKILL.md"), "my own words");
    expect(await applyOpenPencilSkillsInstall(deps)).toMatchObject({ status: "failed" });
    expect(readFileSync(join(dir, "SKILL.md"), "utf8")).toBe("my own words");
    expect(readdirSync(dirname(dir))).toEqual(["open-pencil"]);
  });

  it("leaves a complete user-owned override alone", async () => {
    const { deps, dir, urls } = world();
    putCopy(dir);
    expect(await probeOpenPencilSkills(deps)).toMatchObject({ status: "ok", fixable: false });
    expect(await applyOpenPencilSkillsInstall(deps)).toMatchObject({ status: "already_ok" });
    expect(readFileSync(join(dir, "SKILL.md"), "utf8")).toBe("custom:SKILL.md");
    expect(urls).toEqual([]);
  });

  it("never overwrites an incomplete user-owned copy", async () => {
    const { deps, dir, urls } = world();
    putCopy(dir, ["SKILL.md"]);
    expect(await probeOpenPencilSkills(deps)).toMatchObject({ status: "warning", fixable: false });
    expect(await applyOpenPencilSkillsInstall(deps)).toMatchObject({ status: "failed" });
    expect(readFileSync(join(dir, "SKILL.md"), "utf8")).toBe("custom:SKILL.md");
    expect(urls).toEqual([]);
  });

  it("never overwrites a folder holding user files without a SKILL.md", async () => {
    const { deps, dir } = world();
    put(join(dir, "notes.md"), "mine");
    expect(await probeOpenPencilSkills(deps)).toMatchObject({ fixable: false });
    expect(await applyOpenPencilSkillsInstall(deps)).toMatchObject({ status: "failed" });
    expect(readFileSync(join(dir, "notes.md"), "utf8")).toBe("mine");
  });

  it("accepts a healthy workspace copy without installing", async () => {
    const { deps, workspaceDir } = world();
    putCopy(join(workspaceDir, ".opencode", "skills", "open-pencil"));
    expect(await probeOpenPencilSkills(deps)).toMatchObject({ status: "ok", fixable: false });
  });

  it("warns about an incomplete workspace override it cannot repair", async () => {
    const { deps, workspaceDir } = world();
    putCopy(join(workspaceDir, ".opencode", "skills", "open-pencil"), ["SKILL.md"]);
    expect(await probeOpenPencilSkills(deps)).toMatchObject({ status: "warning", fixable: false });
  });

  it.each(["destination", "skills root"])("refuses a symlinked %s", async (which) => {
    const { deps, homeDir, dir, urls } = world();
    const outside = join(homeDir, "outside");
    mkdirSync(outside, { recursive: true });
    const link = which === "destination" ? dir : dirname(dir);
    mkdirSync(dirname(link), { recursive: true });
    symlinkSync(outside, link);
    expect(await applyOpenPencilSkillsInstall(deps)).toMatchObject({ status: "failed" });
    expect(lstatSync(link).isSymbolicLink()).toBe(true);
    expect(readdirSync(outside)).toEqual([]);
    expect(urls).toEqual([]);
  });

  it.each<[string, () => Response, RegExp]>([
    ["a digest mismatch", () => new Response("tampered"), /mismatch/],
    ["a foreign redirect", () => new Response(null, { status: 302, headers: { location: "https://evil.example/x" } }),
      /host is not allowed/],
    ["a GitHub release host", () => new Response(null, { status: 302, headers: { location: "https://github.com/x" } }),
      /host is not allowed/],
  ])("rejects %s and writes nothing", async (_label, respond, message) => {
    const { deps, dir, reloads } = world(respond);
    expect(await applyOpenPencilSkillsInstall(deps))
      .toMatchObject({ status: "failed", message: expect.stringMatching(message) });
    expect(existsSync(dir)).toBe(false);
    expect(reloads()).toBe(0);
  });

  it("skips when cancelled", async () => {
    const controller = new AbortController();
    const { deps, dir } = world(() => { controller.abort(); return new Response("x"); });
    expect(await applyOpenPencilSkillsInstall(deps, controller.signal))
      .toMatchObject({ status: "skipped", errorCode: "aborted" });
    expect(existsSync(dir)).toBe(false);
  });

  it("plans internally and installs through applyDoctor", async () => {
    const { deps } = world();
    const plan = await planInstallTarget("openpencil-skills", deps);
    expect(plan).toMatchObject({ kind: "internal", steps: [] });
    expect(plan.manualCommand).toContain("skills/open-pencil");
    const result = await applyDoctor(deps, { confirm: true, targets: ["openpencil-skills"] });
    expect(result.actions).toMatchObject([{ target: "openpencil-skills", status: "installed" }]);
    expect(result.diff.fixed).toEqual(["openpencil-skills"]);
  });
});
