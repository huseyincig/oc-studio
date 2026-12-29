/** npm release check and the user-confirmed `opencode plugin update` for the installed package. */
import { homedir, tmpdir } from "node:os";
import { dirname, posix, resolve as resolveNativePath, win32 } from "node:path";
import { isMonorepoCheckout } from "./bundled-mcps.js";
import { parseJsonc } from "./doctor/doctor-jsonc.js";
import { isProjectConfigPathConfined, opencodeConfigCandidates } from "./doctor/doctor-opencode-paths.js";
import { pathApiFor } from "./doctor/doctor-path.js";
import { commandMatches, getEnvValue, refreshWindowsPathDirs, scrubInstallerEnv } from "./doctor/doctor-proc.js";
import { createDoctorDeps } from "./doctor/doctor-types.js";
import type { DoctorDeps, DoctorExecOptions } from "./doctor/doctor-types.js";
import { downloadBufferWithPolicy } from "./doctor/doctor-video-download.js";
import { compareVersions } from "./doctor/upstream-manifest.js";
import { isDirWithin } from "./hyperframes-locator.js";
import { canonicalizeWithExistingParents, isCanonicalPathInside } from "./path-containment.js";
import { binaryExtraDirs } from "./tool-surfaces-clip.js";

export interface PluginUpdateStatus {
  current: string;
  latest?: string;
  updateAvailable: boolean;
  installKind: "npm" | "source";
  pinnedSpec?: string;
  restartRequired?: boolean;
  checkedAt?: string;
}

export interface UpdatePluginOutput {
  ok: boolean;
  status: "updated" | "up_to_date" | "pinned" | "unsupported" | "in_progress" | "failed";
  current?: string;
  latest?: string;
  restartRequired?: boolean;
  command?: string;
  message: string;
}

export interface PluginUpdateManagerOptions
  extends Partial<Pick<DoctorDeps,
    "platform" | "homeDir" | "env" | "fetchImpl" | "exec" | "existsSync" | "readText" | "readDir" | "signal">> {
  packageRoot: string;
  workspaceDir: string;
  /** The running host executable; defaults to `process.execPath`. */
  execPath?: string;
  now?: () => number;
  onUpdateAvailable?: () => void;
  /** The host's plugin list, which carries the specifier OC-Studio was actually loaded from. */
  listPlugins?: () => Promise<unknown>;
}

export interface PluginUpdateManager {
  /** Returns the cached status; `refresh` waits briefly for a new registry answer. */
  getStatus(input?: { refresh?: boolean }): Promise<PluginUpdateStatus>;
  checkNow(): Promise<PluginUpdateStatus>;
  applyUpdate(input: { confirm: boolean }): Promise<UpdatePluginOutput>;
}

const REGISTRY_HOST = "registry.npmjs.org";
const REGISTRY_URL = `https://${REGISTRY_HOST}/oc-studio/latest`;
const SUCCESS_TTL_MS = 6 * 60 * 60 * 1000;
const FAILURE_TTL_MS = 5 * 60 * 1000;
const REFRESH_DEBOUNCE_MS = 30_000;
const REFRESH_WAIT_MS = 2_500;
const PIN_TTL_MS = 30_000;
const MAX_SPEC_CHARS = 80;
const PLUGIN_LIST_WAIT_MS = 2_500;
const DEFAULT_TARGET = "oc-studio";
const VERSION_PROBE_MS = 5_000;
const DISCOVERY_BUDGET_MS = 15_000;
/** A whole output line, so warnings and IP addresses are never read as the CLI's version. */
const CLI_VERSION = /^\s*(?:opencode(?:-cli)?\s+)?v?(\d+)\.\d+\.\d+(?:[-+][0-9A-Za-z.+-]+)?\s*$/im;
const DESKTOP_CHANNELS = ["rune-opencode.stable", "rune-opencode.dev", "rune-opencode"] as const;
const BUILD_VERSION = /^(\d+\.\d+\.\d+)/;
const MAX_BUILDS_PER_CHANNEL = 5;
const DISCOVERY_FAILURES = {
  cancelled: "The update was cancelled while looking for an OpenCode 2 command.",
  timed_out: "Timed out while checking for an OpenCode 2 command.",
  not_found: "An OpenCode 2 command was not found.",
} as const;
const SEMVER = /^\d+\.\d+\.\d+(-[0-9A-Za-z.-]+)?$/;
const PINNED_SPEC = /^oc-studio@v?\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?$/;
const UPDATE_TARGET = /^oc-studio(?:@[0-9A-Za-z._-]+)?$/;
const SERVER_PASSWORD_KEYS = ["OPENCODE_PASSWORD", "OPENCODE_SERVER_PASSWORD"] as const;

