import { mkdirSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { dirname, join, win32 } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { applyDoctor } from "../src/doctor/doctor-installers.js";
import { probeHyperframesSkills } from "../src/doctor/doctor-hyperframes-skills.js";
import { planMakeMyClipSkillsInstall } from "../src/doctor/doctor-video-install.js";
import { probeMakeMyClipSkills } from "../src/doctor/doctor-video-tools.js";
import { cleanupTempDirs, execFail, execResult, makeRepoFixture } from "./doctor-fixtures.js";

afterEach(cleanupTempDirs);

const SKILL_FILES: Record<string, string[]> = {
  hyperframes: ["SKILL.md", "references/look.md", "references/film.md", "references/motion.md", "references/review.md"],
  "hyperframes-cli": ["SKILL.md"],
  "hyperframes-registry": ["SKILL.md"],
  "media-use": ["SKILL.md", "references/grading.md", "references/media-treatment-recipes.md", "references/mixing.md"],
  editor: ["SKILL.md", "references/effects.md", "references/captions.md", "references/presets.md", "references/delivery.md"],
  slideshow: ["SKILL.md", "references/standalone-harness.md"],
};
const HF = ["hyperframes", "hyperframes-cli", "hyperframes-registry", "media-use", "slideshow"];

function install(root: string, ...names: string[]): void {
  for (const name of names) {
    for (const file of SKILL_FILES[name]!) {
      mkdirSync(dirname(join(root, name, file)), { recursive: true });
      writeFileSync(join(root, name, file), `# ${name}\n`);
    }
  }
}

function fixture() {
  const fx = makeRepoFixture();
  return {
    ...fx,
    agents: join(fx.homeDir, ".agents", "skills"),
    config: join(fx.homeDir, ".config", "opencode", "skills"),
    workspace: join(fx.workspaceDir, ".opencode", "skills"),
  };
}

describe("upstream skill readiness", () => {
  it("accepts complete skills without Pro skills and reports the hyperframes root", async () => {
    const fx = fixture();
    install(fx.agents, ...HF, "editor");
    const hyperframes = await probeHyperframesSkills(fx.deps);
    expect(hyperframes).toMatchObject({ status: "ok", fixable: false, path: join(fx.agents, "hyperframes") });
    expect(hyperframes.detail).not.toMatch(/style-sampling|reverse-any-video/);
    expect(await probeMakeMyClipSkills(fx.deps)).toMatchObject({ status: "ok", path: join(fx.agents, "editor", "SKILL.md") });
  });

  it("never inspects installed Pro skills", async () => {
    const fx = fixture();
    install(fx.agents, ...HF);
    mkdirSync(join(fx.agents, "style-sampling"), { recursive: true });
    mkdirSync(join(fx.agents, "reverse-any-video"), { recursive: true });
    expect((await probeHyperframesSkills(fx.deps)).status).toBe("ok");
  });

  it("warns for empty skill directories", async () => {
    const fx = fixture();
    for (const name of [...HF, "editor"]) mkdirSync(join(fx.agents, name), { recursive: true });
    expect(await probeHyperframesSkills(fx.deps)).toMatchObject({ status: "warning", fixable: true });
    const editor = await probeMakeMyClipSkills(fx.deps);
    expect(editor).toMatchObject({ status: "warning", fixable: true });
    expect(editor.summary).toContain(join(fx.agents, "editor", "SKILL.md"));
  });

  it("warns for a 0-byte SKILL.md", async () => {
    const fx = fixture();
    install(fx.agents, ...HF, "editor");
    writeFileSync(join(fx.agents, "hyperframes-cli", "SKILL.md"), "");
    writeFileSync(join(fx.agents, "editor", "SKILL.md"), "");
    const hyperframes = await probeHyperframesSkills(fx.deps);
    expect(hyperframes.status).toBe("warning");
    expect(hyperframes.summary).toContain(join(fx.agents, "hyperframes-cli", "SKILL.md"));
    expect((await probeMakeMyClipSkills(fx.deps)).status).toBe("warning");
  });

  it.each([
    ["hyperframes", "references/look.md"],
    ["media-use", "references/grading.md"],
    ["editor", "references/captions.md"],
    ["slideshow", "references/standalone-harness.md"],
  ])("cites the missing %s %s", async (name, reference) => {
    const fx = fixture();
    install(fx.agents, ...HF, "editor");
    rmSync(join(fx.agents, name, reference));
    const item = name === "editor" ? await probeMakeMyClipSkills(fx.deps) : await probeHyperframesSkills(fx.deps);
    expect(item).toMatchObject({ status: "warning", fixable: true });
    expect(item.summary).toContain(join(fx.agents, name, reference));
  });

  it("warns on a dangling skill symlink and follows a valid one", async () => {
    if (process.platform === "win32") return;
    const fx = fixture();
    const external = join(fx.root, "dotfiles");
    install(fx.agents, "hyperframes-cli", "hyperframes-registry", "media-use", "slideshow");
    symlinkSync(join(external, "hyperframes"), join(fx.agents, "hyperframes"), "dir");
    symlinkSync(join(external, "editor"), join(fx.agents, "editor"), "dir");
    expect((await probeHyperframesSkills(fx.deps)).status).toBe("warning");
    expect((await probeMakeMyClipSkills(fx.deps)).status).toBe("warning");
    install(external, "hyperframes", "editor");
    expect((await probeHyperframesSkills(fx.deps)).status).toBe("ok");
    expect((await probeMakeMyClipSkills(fx.deps)).status).toBe("ok");
  });

  it.each(["workspace", "config"] as const)("does not let a healthy global copy mask a broken %s copy", async (scope) => {
    const fx = fixture();
    install(fx.agents, ...HF, "editor");
    mkdirSync(join(fx[scope], "media-use"), { recursive: true });
    mkdirSync(join(fx[scope], "editor"), { recursive: true });
    const hyperframes = await probeHyperframesSkills(fx.deps);
    expect(hyperframes.status).toBe("warning");
    expect(hyperframes.summary).toContain(join(fx[scope], "media-use", "SKILL.md"));
    const editor = await probeMakeMyClipSkills(fx.deps);
    expect(editor).toMatchObject({ status: "warning", fixable: scope === "config" });
    expect(editor.summary).toContain(join(fx[scope], "editor", "SKILL.md"));
  });

  it("requires a complete bundled editor copy and reinstalls over a broken user copy", async () => {
    const fx = fixture();
    const modules = join(fx.root, "global-node-modules");
    const bundled = join(modules, "@makemyclip", "editor", "skills");
    const deps = {
      ...fx.deps,
      exec: async (file: string, args: string[]) => file === "npm" && args[0] === "root"
        ? execResult(file, args, { stdout: `${modules}\n` }) : execFail(file, args),
    };
    mkdirSync(join(bundled, "editor"), { recursive: true });
    writeFileSync(join(bundled, "editor", "SKILL.md"), "# editor\n");
    expect((await probeMakeMyClipSkills(deps)).status).toBe("missing");
    expect((await planMakeMyClipSkillsInstall(deps)).steps).toHaveLength(1);
    install(bundled, "editor");
    expect(await probeMakeMyClipSkills(deps)).toMatchObject({ status: "missing", fixable: true });
    expect((await planMakeMyClipSkillsInstall(deps)).steps).toEqual([]);
    mkdirSync(join(fx.agents, "editor"), { recursive: true });
    expect((await probeMakeMyClipSkills(deps)).status).toBe("warning");
    expect((await planMakeMyClipSkillsInstall(deps)).steps).toHaveLength(1);
  });

  it("keeps a broken workspace editor copy manual-only while the global copy is healthy", async () => {
    const fx = fixture();
    install(fx.agents, "editor");
    mkdirSync(join(fx.workspace, "editor"), { recursive: true });
    const item = await probeMakeMyClipSkills(fx.deps);
    expect(item).toMatchObject({ status: "warning", fixable: false, path: join(fx.workspace, "editor", "SKILL.md") });
    expect(item.hint).toContain("by hand");
    expect(item.hint).not.toContain("oc_doctor_apply");
    expect(item.detail).toContain(join(fx.agents, "editor", "SKILL.md"));
    // makemyclip-skills is only reported on hosts whose Node can run MakeMyClip.
    const calls: string[] = [];
    writeFileSync(join(fx.binDir, "node"), "");
    const deps = {
      ...fx.deps,
      exec: async (file: string, args: string[]) => {
        calls.push([file, ...args].join(" "));
        return /node$/.test(file) ? execResult(file, args, { stdout: "v24.1.0\n" }) : execFail(file, args);
      },
    };
    const applied = await applyDoctor(deps, { confirm: true, targets: ["makemyclip-skills"] });
    expect(applied.actions.find((action) => action.target === "makemyclip-skills")?.status).toBe("already_ok");
    expect(calls.filter((call) => call.includes("skills add"))).toEqual([]);
  });

  it("does not let a broken workspace editor copy suppress the bundled copy", async () => {
    const fx = fixture();
    const modules = join(fx.root, "global-node-modules");
    const bundled = join(modules, "@makemyclip", "editor", "skills");
    const deps = {
      ...fx.deps,
      exec: async (file: string, args: string[]) => file === "npm" && args[0] === "root"
        ? execResult(file, args, { stdout: `${modules}\n` }) : execFail(file, args),
    };
    install(bundled, "editor");
    mkdirSync(join(fx.workspace, "editor"), { recursive: true });
    expect(await probeMakeMyClipSkills(deps)).toMatchObject({ status: "warning", fixable: true });
    expect((await planMakeMyClipSkillsInstall(deps)).steps).toEqual([]);
  });

  it("offers a reinstall when the global editor copy is broken or absent", async () => {
    const fx = fixture();
    mkdirSync(join(fx.workspace, "editor"), { recursive: true });
    expect(await probeMakeMyClipSkills(fx.deps)).toMatchObject({ status: "warning", fixable: true });
    mkdirSync(join(fx.agents, "editor"), { recursive: true });
    expect(await probeMakeMyClipSkills(fx.deps)).toMatchObject({
      status: "warning", fixable: true, path: join(fx.agents, "editor", "SKILL.md"),
    });
  });

  it("treats a workspace skills root linked to the global root as global", async () => {
    if (process.platform === "win32") return;
    const fx = fixture();
    mkdirSync(join(fx.agents, "editor"), { recursive: true });
    mkdirSync(join(fx.workspaceDir, ".opencode"), { recursive: true });
    symlinkSync(fx.agents, fx.workspace, "dir");
    expect(await probeMakeMyClipSkills(fx.deps)).toMatchObject({ status: "warning", fixable: true });
  });

  it("handles win32 path separators", async () => {
    const root = "C:\\Users\\Alice\\.agents\\skills";
    const files = new Map<string, string>();
    for (const [name, list] of Object.entries(SKILL_FILES)) {
      for (const file of list) files.set(win32.join(root, name, file), `# ${name}\n`);
    }
    const deps = makeRepoFixture({
      platform: "win32",
      homeDir: "C:\\Users\\Alice",
      workspaceDir: "C:\\work\\client",
      env: { USERPROFILE: "C:\\Users\\Alice", APPDATA: "C:\\Users\\Alice\\AppData\\Roaming" },
      existsSync: (candidate) => files.has(candidate),
      readText: (candidate) => files.get(candidate),
      readDir: (dir) => [...new Set([...files.keys()]
        .filter((file) => file.startsWith(`${dir}\\`))
        .map((file) => file.slice(dir.length + 1).split("\\")[0]!))],
      exec: async (file, args) => execFail(file, args),
    }).deps;
    expect(await probeHyperframesSkills(deps)).toMatchObject({ status: "ok", path: win32.join(root, "hyperframes") });
    expect(await probeMakeMyClipSkills(deps)).toMatchObject({ status: "ok", path: win32.join(root, "editor", "SKILL.md") });
  });
});
