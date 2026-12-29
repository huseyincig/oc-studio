import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { createDefaultConfig } from "../src/config.js";
import { scrubSecretEnv } from "../src/doctor/doctor-proc.js";
import type { DoctorExecResult } from "../src/doctor/doctor-types.js";
import { EffortStateManager } from "../src/effort-state.js";
import { createPluginUpdateManager } from "../src/plugin-update.js";
import type { PluginUpdateManagerOptions } from "../src/plugin-update.js";
import { OcStudioRpc } from "../src/rpc.js";
import { createServerHandlers } from "../src/server-handlers.js";
import { binaryExtraDirs } from "../src/tool-surfaces-clip.js";

const PACKAGE_ROOT = "/cache/node_modules/oc-studio";
const WORKSPACE = "/nonexistent-oc-studio-ws";
const HOME = "/nonexistent-oc-studio-home";
const GLOBAL_CONFIG = `${HOME}/.config/opencode/opencode.json`;
const HOUR = 3_600_000;
const PASSWORD_KEYS = ["OPENCODE_PASSWORD", "OPENCODE_SERVER_PASSWORD"];

/** The `ctx.plugin.list()` answer for one loaded package plugin. */
function listed(target: string, patch: Record<string, unknown> = {}) {
  return async () => ({
    data: [{ id: "oc-studio", source: { type: "package", target }, state: { status: "active" }, ...patch }],
  });
}

function execResult(patch: Partial<DoctorExecResult> = {}): DoctorExecResult {
  return {
    file: "opencode", args: [], ok: true, status: 0, stdout: "", stderr: "",
    timedOut: false, truncated: false, aborted: false, ...patch,
  };
}

/** Answers the `--version` probe as a V2 CLI; `update` shapes every other command's result. */
function opencodeExec(update: Partial<DoctorExecResult> = {}) {
  return vi.fn(async (_file: string, args: string[]) =>
    execResult(args[0] === "--version" ? { stdout: "opencode v2.6.7\n" } : update));
}

function updateCalls(exec: { mock: { calls: unknown[][] } }): ExecCall[] {
  return (exec.mock.calls as unknown as ExecCall[]).filter((call) => call[1][0] === "plugin");
}

function registry(version: unknown) {
  return vi.fn(async (_url: unknown, _init?: unknown) => new Response(JSON.stringify({ version })));
}

function setup(overrides: Partial<PluginUpdateManagerOptions> & { files?: Record<string, string>; installed?: string } = {}) {
  const { files: extra, installed = "0.2.4", ...options } = overrides;
  const files: Record<string, string> = {
    [`${PACKAGE_ROOT}/package.json`]: JSON.stringify({ version: installed }),
    ...extra,
  };
  const clock = { now: 1_000_000 };
  const fetchImpl = registry("0.3.0");
  const exec = opencodeExec();
  const onUpdateAvailable = vi.fn();
  const manager = createPluginUpdateManager({
    packageRoot: PACKAGE_ROOT,
    workspaceDir: WORKSPACE,
    platform: "linux",
    homeDir: HOME,
    env: { PATH: "/usr/bin", NODE_OPTIONS: "--require=/tmp/x.js" },
    fetchImpl: fetchImpl as unknown as typeof fetch,
    exec,
    execPath: "/usr/bin/node",
    readDir: () => [],
    existsSync: (path) => path === "/usr/bin/opencode" || path in files,
    readText: (path) => files[path],
    now: () => clock.now,
    onUpdateAvailable,
    ...options,
  });
  return { manager, files, clock, fetchImpl: (options.fetchImpl ?? fetchImpl) as typeof fetchImpl, exec, onUpdateAvailable };
}

const tempDirs: string[] = [];