/** Static notes only: CLI output may repeat registry credentials and is never echoed. */
const FAILURE_HINTS: ReadonlyArray<readonly [RegExp, string]> = [
  [/Plugin is not configured/i, "OC-Studio was not found in the active OpenCode server config for this workspace."],
  [/requires a password|UnauthorizedError/i, "OpenCode server authentication was rejected."],
  [/\b(?:EACCES|EPERM|EBUSY)\b/, "A file or cache lock, or a permission issue, blocked the update."],
];

const commandFor = (target: string): string => `opencode plugin update ${target}`;
const isUpdateTarget = (spec: string): boolean => spec.length <= MAX_SPEC_CHARS && UPDATE_TARGET.test(spec);

function isNewer(candidate: string, reference: string): boolean {
  return compareVersions(candidate, reference) === 1;
}

function installedVersion(deps: DoctorDeps): string {
  try {
    const text = deps.readText(pathApiFor(deps.platform, deps.packageRoot).join(deps.packageRoot, "package.json"));
    const version = (JSON.parse(text ?? "") as { version?: unknown }).version;
    return typeof version === "string" ? version : "";
  } catch {
    return "";
  }
}

/** Plugin specifiers from every global and project OpenCode config, project first. */
function* configuredSpecs(deps: DoctorDeps): Generator<string, void> {
  const candidates = opencodeConfigCandidates(deps, "all");
  const api = pathApiFor(deps.platform, deps.workspaceDir);
  const rootConfigs = ["opencode.json", "opencode.jsonc"]
    .map((name) => api.join(deps.workspaceDir, name))
    .filter((path) => isProjectConfigPathConfined(deps, path));
  for (const path of [...candidates.project, ...rootConfigs, ...candidates.global]) {
    try {
      const text = deps.readText(path);
      if (text === undefined) continue;
      const config = parseJsonc(text) as { plugins?: unknown; plugin?: unknown } | null;
      for (const plugins of [config?.plugins, config?.plugin]) {
        if (!Array.isArray(plugins)) continue;
        for (const entry of plugins) {
          const raw: unknown = typeof entry === "string" ? entry : (entry as { package?: unknown } | null)?.package;
          if (typeof raw === "string") yield raw.trim();
        }
      }
    } catch {
      // An unreadable or malformed config names no plugin.
    }
  }
}

/** The exact-version `oc-studio` spec from any global or project OpenCode config. */
function findPinnedSpec(deps: DoctorDeps): string | undefined {
  for (const spec of configuredSpecs(deps)) {
    if (PINNED_SPEC.test(spec)) return spec.slice(0, MAX_SPEC_CHARS);
  }
  return undefined;
}

/** The safe specifier of the active `oc-studio` package in a `ctx.plugin.list()` answer. */
function listedTarget(answer: unknown): string | undefined {
  const data = Array.isArray(answer) ? answer : (answer as { data?: unknown } | null | undefined)?.data;
  if (!Array.isArray(data)) return undefined;
  for (const entry of data) {
    const info = entry as {
      id?: unknown;
      source?: { type?: unknown; target?: unknown };
      state?: { status?: unknown };
    } | null;
    if (info?.id !== "oc-studio" || info.source?.type !== "package") continue;
    if (info.state !== undefined && info.state.status !== "active") continue;
    const target = info.source.target;
    if (typeof target === "string" && isUpdateTarget(target)) return target;
  }
  return undefined;
}

/**
 * `opencode plugin update` matches its argument literally against the configured specifier, so
 * prefer what the host says it loaded, then what the config files declare.
 */
