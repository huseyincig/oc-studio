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
