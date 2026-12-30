import { readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { runInNewContext } from "node:vm";
import { describe, expect, it } from "vitest";

const guiDir = join(dirname(fileURLToPath(import.meta.url)), "..", "gui-experimental");

function loadCache(): any {
  const cache = new Map<string, any>();
  const load = (file: string): any => {
    if (cache.has(file)) return cache.get(file);
    const mod = { exports: {} as any };
    runInNewContext(readFileSync(file, "utf8"), {
      module: mod, exports: mod.exports, console, setTimeout, clearTimeout,
      require: (id: string) => load(resolve(dirname(file), id))
    }, { filename: file });
    cache.set(file, mod.exports);
    return mod.exports;
  };
  return load(join(guiDir, "shell", "media-cache.js"));
}

function setup(workspace = true) {
  const status: Record<string, string> = {};
  const calls = { state: [] as string[], loads: 0 };
  const load = (tier: string) => (_src: string, options: { maxSize: number }) => {
    calls.loads += 1;
    return tier + ":" + options.maxSize;
  };
  const images: any = {
    Load: load("url"),
    State: (handle: string) => { calls.state.push(handle); return { status: status[handle] || "loaded" }; },
    Release: () => undefined
  };
  if (workspace) images.LoadWorkspace = load("ws");
  const host: any = { state: { sessionId: "s1" }, svc: () => images, thumbFor: () => "host-thumb" };
  return { cache: loadCache(), host, status, calls };
}
const flush = () => new Promise((done) => setTimeout(done, 0));

function budgetSetup() {
  const status = new Map<string, { status: string; error?: string }>();
  const loads: string[] = [];
  const released: string[] = [];
  const load = (_src: string, options: { maxSize: number }) => {
    const handle = `h${loads.length + 1}:${options.maxSize}`;
    loads.push(handle);
    return handle;
  };
  const images = {
    Load: load,
    LoadWorkspace: load,
    State: (handle: string) => status.get(handle) || { status: "loaded" },
    Release: (handle: string) => { released.push(handle); }
  };
  let fired = 0;
  const host: any = { state: { sessionId: "s1" }, svc: () => images, fire: () => { fired += 1; } };
  const evict = (handle: string) => status.set(handle, { status: "failed", error: "no such image" });
  return { cache: loadCache(), host, status, loads, released, evict, fired: () => fired };
}

describe("viewImage host budget eviction", () => {
  it.each([["thumb", 256], ["full", 2048], ["progressive", 2048]] as const)("drops an evicted %s handle and recovers with one reload", async (mode, size) => {
    const env = budgetSetup();
    env.cache.viewImage(env.host, "exports/a.png", mode);
    await flush();
    env.evict(`h1:${size}`);
    expect(env.cache.viewImage(env.host, "exports/a.png", mode)).toMatchObject({ handle: null, loading: true });
    expect(env.cache.viewImage(env.host, "exports/a.png", mode)).toMatchObject({ handle: null, loading: true });
    expect(env.loads).toHaveLength(1);
    await flush();
    expect(env.cache.viewImage(env.host, "exports/a.png", mode)).toMatchObject({ handle: `h2:${size}`, loading: false });
    expect(env.loads).toHaveLength(2);
    expect(env.released).toEqual([]);
  });

  it.each(["thumb", "full", "progressive"] as const)("never loops when a %s handle keeps being evicted, until release", async (mode) => {
    const env = budgetSetup();
    const draw = async () => {
      const view = env.cache.viewImage(env.host, "exports/a.png", mode);
      if (view.handle) env.evict(view.handle);
      await flush();
      return view;
    };
    for (let i = 0; i < 8; i += 1) await draw();
    expect(env.loads).toHaveLength(2);
    expect(env.fired()).toBe(2);
    expect(await draw()).toMatchObject({ handle: null, loading: false });
    env.cache.release(env.host.svc);
    await draw();
    expect(env.loads).toHaveLength(3);
  });

  it("reloads an evicted host-loader handle at most once", async () => {
    const env = budgetSetup();
    const own: string[] = [];
    const images = { State: env.host.svc().State };
    env.host.svc = () => images;
    env.host.thumbFor = () => { own.push(`host${own.length + 1}`); return own[own.length - 1]; };
    const view = () => env.cache.viewImage(env.host, "exports/a.png", "thumb");
    view();
    await flush();
    expect(view()).toMatchObject({ handle: "host1", loading: false });
    env.evict("host1");
    expect(view()).toMatchObject({ handle: null, loading: true });
    await flush();
    expect(view()).toMatchObject({ handle: "host2", loading: false });
    env.evict("host2");
    for (let i = 0; i < 6; i += 1) {
      expect(view()).toMatchObject({ handle: null, loading: false });
      await flush();
    }
    expect(own).toEqual(["host1", "host2"]);
    expect(env.fired()).toBe(2);
    expect(env.loads).toEqual([]);
  });

  it("bounds reloading an evicted stand-in thumbnail while the full image loads", async () => {
    const env = budgetSetup();
    env.status.set("h1:2048", { status: "loading" });
    const view = () => env.cache.viewImage(env.host, "exports/a.png", "progressive");
    expect(view()).toMatchObject({ handle: null, loading: true });
    await flush();
    expect(view()).toMatchObject({ handle: "h2:256", loading: false });
    env.evict("h2:256");
    expect(view()).toMatchObject({ handle: "h1:2048", loading: false });
    await flush();
    expect(view()).toMatchObject({ handle: "h3:256", loading: false });
    env.evict("h3:256");
    for (let i = 0; i < 6; i += 1) {
      expect(view()).toMatchObject({ handle: "h1:2048", loading: false });
      await flush();
    }
    expect(env.loads).toEqual(["h1:2048", "h2:256", "h3:256"]);
    expect(env.fired()).toBe(2);
    expect(env.released).toEqual([]);
  });

  it("does not reload a real decode failure", async () => {
    const env = budgetSetup();
    env.cache.viewImage(env.host, "exports/a.png", "thumb");
    await flush();
    env.status.set("h1:256", { status: "failed", error: "decode failed" });
    for (let i = 0; i < 3; i += 1) {
      expect(env.cache.viewImage(env.host, "exports/a.png", "thumb")).toMatchObject({ handle: null, loading: false });
      await flush();
    }
    expect(env.loads).toHaveLength(1);
  });
});

describe("viewImage decode status", () => {
  it.each([
    ["thumb", true, "ws:256"], ["full", true, "ws:2048"], ["progressive", true, "ws:2048"], ["thumb", false, "host-thumb"]
  ] as const)("subscribes to a cached %s handle and hides a failed decode (workspace loader: %s)", async (mode, workspace, handle) => {
    const env = setup(workspace);
    env.cache.viewImage(env.host, "exports/a.png", mode);
    await flush();
    const loads = env.calls.loads;
    env.calls.state.length = 0;
    expect(env.cache.viewImage(env.host, "exports/a.png", mode)).toMatchObject({ handle, loading: false });
    expect(env.calls.state).toContain(handle);
    env.status[handle] = "failed";
    expect(env.cache.viewImage(env.host, "exports/a.png", mode)).toMatchObject({ handle: null, loading: false });
    await flush();
    expect(env.calls.loads).toBe(loads);
  });

  it("never offers a failed thumbnail as the progressive stand-in", async () => {
    const env = setup();
    env.cache.viewImage(env.host, "a.png", "thumb");
    await flush();
    env.status["ws:256"] = "failed";
    expect(env.cache.viewImage(env.host, "a.png", "progressive")).toMatchObject({ handle: null, loading: true });
    await flush();
    env.status["ws:2048"] = "loading";
    expect(env.cache.viewImage(env.host, "a.png", "progressive")).toMatchObject({ handle: "ws:2048", loading: false });
  });
});