async function resolveUpdateTarget(deps: DoctorDeps, listPlugins?: () => Promise<unknown>): Promise<string> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    const answer = await Promise.race([
      listPlugins?.(),
      new Promise<undefined>((resolve) => {
        timer = setTimeout(() => resolve(undefined), PLUGIN_LIST_WAIT_MS);
        timer.unref?.();
      }),
    ]);
    const target = listedTarget(answer);
    if (target !== undefined) return target;
  } catch {
    // Hosts without a usable plugin list fall back to the config files.
  } finally {
    clearTimeout(timer);
  }
  for (const spec of configuredSpecs(deps)) {
    if (isUpdateTarget(spec)) return spec;
  }
  return DEFAULT_TARGET;
}

/**
 * Anything located in, or linking into, the workspace is client content, not the OpenCode CLI.
 * A workspace holding `$HOME` still trusts the known user-global install dirs.
 */
function isWorkspaceBinary(deps: DoctorDeps, file: string): boolean {
  // A Windows-rooted path on a POSIX filesystem cannot name anything in the workspace.
  if (process.platform !== "win32" && /^[A-Za-z]:[\\/]/.test(file)) return false;
  const canonicalPath = (path: string): string => {
    const canonical = canonicalizeWithExistingParents(path) ?? resolveNativePath(path);
    return deps.platform === "win32" || deps.platform === "darwin" ? canonical.toLowerCase() : canonical;
  };
  const root = canonicalPath(deps.workspaceDir);
  const within = (path: string): boolean => isCanonicalPathInside(root, path);
  const resolved = resolveNativePath(deps.workspaceDir, file);
  const parent = canonicalPath(dirname(resolved));
  if (within(canonicalPath(homedir())) && binaryExtraDirs(deps.platform).some((dir) => canonicalPath(dir) === parent)) {
    return false;
  }
  return isDirWithin(resolved, resolveNativePath(deps.workspaceDir)) || within(parent) || within(canonicalPath(resolved));
}

/**
 * The CLI runs inside the workspace, so its PATH must not resolve helpers from there: drops empty,
 * relative and workspace entries, keeping the variable's original name.
 */
function sanitizeChildPath(deps: DoctorDeps, env: NodeJS.ProcessEnv): NodeJS.ProcessEnv {
  const windows = deps.platform === "win32";
  const api = windows ? win32 : posix;
  const delimiter = windows ? ";" : ":";
  const result = { ...env };
  for (const [key, value] of Object.entries(env)) {
    if ((windows ? key.toUpperCase() : key) !== "PATH" || value === undefined) continue;
    const safe = value.split(delimiter).filter((entry) => {
      const dir = entry.trim().replace(/^"(.*)"$/, "$1");
      // `_` stands for any executable looked up in this directory.
      return api.isAbsolute(dir) && !isWorkspaceBinary(deps, api.join(dir, "_"));
    });
    // An empty PATH means the current directory on POSIX; an absent one means the system default.
    if (safe.length > 0) result[key] = safe.join(delimiter);
    else delete result[key];
  }
  return result;
}

/** Orders build directories such as `2.6.7-x64-<hash>` newest first; unversioned names go last. */
function newestBuildFirst(a: string, b: string): number {
  const left = BUILD_VERSION.exec(a)?.[1];
  const right = BUILD_VERSION.exec(b)?.[1];
  if (left === undefined || right === undefined) return Number(left === undefined) - Number(right === undefined);
  return compareVersions(right, left) ?? 0;
}

