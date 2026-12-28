import { readFileSync } from "node:fs";
import { dirname, isAbsolute, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { runInNewContext } from "node:vm";
import { describe, expect, it } from "vitest";

const guiDir = join(dirname(fileURLToPath(import.meta.url)), "..", "gui-experimental");
const locale = (name: string): Record<string, string> => JSON.parse(readFileSync(join(guiDir, "locales", name), "utf8"));
const en = locale("en.json");
const tr = locale("tr.json");

function loadGui(entry: string, ui: unknown, cache: Map<string, any>, fromDir: string = guiDir): any {
  const resolved = isAbsolute(entry) ? entry : resolve(fromDir, entry);
  if (cache.has(resolved)) return cache.get(resolved);
  const mod = { exports: {} as any };
  runInNewContext(readFileSync(resolved, "utf8"), {
    module: mod, exports: mod.exports, console, setTimeout, clearTimeout,
    require: (id: string) => (id === "@opencode/ui" ? ui : loadGui(id, ui, cache, dirname(resolved))),
  }, { filename: resolved });
  cache.set(resolved, mod.exports);
  return mod.exports;
}

function makeUi(): any {
  const node = (kind: string) => (props: any, children?: any) => ({ kind, props: props || {}, children: children || [] });
  const ui: any = {
    text: (text: any, props?: any) => ({ kind: "text", props: { ...(props || {}), text }, children: [] }),
    icon: (name: any, props?: any) => ({ kind: "icon", props: { ...(props || {}), name }, children: [] }),
  };
  for (const kind of ["badge", "row", "col", "button", "progressBar"]) ui[kind] = node(kind);
  return ui;
}

const findKey = (root: any, key: string): any => {
  if (!root || typeof root !== "object") return undefined;
  if (Array.isArray(root)) return root.map((entry) => findKey(entry, key)).find(Boolean);
  return root.props?.key === key ? root : findKey(root.children, key);
};

const AVAILABLE = { current: "0.2.4", latest: "0.3.0", updateAvailable: true, installKind: "npm" };
const WIDE = { width: 520, isCompact: false, sessionId: "s1" };
const NARROW = { width: 320, isCompact: true, sessionId: "s1" };
const fakeEditor = (): any => { let text = ""; return { Text: () => text, SetText: (value: unknown) => { text = String(value || ""); } }; };

function makeEnv(options: { dialog?: any; reply?: any } = {}) {
  const calls = { rpc: [] as any[], info: [] as any[], error: [] as any[], confirms: [] as any[], fired: [] as boolean[], options: [] as any[] };
  const dialog = options.dialog === undefined
    ? { ConfirmAsync: async (spec: any) => { calls.confirms.push(spec); return true; } }
    : options.dialog;
  const reply = options.reply ?? (() => ({ ok: true, status: "updated", restartRequired: true, message: "done" }));
  let host: any;
  const services: Record<string, any> = {
    Server: { RpcAsync: async (_id: string, method: string, input: any, rpcOptions?: any) => { calls.rpc.push({ method, input: { ...input } }); calls.options.push(rpcOptions && { ...rpcOptions }); return { ok: true, json: { output: await reply(input) } }; } },
    Dialog: dialog,
    Toast: { Info: (title: string, body?: string) => calls.info.push([title, body]), Error: (title: string, body?: string) => calls.error.push([title, body]) },
    I18n: { T: (key: string, args?: any) => (args ? key + " " + JSON.stringify(args) : key) },
  };
  const ui = makeUi();
  const cache = new Map<string, any>();
  const load = (entry: string) => loadGui(entry, ui, cache);
  host = load("shell/studio-host.js").createHost({
    CreateSignal: () => ({ Version: () => 0, Fire: () => { calls.fired.push(Boolean(host?.state.pluginUpdating)); } }),
    CreateEditor: fakeEditor,
    GetService: (name: string) => services[name] || {},
  });
  host.state.sessionId = "s1";
  const header = (layout: any = WIDE) => load("shell/studio-chrome-helpers.js").buildStudioHeader(host, host.state, layout);
  return { host, calls, load, header };
}

describe("plugin update state", () => {
  it("starts empty", () => {
    const { host } = makeEnv();
    expect(host.state.pluginUpdate).toBeNull();
    expect(host.state.pluginUpdating).toBe(false);
  });

  it("normalizes valid payloads and rejects malformed ones", () => {
    const state = makeEnv().load("shell/studio-state.js");
    const full = { ...AVAILABLE, pinnedSpec: "oc-studio@0.2.4", restartRequired: false, checkedAt: "2026-12-28T00:00:00Z" };
    expect({ ...state.normalizePluginUpdate({ ...full, extra: 1 }) }).toEqual(full);
    for (const raw of [null, undefined, "x", 4, [], {}, { ...AVAILABLE, current: 2 }, { ...AVAILABLE, updateAvailable: "yes" }, { ...AVAILABLE, installKind: "zip" }]) {
      expect(state.normalizePluginUpdate(raw), JSON.stringify(raw)).toBeNull();
    }
    expect({ ...state.normalizePluginUpdate({ ...AVAILABLE, latest: 3, pinnedSpec: {}, restartRequired: "no" }) })
      .toEqual({ current: "0.2.4", updateAvailable: false, installKind: "npm" });
  });

  it("hydrates from getState and keeps the last value when the field is omitted", () => {
    const { host, load } = makeEnv();
    const state = load("shell/studio-state.js");
    state.applyServerState(host.state, { pluginUpdate: AVAILABLE }, 1, host.t);
    expect(host.state.pluginUpdate.latest).toBe("0.3.0");
    state.applyServerState(host.state, {}, 2, host.t);
    expect(host.state.pluginUpdate.latest).toBe("0.3.0");
    state.applyServerState(host.state, { pluginUpdate: { ...AVAILABLE, updateAvailable: false } }, 3, host.t);
    expect(host.state.pluginUpdate.updateAvailable).toBe(false);
  });

  it("sends a confirmed updatePlugin RPC and keeps the result fields unwrapped", async () => {
    const env = makeEnv();
    const result = await env.host.rpc.updatePlugin("s1");
    expect(env.calls.rpc).toEqual([{ method: "updatePlugin", input: { sessionID: "s1", confirm: true } }]);
    expect(result.status).toBe("updated");
    const helpers = env.load("rpc-helpers.js");
    for (const key of ["pluginUpdate", "status", "message", "restartRequired", "command", "current", "latest"]) {
      expect(helpers.RPC_RESULT_KEYS[key], key).toBe(1);
    }
  });
});

describe("updatePlugin RPC timeout", () => {
  it("allows 180 seconds with and without routing options", async () => {
    const env = makeEnv();
    await env.host.rpc.updatePlugin("s1");
    env.host.state.sessionDirectory = "/ws";
    env.host.state.sessionServer = "srv";
    await env.host.rpc.updatePlugin("s1");
    expect(env.calls.options).toEqual([{ timeout: 180 }, { directory: "/ws", server: "srv", timeout: 180 }]);
  });

  it("keeps the timeout on the rpc.unavailable retry and leaves other calls alone", async () => {
    for (const server of ["srv", ""]) {
      for (const throws of [true, false]) {
        const seen: any[] = [];
        const helpers = makeEnv().load("rpc-helpers.js");
        const rpc = helpers.createBaseRpc({
          RpcAsync: async (_id: string, _method: string, _input: any, options?: any) => {
            seen.push(options && { ...options });
            if (seen.length > 1) return { ok: true, json: { output: { ok: true } } };
            if (throws) throw new Error("rpc.unavailable");
            return { ok: false, json: { error: "rpc.unavailable" } };
          },
        }, () => ({ directory: "/ws", ...(server ? { server } : {}) }));
        await rpc.updatePlugin("s1");
        expect(seen[1]).toEqual(server ? { server, timeout: 180 } : { timeout: 180 });
      }
    }
    const env = makeEnv();
    await env.host.rpc.setEffort("s1", "auto");
    expect(env.calls.options).toEqual([undefined]);
  });
});

describe("header update control", () => {
  it("adds nothing when there is no update, or for a source checkout", () => {
    const env = makeEnv();
    const baseline = JSON.stringify(env.header());
    for (const value of [null, { ...AVAILABLE, updateAvailable: false }, { ...AVAILABLE, updateAvailable: false, installKind: "source" }, { ...AVAILABLE, installKind: "source" }]) {
      env.host.state.pluginUpdate = value;
      const tree = env.header();
      expect(findKey(tree, "studio-update-btn")).toBeUndefined();
      expect(findKey(tree, "studio-update-restart")).toBeUndefined();
      expect(JSON.stringify(tree)).toBe(baseline);
    }
  });

  it("places a compact button right after the title in wide and 320px layouts", () => {
    const env = makeEnv();
    env.host.state.pluginUpdate = AVAILABLE;
    env.host.state.brandSummary = { brandName: "Acme" };
    for (const [layout, text] of [[WIDE, 'update.button {"version":"0.3.0"}'], [NARROW, "v0.3.0"]] as const) {
      const row = findKey(env.header(layout), "studio-title-row");
      expect(row.props).toMatchObject({ wrap: true, minW: 0 });
      expect(row.children.map((child: any) => child.props.key)).toEqual(["studio-title", "studio-update-btn", "studio-brand-badge"]);
      const button = row.children[1].props;
      expect(button).toMatchObject({ text, icon: "download", size: "small", variant: "primary", shrink: false, loading: false, disabled: false });
      expect(button.label).toBe('update.tooltip {"current":"0.2.4","latest":"0.3.0"}');
      expect(button.help).toBe(button.label);
    }
  });

  it("caps a long prerelease version on the button and keeps it whole in help", () => {
    const env = makeEnv();
    const latest = "1.0.0-beta.20261228.1234567";
    env.host.state.pluginUpdate = { ...AVAILABLE, latest };
    const button = findKey(env.header(NARROW), "studio-update-btn").props;
    expect(button.text.length).toBeLessThanOrEqual(15);
    expect(button.help).toContain(latest);
  });

  it("shows a busy button while updating", () => {
    const env = makeEnv();
    env.host.state.pluginUpdate = AVAILABLE;
    env.host.state.pluginUpdating = true;
    expect(findKey(env.header(), "studio-update-btn").props).toMatchObject({ loading: true, disabled: true });
  });

  it("replaces the button with a reload badge once a restart is required", () => {
    const env = makeEnv();
    env.host.state.pluginUpdate = { ...AVAILABLE, restartRequired: true };
    // A translator that echoes the key counts as untranslated, so mark the lookups.
    env.host.t = (key: string) => "t:" + key;
    const tree = env.header(NARROW);
    expect(findKey(tree, "studio-update-btn")).toBeUndefined();
    expect(findKey(tree, "studio-update-restart").props).toMatchObject({ text: "t:update.reloadBadge", variant: "success", help: "t:update.reloadHelp" });
  });
});

describe("host.updatePlugin", () => {
  it("does nothing further when the confirmation is declined or the dialog fails", async () => {
    for (const ConfirmAsync of [async () => false, async () => { throw new Error("closed"); }]) {
      const env = makeEnv({ dialog: { ConfirmAsync } });
      env.host.state.pluginUpdate = AVAILABLE;
      await env.host.updatePlugin("s1");
      expect(env.calls.rpc).toEqual([]);
      expect(env.host.state.pluginUpdating).toBe(false);
      expect(env.host.state.pluginUpdate.updateAvailable).toBe(true);
    }
  });

  it("updates after confirmation from the header button and asks for a reload", async () => {
    const env = makeEnv();
    env.host.state.pluginUpdate = AVAILABLE;
    await findKey(env.header(), "studio-update-btn").props.onPress();
    expect(env.calls.confirms).toEqual([{
      title: "update.confirmTitle", body: 'update.confirmBody {"current":"0.2.4","latest":"0.3.0"}',
      confirmLabel: "update.confirm", cancelLabel: "update.cancel",
    }]);
    expect(env.calls.rpc).toEqual([{ method: "updatePlugin", input: { sessionID: "s1", confirm: true } }]);
    expect(env.calls.fired).toContain(true);
    expect(env.calls.fired.at(-1)).toBe(false);
    expect(env.host.state.pluginUpdate).toMatchObject({ updateAvailable: false, restartRequired: true });
    expect(env.calls.info).toEqual([["update.successTitle", "update.reloadHelp"]]);
    expect(findKey(env.header(), "studio-update-restart")).toBeTruthy();
  });

  it("proceeds on a host without a confirmation dialog", async () => {
    const env = makeEnv({ dialog: {} });
    env.host.state.pluginUpdate = AVAILABLE;
    await env.host.updatePlugin("s1");
    expect(env.calls.rpc).toHaveLength(1);
  });

  it("does not claim a reload when the server reports it is already up to date", async () => {
    const env = makeEnv({ reply: () => ({ ok: true, status: "up_to_date", message: "current" }) });
    env.host.state.pluginUpdate = AVAILABLE;
    await env.host.updatePlugin("s1");
    expect(env.host.state.pluginUpdate.updateAvailable).toBe(false);
    expect(env.host.state.pluginUpdate.restartRequired).toBeUndefined();
    expect(env.calls.info).toEqual([["update.upToDate", undefined]]);
  });

  it("explains a pinned spec without calling the server", async () => {
    const env = makeEnv();
    env.host.state.pluginUpdate = { ...AVAILABLE, pinnedSpec: "oc-studio@0.2.4" };
    await env.host.updatePlugin("s1");
    expect(env.calls.rpc).toEqual([]);
    expect(env.calls.confirms).toEqual([]);
    expect(env.calls.info).toEqual([["update.pinnedTitle", 'update.pinnedBody {"spec":"oc-studio@0.2.4","latest":"0.3.0"}']]);
  });

  it("treats an update already in progress as information, not an error", async () => {
    for (const ok of [false, true]) {
      const env = makeEnv({ reply: () => ({ ok, status: "in_progress", message: "Update already running." }) });
      env.host.state.pluginUpdate = AVAILABLE;
      await env.host.updatePlugin("s1");
      expect(env.calls.error).toEqual([]);
      expect(env.calls.info).toEqual([["studio.title", "Update already running."]]);
      expect(env.host.state.pluginUpdate).toEqual(AVAILABLE);
      expect(env.host.state.pluginUpdating).toBe(false);
    }
  });

  it("sanitizes and caps a hostile pinned spec", async () => {
    const env = makeEnv();
    const pinnedSpec = "oc-studio@\u001b[31m0.2.4\u0007\n\u0000" + "x".repeat(600);
    const normalized = env.load("shell/studio-state.js").normalizePluginUpdate({ ...AVAILABLE, pinnedSpec });
    expect(normalized.pinnedSpec.length).toBe(80);

    env.host.state.pluginUpdate = { ...AVAILABLE, pinnedSpec };
    await env.host.updatePlugin("s1");
    const spec = JSON.parse(env.calls.info[0][1].slice("update.pinnedBody ".length)).spec;
    expect(spec.startsWith("oc-studio@0.2.4 x")).toBe(true);
    expect(spec).not.toMatch(/[\u0000-\u001f\u007f]|\[31m/);
    expect(spec.length).toBeLessThanOrEqual(300);
  });

  it("reports a failed result with a sanitized message and clears the busy flag", async () => {
    const env = makeEnv({ reply: () => ({ ok: false, status: "failed", message: "npm\u001b[31m failed\n\n" + "x".repeat(600) }) });
    env.host.state.pluginUpdate = AVAILABLE;
    await env.host.updatePlugin("s1");
    const [title, body] = env.calls.error[0];
    expect(title).toBe("update.failedTitle");
    expect(body.startsWith("npm failed x")).toBe(true);
    expect(body.length).toBeLessThanOrEqual(300);
    expect(env.host.state.pluginUpdating).toBe(false);
    expect(env.host.state.pluginUpdate.updateAvailable).toBe(true);
  });

  it("reports a thrown RPC error and clears the busy flag", async () => {
    const env = makeEnv({ reply: () => { throw new Error("boom"); } });
    env.host.state.pluginUpdate = AVAILABLE;
    await env.host.updatePlugin("s1");
    expect(env.calls.error).toEqual([["update.failedTitle", "boom"]]);
    expect(env.host.state.pluginUpdating).toBe(false);
  });

  it("ignores repeat clicks while confirming or updating, and calls without update info", async () => {
    let release = (_value: unknown) => {};
    const env = makeEnv({ reply: () => new Promise((done) => { release = done; }) });
    await env.host.updatePlugin("s1");
    expect(env.calls.confirms).toEqual([]);

    env.host.state.pluginUpdate = AVAILABLE;
    const first = env.host.updatePlugin("s1");
    await env.host.updatePlugin("s1");
    await new Promise((done) => setTimeout(done, 0));
    expect(env.host.state.pluginUpdating).toBe(true);
    await env.host.updatePlugin("s1");
    expect(env.calls.confirms).toHaveLength(1);
    expect(env.calls.rpc).toHaveLength(1);
    release({ ok: true, status: "updated" });
    await first;
    expect(env.host.state.pluginUpdating).toBe(false);
  });
});

describe("update locales", () => {
  const KEYS = [
    "button", "cancel", "confirm", "confirmBody", "confirmTitle", "failedTitle", "pinnedBody", "pinnedTitle",
    "reloadBadge", "reloadHelp", "successTitle", "tooltip", "upToDate",
  ].map((name) => "update." + name);
  const placeholders = (text: string) => (text.match(/\{\{\w+\}\}/g) || []).sort();

  it("defines the same update.* keys and placeholders in EN and TR", () => {
    const keysOf = (map: Record<string, string>) => Object.keys(map).filter((key) => key.startsWith("update.")).sort();
    expect(keysOf(en)).toEqual(KEYS);
    expect(keysOf(tr)).toEqual(KEYS);
    for (const key of KEYS) {
      expect(tr[key], key).toBeTruthy();
      expect(placeholders(tr[key]), key).toEqual(placeholders(en[key]));
    }
  });
});
