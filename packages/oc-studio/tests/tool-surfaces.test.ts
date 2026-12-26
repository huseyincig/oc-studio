import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { createToolSurfaceManager } from "../src/tool-surfaces.js";

const tempDirs: string[] = [];
afterEach(() => {
  vi.unstubAllEnvs();
  for (const dir of tempDirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

describe.skipIf(process.platform === "win32")("MakeMyClip `clip` candidates", () => {
  const setup = () => {
    const root = mkdtempSync(join(tmpdir(), "oc-clip-path-"));
    tempDirs.push(root);
    const workspace = join(root, "ws");
    mkdirSync(workspace);
    vi.stubEnv("HOME", join(root, "home"));
    const put = (path: string): string => {
      const file = join(root, path);
      mkdirSync(dirname(file), { recursive: true });
      writeFileSync(file, "#!/bin/sh\n", { mode: 0o755 });
      return file;
    };
    return { root, workspace, put };
  };

  /** Real PATH enumeration; only fixtures under `root` can identify as MakeMyClip. */
  const resolveClip = async (root: string, workspaceDir: string, dirs: string[], unrelated: string[] = []) => {
    const probed: string[] = [];
    const manager = createToolSurfaceManager({
      workspaceDir,
      platform: "linux",
      exec: async (file) => {
        if (file.startsWith(root)) probed.push(file);
        const match = file.startsWith(root) && !unrelated.includes(file);
        return { ok: true, status: 0, stdout: match ? "MakeMyClip Editor" : "clipboard tool", stderr: "" };
      },
      env: { PATH: dirs.join(":") },
    });
    const surfaces = await manager.list({ sessionID: "s1", workspaceDir });
    await manager.dispose();
    return { status: surfaces.find((surface) => surface.id === "makemyclip")?.status, probed };
  };

  it("tries later candidates after an unrelated first hit", async () => {
    const { root, workspace, put } = setup();
    const first = put("usr/clip");
    const second = put("tools/clip");
    const result = await resolveClip(root, workspace, [dirname(first), dirname(second), dirname(first)], [first]);
    expect(result).toEqual({ status: "available", probed: [first, second] });
  });

  it.each(["ws/clip", "ws/bin/clip", "ws/node_modules/.bin/clip", "ws/NODE_MODULES/.bin/clip"])(
    "never executes %s",
    async (path) => {
      const { root, workspace, put } = setup();
      const local = put(path);
      const installed = put("tools/clip");
      const result = await resolveClip(root, workspace, [dirname(local), dirname(installed)]);
      expect(result).toEqual({ status: "available", probed: [installed] });
    },
  );

  it("rejects symlinks into or out of the workspace", async () => {
    const { root, workspace, put } = setup();
    const inside = put("ws/scripts/clip");
    mkdirSync(join(root, "linked"));
    symlinkSync(inside, join(root, "linked", "clip"));
    symlinkSync(dirname(inside), join(root, "linked-dir"));
    symlinkSync(dirname(put("outside/clip")), join(workspace, ".bin"));
    symlinkSync(workspace, join(root, "alias"));
    const dirs = [join(root, "linked"), join(root, "linked-dir"), join(workspace, ".bin"), join(root, "alias", "scripts")];
    expect((await resolveClip(root, workspace, dirs)).probed).toEqual([]);
    expect((await resolveClip(root, join(root, "alias"), [dirname(inside)])).probed).toEqual([]);
  });

  it("keeps user-global installs usable when $HOME is the workspace", async () => {
    const { root, put } = setup();
    const home = join(root, "home");
    const local = put("home/bin/clip");
    const global = put("home/.local/bin/clip");
    const result = await resolveClip(root, home, [dirname(local), dirname(global)]);
    expect(result).toEqual({ status: "available", probed: [global] });
  });
});

describe("HyperFrames CLI environment", () => {
  it("disables telemetry and strips secret and billing variables on list and launch", async () => {
    const workspace = mkdtempSync(join(tmpdir(), "oc-hf-env-"));
    tempDirs.push(workspace);
    const calls: Array<{ args: readonly string[]; env: NodeJS.ProcessEnv | undefined }> = [];
    const manager = createToolSurfaceManager({
      workspaceDir: workspace,
      platform: "linux",
      hyperframesBinary: "/opt/hyperframes",
      findOnPath: async () => undefined,
      exec: async (_file, args, options) => {
        calls.push({ args, env: options?.env });
        const stdout = args.includes("--background") ? JSON.stringify({ url: "http://127.0.0.1:3002" }) : "[]";
        return { ok: true, status: 0, stdout, stderr: "" };
      },
      env: { PATH: "/usr/bin", HEYGEN_API_BASE: "https://example.invalid", HEYGEN_API_KEY: "secret" },
    });
    await manager.list({ sessionID: "s1", workspaceDir: workspace });
    await manager.launch({ sessionID: "s1", workspaceDir: workspace, toolId: "hyperframes", path: "." });
    expect(calls.some((call) => call.args.includes("--list"))).toBe(true);
    expect(calls.some((call) => call.args.includes("--background"))).toBe(true);
    for (const call of calls) {
      expect(call.env).toEqual({ PATH: "/usr/bin", HYPERFRAMES_NO_TELEMETRY: "1" });
    }
    await manager.dispose();
  });
});

describe("MakeMyClip `clip` verification on PATH", () => {
  const probe = async (platform: NodeJS.Platform, help: string, clipPath?: string) => {
    const workspace = mkdtempSync(join(tmpdir(), "oc-clip-verify-"));
    tempDirs.push(workspace);
    const file = clipPath ?? "/usr/bin/clip";
    const calls: string[][] = [];
    const manager = createToolSurfaceManager({
      workspaceDir: workspace,
      platform,
      exec: async (command, args) => {
        calls.push([command, ...args]);
        return { ok: true, status: 0, stdout: help, stderr: "" };
      },
      findOnPath: async (command) => (command === "clip" ? join(workspace, "..", file) : undefined),
      env: { PATH: "/usr/bin" },
    });
    const surfaces = await manager.list({ sessionID: "s1", workspaceDir: workspace });
    await manager.dispose();
    return { status: surfaces.find((surface) => surface.id === "makemyclip")?.status, calls };
  };

  it.each(["linux", "darwin"] as const)("rejects an unrelated `clip` on %s", async (platform) => {
    const result = await probe(platform, "Usage: clip [file]  copy to the clipboard");
    expect(result.status).toBe("unavailable");
    expect(result.calls.map((call) => call.slice(1))).toEqual([["--help"]]);
  });

  it.each(["linux", "darwin"] as const)("accepts a real MakeMyClip `clip` on %s", async (platform) => {
    const result = await probe(platform, "clip — MakeMyClip Editor\n  clip ui");
    expect(result.status).toBe("available");
  });

  it("never executes a workspace-local `clip` while probing", async () => {
    const workspace = mkdtempSync(join(tmpdir(), "oc-clip-local-"));
    tempDirs.push(workspace);
    const calls: string[] = [];
    const manager = createToolSurfaceManager({
      workspaceDir: workspace,
      platform: "linux",
      exec: async (command) => {
        calls.push(command);
        return { ok: true, status: 0, stdout: "MakeMyClip Editor", stderr: "" };
      },
      findOnPath: async (command) => (command === "clip" ? join(workspace, "node_modules", ".bin", "clip") : undefined),
      env: { PATH: "/usr/bin" },
    });
    const surfaces = await manager.list({ sessionID: "s1", workspaceDir: workspace });
    await manager.dispose();
    expect(surfaces.find((surface) => surface.id === "makemyclip")?.status).toBe("unavailable");
    expect(calls).toEqual([]);
  });
});