afterEach(() => {
  vi.useRealTimers();
  for (const dir of tempDirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

describe("plugin update status", () => {
  it("never contacts the registry from a source checkout", async () => {
    const root = "/repo/packages/oc-studio";
    const { manager, fetchImpl, exec } = setup({
      packageRoot: root,
      existsSync: (path) => path === "/repo/mcps",
      readText: (path) => (path === `${root}/package.json` ? '{"version":"0.2.4"}' : undefined),
    });
    const expected = { current: "0.2.4", installKind: "source", updateAvailable: false };
    expect(await manager.getStatus()).toEqual(expected);
    expect(await manager.getStatus({ refresh: true })).toEqual(expected);
    expect(await manager.checkNow()).toEqual(expected);
    expect(await manager.applyUpdate({ confirm: true })).toMatchObject({ ok: false, status: "unsupported" });
    expect(fetchImpl).not.toHaveBeenCalled();
    expect(exec).not.toHaveBeenCalled();
  });

  it("returns the cold snapshot at once and reports the release after the background check", async () => {
    const { manager, fetchImpl, onUpdateAvailable } = setup();
    expect(await manager.getStatus()).toEqual({ current: "0.2.4", installKind: "npm", updateAvailable: false });
    await vi.waitFor(() => expect(onUpdateAvailable).toHaveBeenCalledTimes(1));
    expect(await manager.getStatus()).toMatchObject({
      latest: "0.3.0", updateAvailable: true, checkedAt: new Date(1_000_000).toISOString(),
    });
    expect(fetchImpl).toHaveBeenCalledTimes(1);
    expect(fetchImpl.mock.calls[0]![0]).toBe("https://registry.npmjs.org/oc-studio/latest");
  });

  it("does not block a normal read on a hanging registry", async () => {
    const hanging = vi.fn(() => new Promise<Response>(() => undefined));
    const { manager } = setup({ fetchImpl: hanging as unknown as typeof fetch });
    expect((await manager.getStatus()).updateAvailable).toBe(false);
    await manager.getStatus();
    expect(hanging).toHaveBeenCalledTimes(1);
  });

  it("bounds an explicit refresh and still reports a late answer", async () => {
    vi.useFakeTimers();
    let answer: ((response: Response) => void) | undefined;
    const slow = vi.fn(() => new Promise<Response>((resolve) => { answer = resolve; }));
    const { manager, onUpdateAvailable } = setup({ fetchImpl: slow as unknown as typeof fetch });
    const pending = manager.getStatus({ refresh: true });
    await vi.advanceTimersByTimeAsync(2_500);
    expect((await pending).updateAvailable).toBe(false);
    answer!(new Response('{"version":"0.3.0"}'));
    await vi.advanceTimersByTimeAsync(0);
    expect(onUpdateAvailable).toHaveBeenCalledTimes(1);
  });

  it("shares one in-flight request between concurrent checks", async () => {
    const { manager, fetchImpl } = setup();
    await Promise.all([manager.checkNow(), manager.checkNow(), manager.getStatus({ refresh: true })]);
    expect(fetchImpl).toHaveBeenCalledTimes(1);
  });

  it("caches a success for six hours and debounces refresh for thirty seconds", async () => {
    const { manager, clock, fetchImpl } = setup();
    await manager.getStatus({ refresh: true });
    clock.now += 29_000;
    await manager.getStatus({ refresh: true });
    expect(fetchImpl).toHaveBeenCalledTimes(1);
    clock.now += 2_000;
    await manager.getStatus({ refresh: true });
    expect(fetchImpl).toHaveBeenCalledTimes(2);
    clock.now += 6 * HOUR - 1;
    await manager.getStatus();
    expect(fetchImpl).toHaveBeenCalledTimes(2);
    clock.now += 2;
    await manager.getStatus();
    expect(fetchImpl).toHaveBeenCalledTimes(3);
  });

  it("caches a failure for five minutes but lets a manual refresh retry at once", async () => {
    const failing = vi.fn(async () => new Response("no", { status: 503 }));
    const { manager, clock } = setup({ fetchImpl: failing as unknown as typeof fetch });
    expect(await manager.checkNow()).toEqual({ current: "0.2.4", installKind: "npm", updateAvailable: false });
    clock.now += 299_000;
    await manager.getStatus();
    expect(failing).toHaveBeenCalledTimes(1);
    await manager.getStatus({ refresh: true });
    expect(failing).toHaveBeenCalledTimes(2);
    clock.now += 300_001;
    await manager.getStatus();
    expect(failing).toHaveBeenCalledTimes(3);
  });

  it.each([
    ["same version", "0.2.4"],
    ["older version", "0.2.3"],
    ["prerelease for a stable install", "0.3.0-beta.1"],
    ["arbitrary text", "9.9.9; rm -rf /"],
    ["short version", "1.0"],
    ["non-string", 7],
  ])("offers no update for %s", async (_label, version) => {
    const { manager } = setup({ fetchImpl: registry(version) as unknown as typeof fetch });
    expect((await manager.checkNow()).updateAvailable).toBe(false);
  });

  it("accepts a newer prerelease when the install is a prerelease", async () => {
    const { manager } = setup({ installed: "0.3.0-beta.1", fetchImpl: registry("0.3.0-beta.2") as unknown as typeof fetch });
    expect(await manager.checkNow()).toMatchObject({ latest: "0.3.0-beta.2", updateAvailable: true });
  });

  it.each([
    ["a foreign redirect host", "https://evil.example/oc-studio"],
    ["a plain HTTP redirect", "http://registry.npmjs.org/oc-studio/latest"],
  ])("refuses %s", async (_label, location) => {
    const redirect = vi.fn(async () => new Response(null, { status: 302, headers: { location } }));
    const { manager } = setup({ fetchImpl: redirect as unknown as typeof fetch });
    expect((await manager.checkNow()).latest).toBeUndefined();
    expect(redirect).toHaveBeenCalledTimes(1);
  });

  it("refuses an oversized registry answer", async () => {
    const big = vi.fn(async () => new Response(JSON.stringify({ version: "0.3.0", pad: "x".repeat(300_000) })));
    const { manager } = setup({ fetchImpl: big as unknown as typeof fetch });
    expect((await manager.checkNow()).latest).toBeUndefined();
  });

  it("stays offline once the plugin is disposed", async () => {
    const controller = new AbortController();
    controller.abort();
    const { manager, fetchImpl } = setup({ signal: controller.signal });
    await manager.checkNow();
    expect(fetchImpl).not.toHaveBeenCalled();
  });
});

describe("pinned version detection", () => {
  it.each([
    ["global string", GLOBAL_CONFIG, '{ "plugins": ["oc-studio@0.2.4"] }'],
    ["global jsonc object", `${GLOBAL_CONFIG}c`, '{ // pin\n "plugins": [{ "package": "oc-studio@0.2.4" },], }'],
    ["project .opencode", `${WORKSPACE}/.opencode/opencode.json`, '{ "plugins": ["oc-studio@0.2.4"] }'],
    ["project root", `${WORKSPACE}/opencode.jsonc`, '{ "plugins": ["oc-studio@0.2.4"] }'],
  ])("reads a pin from the %s config", async (_label, path, text) => {
    const { manager } = setup({ files: { [path]: text } });
    expect((await manager.getStatus()).pinnedSpec).toBe("oc-studio@0.2.4");
  });

  it("honors XDG_CONFIG_HOME and Windows AppData", async () => {
    const pinned = '{ "plugins": ["oc-studio@0.2.4"] }';
    const xdg = setup({ env: { XDG_CONFIG_HOME: "/xdg" }, files: { "/xdg/opencode/opencode.json": pinned } });
    expect((await xdg.manager.getStatus()).pinnedSpec).toBe("oc-studio@0.2.4");
    const windows = setup({
      platform: "win32",
      homeDir: "C:\\Users\\a",
      env: { APPDATA: "C:\\Users\\a\\AppData\\Roaming" },
      readText: (path) => (path === "C:\\Users\\a\\AppData\\Roaming\\opencode\\opencode.json" ? pinned : undefined),
    });
    expect((await windows.manager.getStatus()).pinnedSpec).toBe("oc-studio@0.2.4");
  });

  it.each(["oc-studio", "oc-studio@latest", "oc-studio@^0.2.0", "-oc-studio", "other@1.0.0"])(
    "does not treat %s as a pin",
    async (entry) => {
      const { manager } = setup({ files: { [GLOBAL_CONFIG]: JSON.stringify({ plugins: [entry] }) } });
      expect((await manager.getStatus()).pinnedSpec).toBeUndefined();
    },
  );

  it("caps an oversized pinned spec but still treats it as pinned", async () => {
    const spec = `oc-studio@0.2.4-${"a".repeat(200)}`;
    const { manager, exec } = setup({ files: { [GLOBAL_CONFIG]: JSON.stringify({ plugins: [spec] }) } });
    const { pinnedSpec } = await manager.getStatus();
    expect(pinnedSpec).toBe(spec.slice(0, 80));
    const result = await manager.applyUpdate({ confirm: true });
    expect(result.status).toBe("pinned");
    expect(result.message).not.toContain(spec.slice(0, 81));
    expect(exec).not.toHaveBeenCalled();
  });

  it("ignores an unreadable or malformed config", async () => {
    const { manager } = setup({ files: { [GLOBAL_CONFIG]: "{ nope" } });
    expect((await manager.getStatus()).pinnedSpec).toBeUndefined();
  });

  it("refuses to update a pinned install", async () => {
    const { manager, exec } = setup({ files: { [GLOBAL_CONFIG]: '{ "plugins": ["oc-studio@0.2.4"] }' } });
    const result = await manager.applyUpdate({ confirm: true });
    expect(result).toMatchObject({ ok: false, status: "pinned", current: "0.2.4", latest: "0.3.0" });
    expect(result.message).toContain("oc-studio@0.2.4");
    expect(exec).not.toHaveBeenCalled();
  });
});

describe("confirmed plugin update", () => {
  it.each([false, undefined, "true"])("requires explicit confirmation (%s)", async (confirm) => {
    const { manager, exec, fetchImpl } = setup();
    expect(await manager.applyUpdate({ confirm: confirm as boolean })).toEqual({
      ok: false, status: "failed", message: "Explicit confirmation is required.",
    });
    expect(exec).not.toHaveBeenCalled();
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it("runs the OpenCode CLI with fixed argv and a scrubbed environment", async () => {
    const controller = new AbortController();
    const { manager, exec, onUpdateAvailable } = setup({ signal: controller.signal });
    const result = await manager.applyUpdate({ confirm: true });
    expect(result).toMatchObject({
      ok: true, status: "updated", current: "0.2.4", latest: "0.3.0",
      restartRequired: true, command: "opencode plugin update oc-studio",
    });
    expect(exec).toHaveBeenCalledWith("/usr/bin/opencode", ["plugin", "update", "oc-studio"], {
      env: { PATH: "/usr/bin" }, preserveEnvKeys: PASSWORD_KEYS, cwd: tmpdir(), timeoutMs: 120_000,
      signal: controller.signal,
    });
    expect(onUpdateAvailable).toHaveBeenCalled();
    expect(await manager.getStatus()).toMatchObject({ updateAvailable: false, restartRequired: true });
    expect(await manager.applyUpdate({ confirm: true })).toMatchObject({
      ok: true, status: "up_to_date", restartRequired: true,
    });
    expect(updateCalls(exec)).toHaveLength(1);
  });

  it("offers a release newer than the one just installed", async () => {
    const answers = ["0.3.0", "0.3.1"];
    const fetchImpl = vi.fn(async () => new Response(JSON.stringify({ version: answers.shift() })));
    const { manager, clock } = setup({ fetchImpl: fetchImpl as unknown as typeof fetch });
    await manager.applyUpdate({ confirm: true });
    clock.now += 31_000;
    const status = await manager.getStatus({ refresh: true });
    expect(status).toMatchObject({ latest: "0.3.1", updateAvailable: true });
    expect(status.restartRequired).toBeUndefined();
  });

  it("does nothing when already current", async () => {
    const { manager, exec } = setup({ installed: "0.3.0" });
    expect(await manager.applyUpdate({ confirm: true })).toMatchObject({ ok: true, status: "up_to_date" });
    expect(exec).not.toHaveBeenCalled();
  });

  it("does not claim an update when the latest version cannot be confirmed", async () => {
    const offline = vi.fn(async () => { throw new Error("offline"); });
    const { manager, exec } = setup({ fetchImpl: offline as unknown as typeof fetch });
    expect(await manager.applyUpdate({ confirm: true })).toMatchObject({
      ok: false, status: "failed", command: "opencode plugin update oc-studio",
    });
    expect(exec).not.toHaveBeenCalled();
  });

  it("allows only one update at a time", async () => {
    let finish: (() => void) | undefined;
    const exec = vi.fn((_file: string, args: string[]) => args[0] === "--version"
      ? Promise.resolve(execResult({ stdout: "2.6.7" }))
      : new Promise<DoctorExecResult>((resolve) => { finish = () => resolve(execResult()); }));
    const { manager } = setup({ exec });
    const first = manager.applyUpdate({ confirm: true });
    expect(await manager.applyUpdate({ confirm: true })).toEqual({
      ok: false, status: "in_progress", current: "0.2.4", message: "An OC-Studio update is already running.",
    });
    await vi.waitFor(() => expect(updateCalls(exec)).toHaveLength(1));
    finish!();
    expect((await first).status).toBe("updated");
  });

  it("reports a failed command without echoing its output, then allows a retry", async () => {
    const exec = opencodeExec({ ok: false, status: 1, stderr: "NPM_TOKEN=hunter2", error: "hunter2" });
    const { manager } = setup({ exec });
    const result = await manager.applyUpdate({ confirm: true });
    expect(result).toMatchObject({ ok: false, status: "failed", command: "opencode plugin update oc-studio" });
    expect(JSON.stringify(result)).not.toContain("hunter2");
    expect((await manager.getStatus()).updateAvailable).toBe(true);
    expect((await manager.applyUpdate({ confirm: true })).status).toBe("failed");
    expect(updateCalls(exec)).toHaveLength(2);
  });

  it("releases the lock when the runner throws", async () => {
    const exec = vi.fn(async (_file: string, args: string[]): Promise<DoctorExecResult> => {
      if (args[0] === "--version") return execResult({ stdout: "2.6.7" });
      throw new Error("spawn hunter2");
    });
    const { manager } = setup({ exec });
    const result = await manager.applyUpdate({ confirm: true });
    expect(result.status).toBe("failed");
    expect(result.message).not.toContain("hunter2");
    expect((await manager.applyUpdate({ confirm: true })).status).toBe("failed");
  });

  it("skips a workspace binary that comes first on PATH", async () => {
    const planted = `${WORKSPACE}/node_modules/.bin/opencode`;
    const { manager, exec } = setup({
      env: { PATH: `${WORKSPACE}/node_modules/.bin:/usr/bin` },
      existsSync: (path) => path === planted || path === "/usr/bin/opencode",
    });
    expect((await manager.applyUpdate({ confirm: true })).status).toBe("updated");
    expect(exec.mock.calls.map((call) => call[0])).toEqual(["/usr/bin/opencode", "/usr/bin/opencode"]);
  });

  it.skipIf(process.platform === "win32")("rejects a PATH entry that links into the workspace", async () => {
    const root = mkdtempSync(join(tmpdir(), "oc-studio-update-"));
    tempDirs.push(root);
    const workspace = join(root, "ws");
    const linked = join(root, "linked");
    mkdirSync(workspace);
    mkdirSync(linked);
    writeFileSync(join(workspace, "opencode"), "");
    symlinkSync(join(workspace, "opencode"), join(linked, "opencode"));
    const { manager, exec } = setup({
      workspaceDir: workspace,
      env: { PATH: linked },
      existsSync: (path) => path === join(linked, "opencode"),
    });
    expect((await manager.applyUpdate({ confirm: true })).status).toBe("failed");
    expect(exec).not.toHaveBeenCalled();
  });

  it("finds a registry PATH binary on Windows and disables current-directory lookup", async () => {
    const binary = "C:\\tools\\opencode.CMD";
    const exec = vi.fn(async (file: string, args: string[]) => execResult(
      file.endsWith("reg.exe") ? { stdout: "    Path    REG_SZ    C:\\tools" }
        : args[0] === "--version" ? { stdout: "2.6.7" } : {},
    ));
    const { manager } = setup({
      platform: "win32",
      homeDir: "C:\\Users\\a",
      env: { PATH: "C:\\none", SystemRoot: "C:\\Windows" },
      exec,
      existsSync: (path) => path.toLowerCase() === binary.toLowerCase(),
      readText: (path) => (path.endsWith("package.json") ? '{"version":"0.2.4"}' : undefined),
    });
    expect((await manager.applyUpdate({ confirm: true })).status).toBe("updated");
    expect(exec).toHaveBeenLastCalledWith(binary, ["plugin", "update", "oc-studio"], {
      env: { PATH: "C:\\none", SystemRoot: "C:\\Windows", NoDefaultCurrentDirectoryInExePath: "1" },
      preserveEnvKeys: PASSWORD_KEYS,
      cwd: tmpdir(),
      timeoutMs: 120_000,
    });
  });

  it("explains a missing CLI", async () => {
    const { manager, exec } = setup({ existsSync: () => false });
    const result = await manager.applyUpdate({ confirm: true });
    expect(result).toMatchObject({ ok: false, status: "failed", command: "opencode plugin update oc-studio" });
    expect(result.message).toContain("was not found");
    expect(exec).not.toHaveBeenCalled();
  });
});

type ExecCall = [string, string[], { cwd?: string; env: NodeJS.ProcessEnv }];

function execCall(exec: { mock: { calls: unknown[][] } }): ExecCall {
  return updateCalls(exec)[0]!;
}

describe("update working directory", () => {
  it("runs from the workspace so OpenCode resolves its configured plugins", async () => {
    const { manager, exec } = setup({ existsSync: (path) => path === WORKSPACE || path === "/usr/bin/opencode" });
    await manager.applyUpdate({ confirm: true });
    expect(execCall(exec)[2].cwd).toBe(WORKSPACE);
  });

  it("falls back to the temp directory when the workspace is gone", async () => {
    const { manager, exec } = setup();
    await manager.applyUpdate({ confirm: true });
    expect(execCall(exec)[2].cwd).toBe(tmpdir());
  });
});

describe("configured update target", () => {
  const expectTarget = async (context: ReturnType<typeof setup>, target: string) => {
    const result = await context.manager.applyUpdate({ confirm: true });
    expect(result).toMatchObject({ status: "updated", command: `opencode plugin update ${target}` });
    expect(execCall(context.exec)[1]).toEqual(["plugin", "update", target]);
  };

  it("uses the specifier of the loaded plugin", async () => {
    await expectTarget(setup({ listPlugins: listed("oc-studio@latest") }), "oc-studio@latest");
  });

  it("accepts a bare array answer", async () => {
    const listPlugins = async () => (await listed("oc-studio@latest")()).data;
    await expectTarget(setup({ listPlugins }), "oc-studio@latest");
  });

  it("prefers the loaded plugin over the config files", async () => {
    const files = { [GLOBAL_CONFIG]: '{ "plugins": ["oc-studio@next"] }' };
    await expectTarget(setup({ files, listPlugins: listed("oc-studio@latest") }), "oc-studio@latest");
  });

  it.each([
    ["plugins string", '{ "plugins": ["other", "oc-studio@latest"] }'],
    ["plugins object", '{ "plugins": [{ "package": "oc-studio@latest" }] }'],
    ["legacy plugin", '{ "plugin": ["oc-studio@latest"] }'],
    ["legacy plugin beside plugins", '{ "plugins": ["other"], "plugin": ["oc-studio@latest"] }'],
  ])("reads the specifier from the %s config entry", async (_label, text) => {
    await expectTarget(setup({ files: { [GLOBAL_CONFIG]: text } }), "oc-studio@latest");
  });

  it.each([
    ["is missing", undefined],
    ["throws", async () => { throw new Error("no plugin API"); }],
    ["answers nothing", async () => undefined],
  ])("falls back to the config when the plugin list %s", async (_label, listPlugins) => {
    const files = { [`${WORKSPACE}/.opencode/opencode.json`]: '{ "plugins": ["oc-studio@latest"] }' };
    await expectTarget(setup({ files, ...(listPlugins ? { listPlugins } : {}) }), "oc-studio@latest");
  });

  it("does not wait forever for the plugin list", async () => {
    vi.useFakeTimers();
    const { manager, exec } = setup({ listPlugins: () => new Promise(() => undefined) });
    const pending = manager.applyUpdate({ confirm: true });
    await vi.advanceTimersByTimeAsync(2_500);
    expect((await pending).status).toBe("updated");
    expect(execCall(exec)[1]).toEqual(["plugin", "update", "oc-studio"]);
  });

  it.each([
    "oc-studio@latest; rm -rf /",
    "oc-studio@latest&calc",
    "oc-studio@^0.2.0",
    "oc-studio-evil",
    "--help",
    "/tmp/oc-studio",
    `oc-studio@${"a".repeat(80)}`,
  ])("never passes the unsafe listed target %s to the CLI", async (target) => {
    await expectTarget(setup({ listPlugins: listed(target) }), "oc-studio");
  });

  it.each([
    ["a foreign plugin", { id: "other" }],
    ["an inactive entry", { state: { status: "failed" } }],
    ["a local source", { source: { type: "local", target: "oc-studio@latest" } }],
  ])("ignores %s in the plugin list", async (_label, patch) => {
    await expectTarget(setup({ listPlugins: listed("oc-studio@latest", patch) }), "oc-studio");
  });

  it.each([
    ["the loaded plugin", { listPlugins: listed("oc-studio@0.2.4") }],
    ["a legacy config entry", { files: { [GLOBAL_CONFIG]: '{ "plugin": ["oc-studio@0.2.4"] }' } }],
  ])("refuses a pin reported by %s", async (_label, overrides) => {
    const { manager, exec } = setup(overrides);
    const result = await manager.applyUpdate({ confirm: true });
    expect(result).toMatchObject({ ok: false, status: "pinned" });
    expect(result.message).toContain("oc-studio@0.2.4");
    expect(exec).not.toHaveBeenCalled();
  });
});

describe("server password forwarding", () => {
  const envFor = async (env: NodeJS.ProcessEnv) => {
    const { manager, exec } = setup({ env: { PATH: "/usr/bin", ...env } });
    await manager.applyUpdate({ confirm: true });
    return execCall(exec)[2].env;
  };

  it("supplies OPENCODE_PASSWORD from the server password", async () => {
    expect(await envFor({ OPENCODE_SERVER_PASSWORD: "server" })).toMatchObject({
      OPENCODE_PASSWORD: "server", OPENCODE_SERVER_PASSWORD: "server",
    });
  });

  it("keeps an explicit OPENCODE_PASSWORD", async () => {
    expect((await envFor({ OPENCODE_PASSWORD: "client", OPENCODE_SERVER_PASSWORD: "server" })).OPENCODE_PASSWORD)
      .toBe("client");
  });

  it.each([
    [{ Opencode_Password: "client" }, { OPENCODE_PASSWORD: "client" }],
    [{ Opencode_Server_Password: "server" }, { OPENCODE_PASSWORD: "server", OPENCODE_SERVER_PASSWORD: "server" }],
  ])("canonicalizes the mixed-case names in %o", async (env, expected) => {
    expect(scrubSecretEnv(await envFor(env), PASSWORD_KEYS)).toEqual({ PATH: "/usr/bin", ...expected });
  });

  it("invents no password", async () => {
    expect(await envFor({})).toEqual({ PATH: "/usr/bin" });
  });
});

describe("child PATH hardening", () => {
  const childEnv = async (overrides: Parameters<typeof setup>[0]) => {
    const { manager, exec } = setup(overrides);
    expect((await manager.applyUpdate({ confirm: true })).status).toBe("updated");
    // Windows queries the registry first; the CLI is the last call.
    return (exec.mock.calls.at(-1) as unknown as ExecCall)[2].env;
  };

  it("drops empty, relative and workspace PATH entries", async () => {
    const PATH = [".", "", "node_modules/.bin", `${WORKSPACE}/bin`, WORKSPACE, "/usr/bin", "/opt/tools", ""].join(":");
    expect((await childEnv({ env: { PATH } })).PATH).toBe("/usr/bin:/opt/tools");
  });

  it("keeps trusted user-global directories when the workspace holds the home directory", async () => {
    const trusted = binaryExtraDirs("linux").find((dir) => dir.startsWith(homedir()))!;
    const env = { PATH: [trusted, join(homedir(), "project", "bin"), "/usr/bin"].join(":") };
    expect((await childEnv({ workspaceDir: homedir(), env })).PATH).toBe(`${trusted}:/usr/bin`);
  });

  it("preserves the Windows Path key", async () => {
    const env = await childEnv({
      platform: "win32",
      homeDir: "C:\\Users\\a",
      env: { Path: '.;node_modules\\.bin;;"C:\\tools"', SystemRoot: "C:\\Windows" },
      existsSync: (path) => path.toLowerCase() === "c:\\tools\\opencode.cmd",
      readText: (path) => (path.endsWith("package.json") ? '{"version":"0.2.4"}' : undefined),
    });
    expect(env.Path).toBe('"C:\\tools"');
    expect(env).not.toHaveProperty("PATH");
  });
});

describe("OpenCode 2 CLI discovery", () => {
  const STALE = "/usr/bin/opencode";
  const HOST = "/opt/opencode/opencode-cli";
  const ROAMING = "C:\\Users\\a\\AppData\\Roaming";
  const LOCAL = "C:\\Users\\a\\AppData\\Local";
  const win = {
    platform: "win32" as const,
    homeDir: "C:\\Users\\a",
    env: { PATH: "C:\\npm", APPDATA: ROAMING, LOCALAPPDATA: LOCAL, SystemRoot: "C:\\Windows" },
    readText: (path: string) => (path.endsWith("package.json") ? '{"version":"0.2.4"}' : undefined),
  };
  const WIN_STALE = "C:\\npm\\opencode.cmd";
  const WIN_CLI = `${ROAMING}\\rune-opencode.stable\\cli`;
  const WIN_BUNDLED = `${LOCAL}\\Programs\\ai.opencode.desktop\\opencode-cli.exe`;
  const winCli = (version: string) => `${WIN_CLI}\\${version}\\opencode-cli.exe`;
  const BUILD = "2.6.7-x64-28499b3e75ea";
  const MAC_CLI = `${HOME}/Library/Application Support/rune-opencode.stable/cli`;
  const LINUX_CLI = `${HOME}/.local/share/rune-opencode.stable/cli`;
  const winExists = (...paths: string[]) => (path: string) =>
    paths.some((known) => known.toLowerCase() === path.toLowerCase());

  /** `versions` maps a binary to its `--version` stdout; anything else is a stale 1.x CLI. */
  const versioned = (versions: Record<string, string>) =>
    vi.fn(async (file: string, args: string[]) => execResult(
      args[0] === "--version" ? { stdout: versions[file] ?? "1.15.7\n" } : {},
    ));
  const probed = (exec: { mock: { calls: unknown[][] } }) =>
    (exec.mock.calls as unknown as ExecCall[]).filter((call) => call[1][0] === "--version").map((call) => call[0]);
  const updatedWith = (exec: { mock: { calls: unknown[][] } }) => updateCalls(exec).map((call) => call[0]);

  it.each([HOST, "/opt/opencode/opencode"])("prefers the running V2 host %s over a stale PATH CLI", async (host) => {
    const exec = versioned({ [host]: "opencode v2.6.7" });
    const { manager } = setup({ exec, execPath: host, existsSync: (path) => path === STALE || path === host });
    expect((await manager.applyUpdate({ confirm: true })).status).toBe("updated");
    expect(updatedWith(exec)).toEqual([host]);
  });

  it("never treats a non-OpenCode host executable as the CLI", async () => {
    const exec = versioned({ [STALE]: "2.6.7" });
    const { manager } = setup({ exec, existsSync: () => true });
    await manager.applyUpdate({ confirm: true });
    expect(probed(exec)).not.toContain("/usr/bin/node");
  });

  it("picks the newest Desktop-managed CLI when the host is node and PATH is 1.x", async () => {
    const exec = versioned({ [winCli("2.10.0")]: "2.10.0", [winCli("2.9.1")]: "2.9.1" });
    const { manager } = setup({
      ...win,
      exec,
      execPath: "C:\\Program Files\\nodejs\\node.exe",
      readDir: (path) => (path === WIN_CLI ? ["2.9.1", "junk", "2.10.0"] : []),
      existsSync: winExists(WIN_STALE, winCli("2.9.1"), winCli("2.10.0")),
    });
    expect((await manager.applyUpdate({ confirm: true })).status).toBe("updated");
    expect(updatedWith(exec)).toEqual([winCli("2.10.0")]);
  });

  it.each([
    ["the Roaming versioned CLI", WIN_CLI, winCli(BUILD)],
    ["a Local versioned CLI", `${LOCAL}\\rune-opencode.dev\\cli`, `${LOCAL}\\rune-opencode.dev\\cli\\${BUILD}\\opencode-cli.exe`],
    ["the bundled Desktop CLI", undefined, WIN_BUNDLED],
  ])("bypasses a stale Windows PATH CLI with %s", async (_label, root, binary) => {
    const exec = versioned({ [binary]: "opencode v2.6.7\r\n" });
    const { manager } = setup({
      ...win,
      exec,
      readDir: (path) => (path === root ? [BUILD] : []),
      existsSync: winExists(WIN_STALE, binary),
    });
    expect((await manager.applyUpdate({ confirm: true })).status).toBe("updated");
    expect(updatedWith(exec)).toEqual([binary]);
    expect(exec).toHaveBeenCalledWith(binary, ["--version"], expect.objectContaining({
      cwd: tmpdir(), env: expect.objectContaining({ NoDefaultCurrentDirectoryInExePath: "1" }),
    }));
  });

  it.each([
    ["darwin", MAC_CLI, `${MAC_CLI}/${BUILD}/opencode-cli`, {}],
    ["darwin", undefined, "/Applications/OpenCode.app/Contents/Resources/opencode-cli", {}],
    ["darwin", undefined, `${HOME}/Applications/OpenCode.app/Contents/Resources/opencode-cli`, {}],
    ["linux", "/xdg/rune-opencode.stable/cli", `/xdg/rune-opencode.stable/cli/${BUILD}/opencode-cli`, { XDG_DATA_HOME: "/xdg" }],
    ["linux", LINUX_CLI, `${LINUX_CLI}/${BUILD}/opencode-cli`, {}],
    ["linux", LINUX_CLI, `${LINUX_CLI}/${BUILD}/opencode-cli`, { XDG_DATA_HOME: "relative" }],
  ] as const)("bypasses a stale %s PATH CLI (%s, %s)", async (platform, root, binary, env) => {
    const exec = versioned({ [binary]: "2.6.7" });
    const { manager } = setup({
      platform,
      exec,
      env: { PATH: "/usr/bin", ...env },
      readDir: (path) => (path === root ? [BUILD] : []),
      existsSync: (path) => path === STALE || path === binary,
    });
    expect((await manager.applyUpdate({ confirm: true })).status).toBe("updated");
    expect(updatedWith(exec)).toEqual([binary]);
  });

  it("probes only the newest five installed builds, ordered by leading semver", async () => {
    const builds = ["2.6.7-x64-ffff", "2.6.10-x64-0000", "2.6.9-x64-aaaa", "2.6.8-x64-zzzz", "junk", "2.5.0", "2.4.0", "9.0.0-empty"];
    const exec = versioned({});
    const { manager } = setup({
      platform: "linux",
      exec,
      env: { PATH: "" },
      readDir: (path) => (path === LINUX_CLI ? builds : []),
      existsSync: (path) => path.startsWith(LINUX_CLI) && !path.includes("empty"),
    });
    await manager.applyUpdate({ confirm: true });
    expect(probed(exec).map((file) => file.split("/").at(-2))).toEqual(
      ["2.6.10-x64-0000", "2.6.9-x64-aaaa", "2.6.8-x64-zzzz", "2.6.7-x64-ffff", "2.5.0"],
    );
  });

  it.each(["opencode v2.6.7", "opencode-cli 2.6.7", "2.6.7", "2.6.7-beta.1\n", "warning: x\r\nopencode 2.6.7\r\n"])(
    "accepts the version line %j",
    async (version) => {
      const { manager } = setup({ exec: versioned({ [STALE]: version }) });
      expect((await manager.applyUpdate({ confirm: true })).status).toBe("updated");
    },
  );

  it.each(["Node 22.1.0 warning\nopencode 1.15.7", "listening on 127.0.0.1", "127.0.0.1", "Node 22.1.0 warning"])(
    "rejects the noisy version output %j",
    async (version) => {
      const exec = versioned({ [STALE]: version });
      const { manager } = setup({ exec });
      expect((await manager.applyUpdate({ confirm: true })).status).toBe("failed");
      expect(updateCalls(exec)).toEqual([]);
    },
  );

  it("reports an abort during the probe as cancelled and probes nothing further", async () => {
    const controller = new AbortController();
    const exec = vi.fn(async (_file: string, _args: string[]) => {
      controller.abort();
      return execResult({ ok: false, aborted: true, stderr: "NPM_TOKEN=hunter2" });
    });
    const { manager } = setup({
      exec, signal: controller.signal, env: { PATH: "/usr/bin:/opt/v2" }, existsSync: () => true,
    });
    const result = await manager.applyUpdate({ confirm: true });
    expect(result).toMatchObject({ ok: false, status: "failed" });
    expect(result.message).toContain("cancelled");
    expect(result.message).not.toContain("hunter2");
    expect(exec).toHaveBeenCalledTimes(1);
  });

  it("reports probes that all time out as a timeout", async () => {
    const exec = vi.fn(async (_file: string, _args: string[]) =>
      execResult({ ok: false, timedOut: true, stdout: "NPM_TOKEN=hunter2" }));
    const { manager } = setup({ exec });
    const result = await manager.applyUpdate({ confirm: true });
    expect(result).toMatchObject({ ok: false, status: "failed", command: "opencode plugin update oc-studio" });
    expect(result.message).toContain("Timed out");
    expect(result.message).not.toContain("hunter2");
    expect(updateCalls(exec)).toEqual([]);
  });

  it("stops probing once the total discovery budget is spent", async () => {
    const timeouts: number[] = [];
    let context!: ReturnType<typeof setup>;
    const exec = vi.fn(async (_file: string, _args: string[], options?: { timeoutMs?: number }) => {
      timeouts.push(options!.timeoutMs!);
      context.clock.now += 4_000;
      return execResult({ stdout: "1.15.7" });
    });
    context = setup({ exec, env: { PATH: "/a:/b:/c:/d:/e:/f" }, existsSync: (path) => path.endsWith("/opencode") });
    const result = await context.manager.applyUpdate({ confirm: true });
    expect(timeouts).toEqual([5_000, 5_000, 5_000, 3_000]);
    expect(result.message).toContain("Timed out");
  });

  it("gives the probe no secrets", async () => {
    const { manager, exec } = setup({
      env: { PATH: "/usr/bin", OPENCODE_PASSWORD: "client", OPENCODE_SERVER_PASSWORD: "server", NPM_TOKEN: "t" },
    });
    await manager.applyUpdate({ confirm: true });
    const options = exec.mock.calls[0]![2 as never] as unknown as { env: NodeJS.ProcessEnv; preserveEnvKeys?: string[] };
    expect(scrubSecretEnv(options.env, options.preserveEnvKeys)).toEqual({ PATH: "/usr/bin" });
  });

  it.each(["opencode v2.6.7", "v2.6.7"])("skips a 1.x CLI for a later V2 one on PATH (%s)", async (version) => {
    const later = "/opt/v2/opencode";
    const exec = versioned({ [STALE]: "opencode 1.15.7", [later]: version });
    const { manager } = setup({
      exec,
      env: { PATH: "/usr/bin:/opt/v2" },
      existsSync: (path) => path === STALE || path === later,
    });
    expect((await manager.applyUpdate({ confirm: true })).status).toBe("updated");
    expect(probed(exec)).toEqual([STALE, later]);
    expect(updatedWith(exec)).toEqual([later]);
  });

  it("reads the version from stderr when stdout has none", async () => {
    const exec = vi.fn(async (_file: string, args: string[]) =>
      execResult(args[0] === "--version" ? { stderr: "opencode v2.6.7" } : {}));
    const { manager } = setup({ exec });
    expect((await manager.applyUpdate({ confirm: true })).status).toBe("updated");
  });

  it.each([
    ["only 1.x exists", { stdout: "1.15.7" }],
    ["the probe fails", { ok: false, status: 1, stdout: "2.6.7" }],
    ["the version is unreadable", { stdout: "NPM_TOKEN=hunter2" }],
  ])("refuses to update when %s", async (_label, answer) => {
    const exec = vi.fn(async (_file: string, _args: string[]) => execResult(answer));
    const { manager } = setup({ exec });
    const result = await manager.applyUpdate({ confirm: true });
    expect(result).toMatchObject({ ok: false, status: "failed", command: "opencode plugin update oc-studio" });
    expect(result.message).toContain("OpenCode 2");
    expect(JSON.stringify(result)).not.toContain("hunter2");
    expect(updateCalls(exec)).toEqual([]);
  });

  it("probes with the hardened environment and a short timeout, preserving no secrets", async () => {
    const controller = new AbortController();
    const { manager, exec } = setup({
      signal: controller.signal,
      env: { PATH: `.:${WORKSPACE}/bin:/usr/bin`, NODE_OPTIONS: "--require=/tmp/x.js", OPENCODE_PASSWORD: "client" },
    });
    await manager.applyUpdate({ confirm: true });
    expect(exec).toHaveBeenNthCalledWith(1, STALE, ["--version"], {
      env: { PATH: "/usr/bin", OPENCODE_PASSWORD: "client" }, cwd: tmpdir(), timeoutMs: 5_000,
      signal: controller.signal,
    });
  });

  it("probes each binary once, ignoring case on Windows", async () => {
    const exec = versioned({});
    const host = "C:\\npm\\OpenCode.EXE";
    const { manager } = setup({ ...win, exec, execPath: host, existsSync: winExists(host) });
    await manager.applyUpdate({ confirm: true });
    expect(probed(exec).map((file) => file.toLowerCase())).toEqual([host.toLowerCase()]);
  });

  it("never executes a workspace host, Desktop or PATH binary", async () => {
    const host = `${WORKSPACE}/host/opencode`;
    const desktopHome = `${WORKSPACE}/home`;
    const exec = versioned({});
    const { manager } = setup({
      exec,
      execPath: host,
      homeDir: desktopHome,
      env: { PATH: `${WORKSPACE}/node_modules/.bin` },
      readDir: () => ["2.6.7"],
      existsSync: () => true,
    });
    expect((await manager.applyUpdate({ confirm: true })).status).toBe("failed");
    expect(exec).not.toHaveBeenCalled();
  });
});

describe("v-prefixed pins", () => {
  it.each([
    ["the config", { files: { [GLOBAL_CONFIG]: '{ "plugins": ["oc-studio@v0.2.5"] }' } }],
    ["the host list", { listPlugins: listed("oc-studio@v0.2.5") }],
  ])("refuses to update a pin from %s", async (_label, overrides) => {
    const { manager, exec } = setup(overrides);
    const result = await manager.applyUpdate({ confirm: true });
    expect(result).toMatchObject({ ok: false, status: "pinned" });
    expect(result.message).toContain("oc-studio@v0.2.5");
    expect(exec).not.toHaveBeenCalled();
  });
});

describe("failed update hints", () => {
  it.each([
    ["stderr", "Error: Plugin is not configured: oc-studio", "not found in the active OpenCode server config"],
    ["stderr", "Server at http://x requires a password; set OPENCODE_PASSWORD", "authentication was rejected"],
    ["stdout", "UnauthorizedError", "authentication was rejected"],
    ["stderr", "EACCES: permission denied", "file or cache lock, or a permission issue"],
    ["stderr", "EPERM: operation not permitted", "file or cache lock, or a permission issue"],
    ["stderr", "EBUSY: resource busy", "file or cache lock, or a permission issue"],
  ])("classifies %s output %s without echoing it", async (stream, output, hint) => {
    const exec = opencodeExec({ ok: false, status: 1, [stream]: `${output} NPM_TOKEN=hunter2` });
    const { manager } = setup({ exec, listPlugins: listed("oc-studio@latest") });
    const result = await manager.applyUpdate({ confirm: true });
    expect(result).toMatchObject({ status: "failed", command: "opencode plugin update oc-studio@latest" });
    expect(result.message).toContain(hint);
    expect(result.message).toContain('Run "opencode plugin update oc-studio@latest" in a terminal.');
    expect(JSON.stringify(result)).not.toContain("hunter2");
    expect(JSON.stringify(result)).not.toContain(output);
  });
});

describe("plugin update RPC", () => {
  function handlersFor(pluginUpdate?: ReturnType<typeof createPluginUpdateManager>) {
    const config = createDefaultConfig();
    const path = "/global/oc-studio.json";
    const emitState = vi.fn(async (_sessionID: string) => undefined);
    const handlers = createServerHandlers({
      ctx: { session: { get: async () => ({}) } } as never,
      config,
      loaded: { config, warnings: [], configPaths: { global: path, loaded: [path] }, globalPath: path, loadedPaths: [path] },
      effortState: new EffortStateManager(),
      getModelCatalog: async () => [],
      workspaceDir: WORKSPACE,
      emitState,
      emitPreview: async () => undefined,
      ...(pluginUpdate ? { pluginUpdate } : {}),
    });
    return { handlers, emitState };
  }

  it("declares the method and state field", () => {
    const method = OcStudioRpc.methods.updatePlugin as unknown as {
      input: { required: string[]; properties: Record<string, unknown>; additionalProperties: boolean };
    };
    expect(method.input.required).toEqual(["sessionID", "confirm"]);
    expect(method.input.properties.sessionID).toEqual({ type: "string", minLength: 1 });
    expect(method.input.additionalProperties).toBe(false);
    const state = OcStudioRpc.methods.getState.output as unknown as { properties: Record<string, unknown> };
    expect(state.properties.pluginUpdate).toBeDefined();
  });

  it("includes the status in getState and forwards refresh", async () => {
    const { manager, fetchImpl } = setup();
    const { handlers } = handlersFor(manager);
    const state = await handlers.getState({ sessionID: "s1", refresh: true });
    expect(state.pluginUpdate).toMatchObject({ current: "0.2.4", latest: "0.3.0", updateAvailable: true });
    expect(fetchImpl).toHaveBeenCalledTimes(1);
  });

  it("omits the status and refuses updates without a manager", async () => {
    const { handlers } = handlersFor();
    expect("pluginUpdate" in (await handlers.getState({ sessionID: "s1" }))).toBe(false);
    expect(await handlers.updatePlugin({ sessionID: "s1", confirm: true })).toMatchObject({
      ok: false, status: "unsupported",
    });
  });

  it("emits state only after a successful confirmed update", async () => {
    const { manager, exec } = setup();
    const { handlers, emitState } = handlersFor(manager);
    expect((await handlers.updatePlugin({ sessionID: "s1", confirm: false })).ok).toBe(false);
    expect(emitState).not.toHaveBeenCalled();
    expect(exec).not.toHaveBeenCalled();
    expect((await handlers.updatePlugin({ sessionID: "s1", confirm: true })).status).toBe("updated");
    expect(emitState).toHaveBeenCalledWith("s1");
  });
});