/** Installed Desktop CLIs: the newest versioned builds of each channel, then the app's bundled copy. */
function desktopClis(deps: DoctorDeps): string[] {
  const windows = deps.platform === "win32";
  const api = pathApiFor(deps.platform, deps.homeDir);
  const name = windows ? "opencode-cli.exe" : "opencode-cli";
  const dataDirs: string[] = [];
  const bundled: string[] = [];
  if (windows) {
    const local = getEnvValue(deps.env, "LOCALAPPDATA") || api.join(deps.homeDir, "AppData", "Local");
    dataDirs.push(getEnvValue(deps.env, "APPDATA") || api.join(deps.homeDir, "AppData", "Roaming"), local);
    bundled.push(api.join(local, "Programs", "ai.opencode.desktop", name));
  } else if (deps.platform === "darwin") {
    dataDirs.push(api.join(deps.homeDir, "Library", "Application Support"));
    for (const apps of ["/Applications", api.join(deps.homeDir, "Applications")]) {
      bundled.push(api.join(apps, "OpenCode.app", "Contents", "Resources", name));
    }
  } else {
    const xdg = getEnvValue(deps.env, "XDG_DATA_HOME");
    dataDirs.push(xdg && api.isAbsolute(xdg) ? xdg : api.join(deps.homeDir, ".local", "share"));
  }
  const versioned = dataDirs.filter((dir) => api.isAbsolute(dir)).flatMap((dataDir) =>
    DESKTOP_CHANNELS.flatMap((channel) => {
      const root = api.join(dataDir, channel, "cli");
      return [...deps.readDir(root)]
        .sort(newestBuildFirst)
        .map((build) => api.join(root, build, name))
        .filter((file) => deps.existsSync(file))
        .slice(0, MAX_BUILDS_PER_CHANNEL);
    }));
  return [...versioned, ...bundled.filter((file) => api.isAbsolute(file) && deps.existsSync(file))];
}

/** Possible CLIs in order of preference: the running host, Desktop-managed installs, then PATH. */
async function* opencodeCandidates(deps: DoctorDeps, execPath: string): AsyncGenerator<string, void> {
  const windows = deps.platform === "win32";
  const hostName = pathApiFor(deps.platform, execPath).basename(execPath);
  const isHostCli = windows ? /^opencode(?:-cli)?(?:\.exe)?$/i : /^opencode(?:-cli)?$/;
  if (isHostCli.test(hostName) && deps.existsSync(execPath)) yield execPath;
  yield* desktopClis(deps);
  const extraDirs = windows ? await refreshWindowsPathDirs(deps.exec, deps.env, deps.signal) : [];
  yield* commandMatches("opencode", { platform: deps.platform, env: deps.env, existsSync: deps.existsSync, extraDirs });
}

/** `plugin update` needs OpenCode 2; a failed or unreadable `--version` answer rejects the binary. */
async function probeVersion(
  deps: DoctorDeps,
  file: string,
  options: DoctorExecOptions,
): Promise<"v2" | "rejected" | "timed_out"> {
  try {
    const result = await deps.exec(file, ["--version"], options);
    if (result.timedOut) return "timed_out";
    const version = CLI_VERSION.exec(result.stdout) ?? CLI_VERSION.exec(result.stderr);
    return result.ok && Number(version?.[1]) >= 2 ? "v2" : "rejected";
  } catch {
    return "rejected";
  }
}

type Discovery = { binary: string } | { binary?: undefined; reason: "cancelled" | "timed_out" | "not_found" };

/** First OpenCode 2 CLI that is not workspace content; workspace files are never executed. */
async function findOpencode(
  deps: DoctorDeps,
  execPath: string,
  options: DoctorExecOptions,
  now: () => number,
): Promise<Discovery> {
  const seen = new Set<string>();
  let remainingMs = DISCOVERY_BUDGET_MS;
  let probes = 0;
  let timeouts = 0;
  for await (const file of opencodeCandidates(deps, execPath)) {
    if (deps.signal?.aborted) break;
    const identity = deps.platform === "win32" || deps.platform === "darwin" ? file.toLowerCase() : file;
    if (seen.has(identity)) continue;
    seen.add(identity);
    if (isWorkspaceBinary(deps, file)) continue;
    if (remainingMs <= 0) return { reason: "timed_out" };
    const started = now();
    const outcome = await probeVersion(deps, file, { ...options, timeoutMs: Math.min(VERSION_PROBE_MS, remainingMs) });
    remainingMs -= now() - started;
    if (deps.signal?.aborted) break;
    if (outcome === "v2") return { binary: file };
    probes += 1;
    if (outcome === "timed_out") timeouts += 1;
  }
  if (deps.signal?.aborted) return { reason: "cancelled" };
  return { reason: probes > 0 && timeouts === probes ? "timed_out" : "not_found" };
}

