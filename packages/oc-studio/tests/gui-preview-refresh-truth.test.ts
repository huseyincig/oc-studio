import { readFileSync } from "node:fs";
import { dirname, isAbsolute, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { runInNewContext } from "node:vm";
import { describe, expect, it } from "vitest";

const guiDir = join(dirname(fileURLToPath(import.meta.url)), "..", "gui-experimental");
function loadGui(entry: string, overrides: Record<string, unknown>, cache: Map<string, any>, fromDir: string = guiDir): any {
  const resolved = isAbsolute(entry) ? entry : resolve(fromDir, entry);
  if (cache.has(resolved)) return cache.get(resolved);
  const mod = { exports: {} as any };
  runInNewContext(readFileSync(resolved, "utf8"), {
    module: mod, exports: mod.exports, console, setTimeout, clearTimeout,
    require: (id: string) => {
      if (Object.prototype.hasOwnProperty.call(overrides, id)) return overrides[id];
      if (id.startsWith("./") || id.startsWith("../")) return loadGui(id, overrides, cache, dirname(resolved));
      throw new Error(`Unexpected GUI require: ${id}`);
    },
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
  for (const kind of ["badge", "row", "col", "button", "loader", "image", "box", "frame", "switch"]) ui[kind] = node(kind);
  return ui;
}
const findKey = (root: any, key: string): any => {
  if (!root || typeof root !== "object") return undefined;
  if (Array.isArray(root)) return root.map((entry) => findKey(entry, key)).find(Boolean);
  return root.props?.key === key ? root : findKey(root.children, key);
};
const fakeEditor = (): any => { let text = ""; return { Text: () => text, SetText: (value: unknown) => { text = String(value || ""); }, Version: () => 0 }; };
const liveSignal = (): any => {
  const listeners: Array<(...args: any[]) => void> = [];
  return { Version: () => 0, Connect: (fn: any) => { listeners.push(fn); return { Disconnect: () => undefined }; }, Fire: (...args: any[]) => listeners.forEach((fn) => fn(...args)) };
};
const modules = () => {
  const cache = new Map<string, any>();
  return (entry: string) => loadGui(entry, { "@opencode/ui": makeUi(), "@opencode/plugin": { defineWindow: (factory: any) => factory } }, cache);
};
function makeEnv(services: Record<string, any> = {}) {
  const load = modules();
  const all: Record<string, any> = { I18n: { T: (key: string) => key }, ...services };
  const host = load("shell/studio-host.js").createHost({ CreateSignal: liveSignal, CreateEditor: fakeEditor, GetService: (name: string) => all[name] || {} });
  return { host, load };
}
const wait = (ms = 0) => new Promise((done) => setTimeout(done, ms));
const locale = (name: string): Record<string, string> => JSON.parse(readFileSync(join(guiDir, "locales", `${name}.json`), "utf8"));

describe("oc_studio_preview reports what really happened", () => {
  const run = async (result: any, sessionId = "s1") => {
    const env = makeEnv();
    let tool: any = null;
    env.host.t = (key: string, args?: any) => `${key} ${args?.path ?? ""}`.trim();
    env.host.requestOpen = async () => result;
    const chrome = env.load("shell/init-chrome.js").registerChrome(
      { AddMcpTool: (def: any) => { tool = def; }, AddComposerPill: () => ({}), AddCommand: () => undefined, AddTitlebarItem: () => ({}), AddSettingsPage: () => undefined },
      env.host,
      { routedSessionId: () => "s1" },
    );
    const response = await tool.call({ path: "exports/card.png" }, { sessionId });
    chrome.dispose();
    return response;
  };

  it("returns a failure message and the reason when the open fails", async () => {
    const response = await run({ ok: false, normalizedPath: "exports/card.png", error: "Path is outside the workspace." });
    expect(response).toMatchObject({ ok: false, error: "Path is outside the workspace.", message: "mcp.openFailed exports/card.png" });
  });

  it("says a background preview was recorded, not opened", async () => {
    const response = await run({ ok: true, background: true, normalizedPath: "exports/card.png" }, "other");
    expect(response).toMatchObject({ ok: true, background: true, message: "mcp.recordedBackground exports/card.png" });
    expect(response).not.toHaveProperty("error");
  });

  it("reports a failed background preview as a failure", async () => {
    const response = await run({ ok: false, background: true, normalizedPath: "exports/card.png", error: "offline" }, "other");
    expect(response).toMatchObject({ ok: false, error: "offline", message: "mcp.openFailed exports/card.png" });
  });

  it("ships the new messages in both locales", () => {
    for (const name of ["en", "tr"]) {
      for (const key of ["mcp.openFailed", "mcp.recordedBackground"]) expect(locale(name)[key], `${name} ${key}`).toContain("{{path}}");
    }
  });

  it("keeps the reason when a background URL preview is rejected or unreachable", async () => {
    const replies = [
      async () => ({ ok: true, json: { output: { ok: false, normalizedPath: "https://example.com/a", error: "compareWith path is outside the workspace." } } }),
      async () => { throw new Error("connection lost"); },
    ];
    const reasons = ["compareWith path is outside the workspace.", "connection lost"];
    for (const [index, reply] of replies.entries()) {
      const env = makeEnv({ Server: { RpcAsync: reply } });
      const result = await env.host.requestOpen({ sessionId: "other", path: "https://example.com/a", background: true });
      expect(result).toMatchObject({ ok: false, background: true, error: reasons[index] });
    }
  });
});

describe("locale wording and documented key count", () => {
  it("uses one Turkish term each for the lab participant and the brand reviewer", () => {
    const values = Object.values(locale("tr")).join("\n").toLocaleLowerCase("tr");
    expect(values).not.toContain("koltu");
    expect(values).not.toContain("marka koruyucu");
  });

  it("states the live key count in every README", () => {
    const count = Object.keys(locale("en")).length;
    expect(Object.keys(locale("tr")).sort()).toEqual(Object.keys(locale("en")).sort());
    for (const file of ["../../../README.md", "../../../README.tr.md", "../README.md"]) {
      // The quoted "Verified <date>" banner keeps the number measured on that date beside the current one.
      const lines = readFileSync(join(guiDir, file), "utf8").split("\n").filter((line) => /\d+ (keys|anahtar)/.test(line));
      expect(lines.length, file).toBeGreaterThan(0);
      for (const line of lines) expect(line, file).toMatch(new RegExp(`\\b${count} (keys|anahtar|in current|güncel)`));
    }
  });
});

describe("forced server rescans", () => {
  const server = (calls: Array<{ method: string; input: any }>, legacy = false) => ({
    RpcAsync: async (_id: string, method: string, input: any) => {
      calls.push({ method, input });
      if (legacy && "refresh" in input) return { ok: false, status: 400, json: { message: "Unrecognized key: refresh" } };
      return { ok: true, json: { output: method === "listAssets" ? { workspaceRoot: "/ws", assets: [] } : { effortMode: "auto" } } };
    },
  });
  const flags = (calls: Array<{ method: string; input: any }>) => calls.map((call) => `${call.method}:${call.input.refresh === true}`);

  it("sends refresh only for the manual Refresh buttons", async () => {
    const calls: Array<{ method: string; input: any }> = [];
    const { host } = makeEnv({ Server: server(calls), System: { Now: () => 1000 } });
    const settle = async (work: () => Promise<unknown>) => { calls.length = 0; await work(); await wait(); return flags(calls); };

    expect(await settle(() => host.refresh("s1", "/ws", "srv"))).toEqual(["getState:false", "listAssets:false"]);
    expect(await settle(() => host.refresh("s1", "/ws", "srv", { silent: true }))).toEqual(["getState:false", "listAssets:false"]);
    expect(await settle(() => host.refresh("s1", "/ws"))).toEqual(["getState:true", "listAssets:true"]);
    expect(await settle(() => host.refresh("s1"))).toEqual(["getState:true", "listAssets:true"]);
    expect(await settle(() => host.refreshAssets("s1"))).toEqual(["listAssets:true"]);
    expect(await settle(() => host.refreshAssets("s1", { project: undefined }))).toEqual(["listAssets:false"]);
    expect(await settle(() => host.refresh("s1", "/ws", "srv", { silent: true, includeAssets: false }))).toEqual(["getState:false"]);
    host.state.assetKind = "video";
    expect(await settle(() => host.refreshAssets("s1"))).toEqual(["listAssets:false"]);
    expect(await settle(() => host.refreshAssets("s1"))).toEqual(["listAssets:true"]);
  });

  it("sends refresh after FileChanged and omits it on the next heartbeat", async () => {
    const calls: Array<{ method: string; input: any }> = [];
    const fileChanged = liveSignal(), disposing = liveSignal(), events = liveSignal();
    const session = { id: "s1", directory: "/ws", serverId: "srv" };
    const services: Record<string, any> = {
      Sessions: { Routed: () => session, RoutedChanged: liveSignal(), Get: () => null },
      Server: { ...server(calls), Connected: liveSignal(), OnEvent: () => events, IsLive: () => true },
      Workspace: { FileChanged: fileChanged },
      Store: { Value: (_name: string, fallback: unknown) => ({ Get: () => fallback, Set: () => undefined, Version: () => 0 }) },
      I18n: { T: (key: string) => key, Changed: liveSignal() },
      System: { Now: () => 1000 }, Layout: { PanelState: () => "visible" },
    };
    modules()("init.js")({
      CreateSignal: liveSignal, CreateEditor: fakeEditor, GetService: (name: string) => services[name] || {},
      BindHotState: () => undefined, AddPanel: () => ({ Refresh: () => undefined }), AddComposerPill: () => ({ Refresh: () => undefined }),
      AddTitlebarItem: () => ({ Refresh: () => undefined }), AddCommand: () => undefined, AddMcpTool: () => undefined, AddSettingsPage: () => undefined,
      Disposing: disposing,
    });
    await wait(30);
    expect(flags(calls)).toEqual(["getState:false", "listAssets:false"]);

    calls.length = 0;
    fileChanged.Fire("exports/card.png");
    await wait(550);
    expect(flags(calls)).toEqual(["listAssets:true"]);

    calls.length = 0;
    events.Fire({ type: "rpc.oc-studio.state.updated", data: { sessionID: "s1" } });
    await wait(300);
    expect(flags(calls)).toEqual(["getState:false", "listAssets:false"]);
    disposing.Fire();
  });

  it("falls back without the flag on a server that rejects it", async () => {
    const calls: Array<{ method: string; input: any }> = [];
    const { host } = makeEnv({ Server: server(calls, true), System: { Now: () => 1000 } });
    await host.refresh("s1", "/ws", "srv");
    calls.length = 0;
    await host.refresh("s1", "/ws");
    await wait();
    expect(flags(calls)).toEqual(["getState:true", "getState:false", "listAssets:true", "listAssets:false"]);
    expect(host.state).toMatchObject({ error: "", assetsError: "", stale: false });
  });
});

describe("render-safe document and filmstrip images", () => {
  const setup = () => {
    const loads: string[] = [];
    const env = makeEnv({
      Images: { LoadWorkspace: (path: string) => { loads.push(path); return { path }; }, State: () => ({ status: "loaded" }), Release: () => undefined },
      Audio: { Stop: () => undefined },
    });
    Object.assign(env.host.state, { sessionId: "s1", workspaceRoot: "/ws", assets: [] });
    return { env, loads };
  };

  it("loads master, companion and SVG images only after render", async () => {
    const { env, loads } = setup();
    env.host.state.assets = [{ path: "design/hero.xcf", companionPreview: "exports/hero.png" }];
    const docs = env.load("modules/previewers-docs.js");
    const cases = [
      ["design/hero.xcf", "master-companion-image", "master-companion-info"],
      ["design/logo.svg", "master-svg-image", "master-svg-missing"],
    ] as const;
    for (const [path, imageKey, fallbackKey] of cases) {
      loads.length = 0;
      const render = () => docs.renderMasterPreview({ path }, env.host, {}, "s1");
      const first = render();
      expect(loads).toEqual([]);
      expect(findKey(first, "master-loading")).toBeTruthy();
      expect(findKey(first, fallbackKey)).toBeUndefined();
      await wait();
      const second = render();
      expect(findKey(second, imageKey)?.props.image).toBeTruthy();
      expect(findKey(second, "master-loading")).toBeUndefined();
    }
  });

  it("loads filmstrip thumbnails only after render", async () => {
    const { env, loads } = setup();
    env.host.state.assets = ["exports/card-1.png", "exports/card-2.png", "exports/card-3.kra"].map((path) => ({ path }));
    const strip = env.load("modules/preview-filmstrip.js");
    const render = () => strip.renderFilmstrip(env.host, "s1", "exports/card-1.png");
    const first = render();
    expect(first).toBeTruthy();
    expect(loads).toEqual([]);
    await wait();
    expect(loads).toContain("exports/card-2.png");
    expect(findKey(render(), "preview-film-tile-1-image")?.props.image).toBeTruthy();
  });
});