export function createPluginUpdateManager(options: PluginUpdateManagerOptions): PluginUpdateManager {
  const deps = createDoctorDeps(options);
  const now = options.now ?? Date.now;
  const current = installedVersion(deps);
  const installKind = isMonorepoCheckout(deps.packageRoot, deps.existsSync, deps.platform) ? "source" : "npm";
  let latest: string | undefined;
  let checkedAt: string | undefined;
  let attemptedAt: number | undefined;
  let expiresAt = 0;
  let failed = false;
  let inFlight: Promise<void> | undefined;
  let updating = false;
  let updatedTo: string | undefined;
  let pin: { spec: string | undefined; expiresAt: number } | undefined;
  let updateCommand = commandFor(DEFAULT_TARGET);

  const restartPending = (): boolean =>
    updatedTo !== undefined && !(latest !== undefined && isNewer(latest, updatedTo));
  const updateAvailable = (): boolean => !restartPending() && latest !== undefined && isNewer(latest, current);

  const snapshot = (): PluginUpdateStatus => {
    if (installKind === "source") return { current, installKind, updateAvailable: false };
    if (!pin || now() >= pin.expiresAt) pin = { spec: findPinnedSpec(deps), expiresAt: now() + PIN_TTL_MS };
    return {
      current,
      installKind,
      updateAvailable: updateAvailable(),
      ...(latest !== undefined ? { latest } : {}),
      ...(pin.spec !== undefined ? { pinnedSpec: pin.spec } : {}),
      ...(restartPending() ? { restartRequired: true } : {}),
      ...(checkedAt !== undefined ? { checkedAt } : {}),
    };
  };

  const notify = (): void => {
    if (deps.signal?.aborted) return;
    try {
      options.onUpdateAvailable?.();
    } catch {
      // Notification is observability only.
    }
  };

  const fetchLatest = async (): Promise<void> => {
    const wasAvailable = updateAvailable();
    attemptedAt = now();
    try {
      const body = await downloadBufferWithPolicy(deps.fetchImpl, REGISTRY_URL, {
        allowedHost: (host) => host === REGISTRY_HOST,
        maxBytes: 256 * 1024,
        maxRedirects: 2,
        timeoutMs: 4_000,
        ...(deps.signal ? { signal: deps.signal } : {}),
      });
      const version = (JSON.parse(body.toString("utf8")) as { version?: unknown }).version;
      const match = typeof version === "string" && version.length <= 64 ? SEMVER.exec(version) : null;
      if (!match || (match[1] !== undefined && !current.includes("-"))) throw new Error("Unusable registry version.");
      latest = match[0];
      failed = false;
      checkedAt = new Date(now()).toISOString();
      expiresAt = now() + SUCCESS_TTL_MS;
    } catch {
      failed = true;
      expiresAt = now() + FAILURE_TTL_MS;
    }
    if (!wasAvailable && updateAvailable()) notify();
  };

  const check = (): Promise<void> => {
    if (installKind === "source" || deps.signal?.aborted) return Promise.resolve();
    inFlight ??= fetchLatest().finally(() => { inFlight = undefined; });
    return inFlight;
  };

  const recentlyChecked = (): boolean =>
    !inFlight && !failed && attemptedAt !== undefined && now() - attemptedAt < REFRESH_DEBOUNCE_MS;

  const getStatus = async (input: { refresh?: boolean } = {}): Promise<PluginUpdateStatus> => {
    if (input.refresh) {
      pin = undefined;
      if (!recentlyChecked()) {
        let timer: ReturnType<typeof setTimeout> | undefined;
        await Promise.race([
          check(),
          new Promise<void>((resolve) => {
            timer = setTimeout(resolve, REFRESH_WAIT_MS);
            timer.unref?.();
          }),
        ]);
        clearTimeout(timer);
      }
    } else if (now() >= expiresAt) {
      void check();
    }
    return snapshot();
  };

  const checkNow = async (): Promise<PluginUpdateStatus> => {
    await check();
    return snapshot();
  };

  const failure = (message: string): UpdatePluginOutput =>
    ({ ok: false, status: "failed", current, command: updateCommand, message });

  const runUpdate = async (): Promise<UpdatePluginOutput> => {
    if (installKind === "source") {
      return {
        ok: false, status: "unsupported", current,
        message: "Local source checkout cannot be updated via npm; update with git pull and npm run build.",
      };
    }
    if (!recentlyChecked()) await check();
    const targetSpec = await resolveUpdateTarget(deps, options.listPlugins);
    updateCommand = commandFor(targetSpec);
    const pinnedSpec = findPinnedSpec(deps) ?? (PINNED_SPEC.test(targetSpec) ? targetSpec : undefined);
    if (pinnedSpec !== undefined) {
      return {
        ok: false, status: "pinned", current, ...(latest !== undefined ? { latest } : {}),
        message: `OC-Studio is pinned to ${pinnedSpec} in OpenCode config. Change it to "oc-studio" to update automatically via OpenCode.`,
      };
    }
    if (failed || latest === undefined || current === "") {
      return failure("Could not compare the installed version with the npm registry. Try again later.");
    }
    if (!isNewer(latest, updatedTo ?? current)) {
      return {
        ok: true, status: "up_to_date", current, latest,
        ...(restartPending() ? { restartRequired: true } : {}),
        message: restartPending()
          ? "OC-Studio is already updated. Reload the plugin or restart OpenCode to activate."
          : "OC-Studio is up to date.",
      };
    }
    const target = latest;
    const childEnv = {
      ...sanitizeChildPath(deps, scrubInstallerEnv(deps.env)),
      ...(deps.platform === "win32" ? { NoDefaultCurrentDirectoryInExePath: "1" } : {}),
    };
    const childOptions: DoctorExecOptions = { env: childEnv, ...(deps.signal ? { signal: deps.signal } : {}) };
    const found = await findOpencode(
      deps, options.execPath ?? process.execPath, { ...childOptions, cwd: tmpdir() }, now,
    );
    if (found.binary === undefined) {
      return failure(`${DISCOVERY_FAILURES[found.reason]} Run "${updateCommand}" with OpenCode 2 in a terminal.`);
    }
    const serverPassword = getEnvValue(deps.env, "OPENCODE_SERVER_PASSWORD");
    const password = getEnvValue(deps.env, "OPENCODE_PASSWORD") || serverPassword;
    // CLI output is never returned: it may repeat registry credentials.
    const result = await deps.exec(found.binary, ["plugin", "update", targetSpec], {
      ...childOptions,
      // The server resolves configured plugins for the CLI's directory.
      cwd: deps.existsSync(deps.workspaceDir) ? deps.workspaceDir : tmpdir(),
      env: {
        ...childEnv,
        ...(password ? { OPENCODE_PASSWORD: password } : {}),
        ...(serverPassword ? { OPENCODE_SERVER_PASSWORD: serverPassword } : {}),
      },
      preserveEnvKeys: SERVER_PASSWORD_KEYS,
      timeoutMs: 120_000,
    });
    if (!result.ok) {
      const reason = result.timedOut ? "timed out" : result.aborted ? "was cancelled" : `failed (exit code ${result.status ?? "unknown"})`;
      const output = `${result.stderr}\n${result.stdout}\n${result.errorCode ?? ""}`;
      const hint = FAILURE_HINTS.find(([pattern]) => pattern.test(output))?.[1];
      return failure(`The update command ${reason}.${hint ? ` ${hint}` : ""} Run "${updateCommand}" in a terminal.`);
    }
    updatedTo = target;
    notify();
    return {
      ok: true, status: "updated", current, latest: target, restartRequired: true, command: updateCommand,
      message: "Updated oc-studio. Reload the plugin (Settings > Extensions > Plugins > Reload) or restart OpenCode to activate.",
    };
  };

  const applyUpdate = async (input: { confirm: boolean }): Promise<UpdatePluginOutput> => {
    if (input.confirm !== true) return { ok: false, status: "failed", message: "Explicit confirmation is required." };
    if (updating) {
      return { ok: false, status: "in_progress", current, message: "An OC-Studio update is already running." };
    }
    updating = true;
    updateCommand = commandFor(DEFAULT_TARGET);
    try {
      return await runUpdate();
    } catch {
      return failure(`The update could not be started. Run "${updateCommand}" in a terminal.`);
    } finally {
      updating = false;
    }
  };

  return { getStatus, checkNow, applyUpdate };
}
