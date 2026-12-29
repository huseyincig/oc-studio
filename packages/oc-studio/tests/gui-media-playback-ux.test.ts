import { readFileSync } from "node:fs";
import { dirname, isAbsolute, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { runInNewContext } from "node:vm";
import { describe, expect, it } from "vitest";

const guiDir = join(dirname(fileURLToPath(import.meta.url)), "..", "gui-experimental");
const en: Record<string, string> = JSON.parse(readFileSync(join(guiDir, "locales", "en.json"), "utf8"));
const trLocale: Record<string, string> = JSON.parse(readFileSync(join(guiDir, "locales", "tr.json"), "utf8"));
const wait = (ms = 30) => new Promise((done) => setTimeout(done, ms));
const plain = (value: unknown) => JSON.parse(JSON.stringify(value));

function makeSignal(): any {
  const listeners: Array<(...args: any[]) => any> = [];
  let version = 0;
  return {
    reads: 0,
    Version() { this.reads += 1; return version; },
    Fire: () => { version += 1; for (const fn of listeners) fn(); },
    Connect: (fn: any) => { listeners.push(fn); return { Disconnect: () => undefined }; }
  };
}

function makeUi(): any {
  const node = (kind: string) => (props: any, children?: any) => ({ kind, props: props || {}, children: children || [] });
  const ui: any = {
    text: (text: any, props?: any) => ({ kind: "text", props: { ...(props || {}), text }, children: [] }),
    icon: (name: any, props?: any) => ({ kind: "icon", props: { ...(props || {}), name }, children: [] }),
    hex: (value: any) => ({ color: String(value) })
  };
  for (const kind of ["badge", "row", "col", "box", "button", "segmented", "select", "divider", "field", "tabs", "loader", "image", "video", "slider", "dropZone", "dragItem", "frame", "splitPane", "virtualList", "canvas", "chart", "collapsible", "markdown", "code"]) ui[kind] = node(kind);
  return ui;
}

function makeLoader(ui: any = makeUi()) {
  const cache = new Map<string, any>();
  const load = (entry: string, fromDir: string = guiDir): any => {
    const resolved = isAbsolute(entry) ? entry : resolve(fromDir, entry);
    if (cache.has(resolved)) return cache.get(resolved);
    const mod = { exports: {} as any };
    runInNewContext(readFileSync(resolved, "utf8"), {
      module: mod, exports: mod.exports, console, setTimeout, clearTimeout,
      require: (id: string) => {
        if (id === "@opencode/ui") return ui;
        if (id === "@opencode/plugin") return { defineWindow: (factory: any) => factory };
        return load(id, dirname(resolved));
      }
    }, { filename: resolved });
    cache.set(resolved, mod.exports);
    return mod.exports;
  };
  return load;
}

function findAll(root: any, predicate: (node: any) => boolean, out: any[] = []): any[] {
  if (!root) return out;
  if (Array.isArray(root)) { root.forEach((entry) => findAll(entry, predicate, out)); return out; }
  if (typeof root !== "object") return out;
  if (predicate(root)) out.push(root);
  findAll(root.children, predicate, out);
  return out;
}
const byKey = (root: any, key: string): any => findAll(root, (n) => n.props && n.props.key === key)[0];

function makeEnv(initial: Record<string, any> = {}) {
  const calls = { opened: [] as string[], played: [] as string[], videoPlay: [] as number[], audioPause: 0, audioStop: 0, rpc: [] as any[], reveal: [] as string[], local: [] as string[] };
  const playing = new Set<number>();
  let nextVideo = 0;
  const services: Record<string, any> = {
    I18n: { T: (key: string, args?: Record<string, unknown>) => (en[key] || key).replace(/\{\{(\w+)\}\}/g, (_m, name) => String(args?.[name] ?? "")), Changed: makeSignal() },
    App: { Platform: "darwin" },
    Audio: {
      PlayFileAsync: (path: string) => { calls.played.push(path); return new Promise<void>(() => undefined); },
      Stop: () => { calls.audioStop += 1; }, Pause: () => { calls.audioPause += 1; }, Resume: () => undefined, Position: () => null
    },
    Video: {
      Open: (path: string) => { calls.opened.push(path); return ++nextVideo; },
      Release: (id: number) => { playing.delete(id); },
      State: (id: number) => ({ playing: playing.has(id), muted: false, time: 0, duration: 4, rate: 1 }),
      Play: (id: number) => { calls.videoPlay.push(id); playing.add(id); },
      Pause: (id: number) => { playing.delete(id); }, Seek: () => undefined, Changed: makeSignal()
    },
    System: {
      Now: () => Date.now(),
      Reveal: (path: string) => { calls.reveal.push(path); },
      OpenPath: (path: string) => { calls.local.push(path); return true; }
    },
    Server: {
      RpcAsync: async (_id: string, method: string, input: any) => {
        calls.rpc.push({ method, input });
        return { ok: true, json: { ok: true, normalizedPath: /^https?:/.test(input.path) ? input.path : "/ws/" + String(input.path).replace(/^\/ws\//, "") } };
      },
      Connected: makeSignal(), OnEvent: () => makeSignal(), IsLive: () => false
    },
    Layout: { OpenPanel: () => undefined },
    Sessions: { Get: () => null, Routed: () => null, Open: () => [], RoutedChanged: makeSignal() },
    Contracts: { Provide: () => ({ Withdraw: () => undefined }), Use: () => { throw new Error("none"); } }
  };
  const load = makeLoader();
  const ctx: any = {
    CreateSignal: () => makeSignal(),
    CreateEditor: (initialText: string) => { let text = initialText; return { Text: () => text, SetText: (v: string) => { text = v; }, Version: () => 0 }; },
    GetService: (name: string) => services[name] || {}
  };
  const host = load("studio-host.js").createHost(ctx);
  Object.assign(host.state, { sessionId: "s1", workspaceRoot: "/ws", sessionDirectory: "/ws", tab: "preview", refreshedAt: 1 }, initial);
  const viewers: Record<string, any> = {};
  const registerViewers = () => load("shell/file-viewers.js").registerFileViewers({ AddFileViewer: (spec: any) => { viewers[spec.id] = spec; } }, host);
  return { host, load, calls, services, ctx, viewers, registerViewers };
}

const audioProps = (path: string) => ({ path, sessionId: "s1", directory: "/ws" });

function loadInit(extra: Record<string, any>) {
  const env = makeEnv();
  const added: any[] = [];
  const contribution = () => ({ Refresh: () => undefined });
  env.load("init.js")({
    ...env.ctx, BindHotState: () => undefined, AddPanel: contribution, AddComposerPill: contribution, AddSlot: contribution,
    AddTitlebarItem: contribution, AddCommand: () => undefined, AddSettingsPage: () => undefined, AddMcpTool: () => undefined,
    Disposing: { Connect: () => undefined }, ...(extra.viewers ? { AddFileViewer: (spec: any) => { added.push(spec); } } : {})
  });
  return added;
}

describe("native FileViewers", () => {
  it("registers one audio and one video viewer from init, only when the host supports them", () => {
    const added = loadInit({ viewers: true });
    expect(plain(added.map((spec) => [spec.id, spec.title, spec.extensions]))).toEqual([
      ["oc-studio-audio", en["fileViewer.audioTitle"], ["wav", "mp3", "ogg", "m4a", "flac", "aac", "opus"]],
      ["oc-studio-video", en["fileViewer.videoTitle"], ["mp4", "webm", "mov", "m4v", "mkv", "ogv"]]
    ]);
    expect(() => loadInit({ viewers: false })).not.toThrow();
  });

  it("renders a narrow-safe audio player keyed by the relative path, without side effects", async () => {
    const env = makeEnv();
    env.registerViewers();
    const opened: any[] = [];
    env.host.requestOpen = async (request: any) => { opened.push(request); return { ok: true }; };
    const tree = env.viewers["oc-studio-audio"].render({}, audioProps("/ws/exports/mix.wav"));
    expect(env.host.changed.reads).toBeGreaterThan(0);
    expect(env.calls.rpc).toEqual([]);
    expect(env.calls.played).toEqual([]);
    expect(tree.props).toMatchObject({ w: "full", minW: 0, clip: true });
    expect(byKey(tree, "file-viewer-title-box").props).toMatchObject({ grow: 1, shrink: true, minW: 0, clip: true });
    expect(byKey(tree, "file-viewer-path").props.text).toBe("exports/mix.wav");
    expect(byKey(tree, "file-viewer-open").props.variant).toBe("primary");
    byKey(tree, "file-viewer-open").props.onPress();
    byKey(tree, "file-viewer-reveal").props.onPress();
    byKey(tree, "file-viewer-local").props.onPress();
    expect(plain(opened)).toEqual([{ sessionId: "s1", directory: "/ws", path: "exports/mix.wav", mode: "studio" }]);
    expect(env.calls.reveal).toEqual(["exports/mix.wav"]);
    expect(env.calls.local).toEqual(["exports/mix.wav"]);

    byKey(tree, "audio-play").props.onPress();
    expect(env.calls.played).toEqual(["exports/mix.wav"]);
    expect(env.host.state.audioPath).toBe("exports/mix.wav");
    expect(env.host.state.audioSurface).toBe("fileViewer");
    expect(byKey(env.viewers["oc-studio-audio"].render({}, audioProps("exports/mix.wav")), "audio-stop")).toBeTruthy();
    env.host.stopAudio();
  });

  it("fails closed outside the workspace and never allocates a video handle", async () => {
    const env = makeEnv();
    env.registerViewers();
    for (const path of ["/etc/clip.mp4", "../clip.mp4", "/ws/.secret/clip.mp4", "https://example.com/clip.mp4"]) {
      const tree = env.viewers["oc-studio-video"].render({}, audioProps(path));
      expect(byKey(tree, "file-viewer-error").props.text, path).toBe(en["fileViewer.invalidPath"]);
      expect(findAll(tree, (n) => n.kind === "video" || n.kind === "button"), path).toEqual([]);
    }
    await wait();
    expect(env.calls.opened).toEqual([]);
  });

  it("opens the video handle after render, with the relative path", async () => {
    const env = makeEnv();
    env.registerViewers();
    const render = () => env.viewers["oc-studio-video"].render({}, audioProps("/ws/exports/reel.mp4"));
    render();
    expect(env.calls.opened).toEqual([]);
    await wait();
    expect(env.calls.opened).toEqual(["exports/reel.mp4"]);
    expect(byKey(render(), "video-play").props.disabled).toBe(false);
  });

  it("does not ping-pong the single video handle with another surface", async () => {
    const env = makeEnv();
    env.registerViewers();
    const media = env.load("modules/previewers-media.js");
    env.host.ensureVideo("exports/a.mp4");
    const render = () => env.viewers["oc-studio-video"].render({}, audioProps("exports/b.mp4"));
    const tree = render();
    await wait();
    expect(env.calls.opened).toEqual(["exports/a.mp4"]);
    byKey(tree, "video-play").props.onPress();
    expect(env.calls.opened).toEqual(["exports/a.mp4", "exports/b.mp4"]);
    expect(env.calls.videoPlay).toEqual([2]);
    media.renderVideoPreview({ path: "exports/a.mp4" }, env.host, {}, "s1");
    await wait();
    expect(env.calls.opened).toHaveLength(2);
  });
});

describe("absolute and relative media paths", () => {
  it("canonicalizes the preview path so transport controls stay enabled", async () => {
    const env = makeEnv();
    await env.host.requestOpen({ sessionId: "s1", path: "exports/reel.mp4", mode: "studio" });
    expect(env.host.state.previewPath).toBe("exports/reel.mp4");
    expect(env.host.state.videoSrc).toBe("exports/reel.mp4");
    const tree = env.load("modules/preview-module.js").renderPreview({}, env.host, "s1", { width: 360 });
    expect(byKey(tree, "video-play").props.disabled).toBe(false);
  });

  it("matches absolute handle and audio paths in the previewers", () => {
    const env = makeEnv({ videoId: 9, videoSrc: "/ws/exports/reel.mp4", audioPlaying: true, audioPath: "/ws/exports/mix.wav" });
    const media = env.load("modules/previewers-media.js");
    expect(byKey(media.renderVideoPreview({ path: "exports/reel.mp4" }, env.host, {}, "s1"), "video-play").props.disabled).toBe(false);
    expect(byKey(media.renderAudioPreview({ path: "exports/mix.wav" }, env.host, {}, "s1"), "audio-stop")).toBeTruthy();
  });

  it("restores playback when the same video is reopened after its handle was released", () => {
    const env = makeEnv();
    env.host.setPreviewPath("exports/reel.mp4");
    env.host.releaseVideo();
    env.host.setPreviewPath("/ws/exports/reel.mp4");
    expect(env.calls.opened).toEqual(["exports/reel.mp4", "exports/reel.mp4"]);
    expect(env.host.state.videoId).toBe(2);
    env.host.setPreviewPath("exports/reel.mp4");
    expect(env.calls.opened).toHaveLength(2);
  });
});

describe("audio ownership across surfaces", () => {
  const panelTo = (env: ReturnType<typeof makeEnv>, tab: string) => {
    const tree = env.load("studio-panel.js").renderStudioPanel({}, env.host, { sessionId: "s1", width: 620, height: 420 }, null);
    byKey(tree, "studio-tabs").props.onChange({ value: tab });
  };

  it("pauses preview-owned audio when leaving Preview", () => {
    const env = makeEnv();
    void env.host.playAudioFile("audio/cue.mp3");
    expect(env.host.state.audioSurface).toBe("preview");
    panelTo(env, "compare");
    expect(env.host.state.audioPaused).toBe(true);
    env.host.stopAudio();
  });

  it("keeps FileViewer audio playing and polling while Studio is on another tab", async () => {
    const env = makeEnv();
    void env.host.playAudioFile("audio/cue.mp3", { surface: "fileViewer" });
    panelTo(env, "compare");
    await wait(300);
    expect(env.calls.audioPause).toBe(0);
    expect(env.host.state.audioTimer).not.toBeNull();
    env.host.stopAudio();
    expect(env.host.state.audioSurface).toBe("");
  });

  it("keeps Inspect audio alive until its tab closes", async () => {
    const env = makeEnv({ tab: "assets" });
    const tabs = env.load("modules/instance-tabs.js");
    tabs.openInspectInstance(env.host, { kind: "asset", path: "audio/cue.mp3" });
    const spec = tabs.buildInspectPanelSpec(env.host, env.host.registry, {});
    env.host.registry.registerPreviewer({ id: "audio", matches: () => true, render: (a: any, h: any, v: any, s: any) => env.load("modules/previewers-media.js").renderAudioPreview(a, h, v, s) });
    env.host.state.tab = "preview";
    const tree = spec.render({}, { instance: "asset:audio/cue.mp3", sessionId: "s1" });
    byKey(tree, "audio-play").props.onPress();
    expect(env.host.state.audioSurface).toBe("inspect");
    panelTo(env, "team");
    await wait(300);
    expect(env.calls.audioPause).toBe(0);
    expect(env.host.state.audioTimer).not.toBeNull();
    spec.onClose({ instance: "asset:audio/cue.mp3" });
    expect(env.host.state.audioPlaying).toBe(false);
    expect(env.host.state.audioTimer).toBeNull();
  });

  it("treats an open Inspect tab as the owner when started away from Preview", () => {
    const env = makeEnv({ tab: "assets", inspectTabs: { "asset:audio/cue.mp3": { path: "audio/cue.mp3" } } });
    void env.host.playAudioFile("/ws/audio/cue.mp3");
    expect(env.host.state.audioSurface).toBe("inspect");
    env.host.stopAudio();
  });
});

describe("browser mode for local media", () => {
  it("routes local audio and playable video to the Studio player only", async () => {
    const env = makeEnv();
    const browsed: string[] = [];
    env.services.Browser = { Available: () => true, NormalizeUrl: (p: string) => p, OpenAsync: async (spec: any) => { browsed.push(spec.url); return "tab"; } };
    for (const path of ["audio/a.mp3", "exports/a.mp4"]) {
      const result = await env.host.requestOpen({ sessionId: "s1", path, mode: "browser" });
      expect(result).toMatchObject({ ok: true, mode: "studio" });
      expect(env.host.state.previewPath).toBe(path);
    }
    expect(browsed).toEqual([]);
    for (const path of ["https://example.com/a.mp4", "out/page.html", "out/a.png", "out/a.pdf"]) await env.host.requestOpen({ sessionId: "s1", path, mode: "browser" });
    expect(browsed).toHaveLength(4);
  });

  it("reports the effective mode from oc_studio_preview", async () => {
    const env = makeEnv();
    let tool: any = null;
    env.load("shell/init-chrome.js").registerChrome({
      AddMcpTool: (def: any) => { tool = def; }, AddComposerPill: () => ({}), AddCommand: () => undefined, AddSettingsPage: () => undefined
    }, env.host, { routedSessionId: () => "s1" });
    const result = await tool.call({ path: "audio/a.mp3", mode: "browser" }, { sessionId: "s1" });
    expect(result).toMatchObject({ ok: true, mode: "studio", message: en["mcp.openedStudio"]!.replace("{{path}}", "/ws/audio/a.mp3") });
    expect(tool.inputSchema.properties.mode.description).toMatch(/default.*audio, video, images/i);
  });

  it("drops the browser action for local audio and video", () => {
    const env = makeEnv({ previewPath: "audio/a.mp3" });
    const preview = env.load("modules/preview-module.js");
    expect(byKey(preview.renderPreview({}, env.host, "s1", { width: 360 }), "preview-browser")).toBeUndefined();
    env.host.state.previewPath = "out/a.png";
    expect(byKey(preview.renderPreview({}, env.host, "s1", { width: 360 }), "preview-browser")).toBeTruthy();
  });
});

describe("Preview discoverability", () => {
  it("lists finished audio with a duration badge", () => {
    const env = makeEnv({ assets: [{ path: "exports/mix.wav", kind: "audio", durationSeconds: 65, modifiedAt: "2026-12-01T00:00:00Z" }] });
    expect(env.load("shell/asset-paths.js").isFinishedDeliverable("exports/mix.opus")).toBe(true);
    const tree = env.load("modules/preview-quick-picks.js").renderQuickPickGallery(env.host, "s1", env.host.state, { width: 360 });
    expect(byKey(tree, "preview-quick-pick-duration-0").props.text).toBeTruthy();
  });

  it("shows recents for all projects and keeps the file that Back closed", () => {
    const env = makeEnv({ recentPreviews: Array.from({ length: 10 }, (_, i) => ({ path: `out/${i}.png`, mode: "studio" })) });
    env.host.setPreviewPath("audio/a.mp3");
    const preview = env.load("modules/preview-module.js");
    const render = () => preview.renderPreview({}, env.host, "s1", { width: 360 });
    expect(byKey(render(), "preview-recent-col")).toBeUndefined();
    byKey(render(), "preview-back").props.onPress();
    expect(env.host.state.previewPath).toBe("");
    expect(env.host.state.recentPreviews).toHaveLength(10);
    const tree = render();
    expect(byKey(tree, "preview-recent-label").props.text).toBe(en["preview.recentAll"]);
    expect(byKey(tree, "preview-recent-0").props.help).toBe("audio/a.mp3");
    expect(byKey(tree, "preview-quick-open")).toBeUndefined();
  });

  it.each([
    ["leading-numbered", ["01-cover.png", "02-problem.png", "03-cta.png"]],
    ["prefix-numbered-topic", ["slide-01-hook.png", "slide-02-proof.png", "slide-03-cta.png"]],
    ["trailing-numbered", ["slide-01.png", "slide-02.png", "slide-10.png"]],
    ["lettered", ["card-a.png", "card-b.png", "card-c.png"]]
  ])("groups %s carousels in natural order", (_name, files) => {
    const assets = [...files].reverse().map((file) => ({ path: "exports/launch/" + file, kind: "image" }));
    const env = makeEnv({ assets });
    const expected = files.map((file) => "exports/launch/" + file);
    const related = env.load("modules/preview-filmstrip.js").findRelated(env.host.state, expected[0]);
    expect(plain(related.map((entry: any) => entry.path))).toEqual(expected);
    const groups = env.load("modules/assets-groups.js").groupDeliverableSeries(assets, env.host.state);
    expect(groups).toHaveLength(1);
    expect(plain(groups[0].frames.map((entry: any) => entry.path))).toEqual(expected);
    expect(groups[0].title).not.toMatch(/\/$/);
  });

  it("does not treat dated names as slides", () => {
    const assets = ["2026-01-launch.png", "2026-02-recap.png", "2026-03-teaser.png"].map((file) => ({ path: "exports/" + file, kind: "image" }));
    const env = makeEnv({ assets });
    expect(env.load("modules/assets-groups.js").groupDeliverableSeries(assets, env.host.state)).toHaveLength(3);
  });
});

const panelTab = (env: ReturnType<typeof makeEnv>, tab: string) => {
  const tree = env.load("studio-panel.js").renderStudioPanel({}, env.host, { sessionId: "s1", width: 620, height: 420 }, null);
  byKey(tree, "studio-tabs").props.onChange({ value: tab });
};
const closeStudio = (env: ReturnType<typeof makeEnv>) => env.load("studio-panel.js").buildStudioPanelSpec(env.host, null, {}).onClose({});
const playingNow = (env: ReturnType<typeof makeEnv>) => Boolean(env.host.state.videoId && env.services.Video.State(env.host.state.videoId).playing);

describe("review: closing the Studio panel", () => {
  it.each(["fileViewer", "inspect"])("keeps %s audio alive", (surface) => {
    const env = makeEnv({ inspectTabs: { "asset:audio/cue.mp3": { path: "audio/cue.mp3" } } });
    void env.host.playAudioFile("audio/cue.mp3", { surface });
    closeStudio(env);
    expect(env.host.state.audioPlaying).toBe(true);
    expect(env.calls.audioPause).toBe(0);
    env.host.cleanupMedia();
    expect(env.host.state.audioPlaying).toBe(false);
  });

  it("stops preview audio", () => {
    const env = makeEnv();
    void env.host.playAudioFile("audio/cue.mp3");
    closeStudio(env);
    expect(env.host.state.audioPlaying).toBe(false);
  });
});

describe("review: video handle ownership", () => {
  const playFrom = (surface: string) => {
    const env = makeEnv();
    env.services.Video.Play(env.host.ensureVideo("exports/a.mp4", surface));
    return env;
  };

  it.each(["fileViewer", "inspect"])("leaves %s video alone on tab switch, compare open, Back and Studio close", async (surface) => {
    const env = playFrom(surface);
    env.host.state.previewPath = "out/a.png";
    panelTab(env, "compare");
    await env.host.requestOpen({ sessionId: "s1", path: "out/a.png", compareWith: "out/b.png", mode: "compare" });
    env.host.state.tab = "preview";
    byKey(env.load("modules/preview-module.js").renderPreview({}, env.host, "s1", { width: 360 }), "preview-back").props.onPress();
    closeStudio(env);
    expect(env.host.state.videoSurface).toBe(surface);
    expect(playingNow(env)).toBe(true);
  });

  it("still pauses and releases preview-owned video, redrawing open viewers", () => {
    const env = makeEnv();
    env.host.setPreviewPath("exports/a.mp4");
    env.services.Video.Play(env.host.state.videoId);
    expect(env.host.state.videoSurface).toBe("preview");
    panelTab(env, "compare");
    expect(playingNow(env)).toBe(false);
    let redraws = 0;
    env.host.changed.Connect(() => { redraws += 1; });
    closeStudio(env);
    expect(env.host.state.videoId).toBeNull();
    expect(env.host.state.videoSurface).toBe("");
    expect(redraws).toBeGreaterThan(0);
  });

  it("does not steal a paused handle on render, but an explicit Play claims it", async () => {
    const env = makeEnv();
    env.registerViewers();
    const media = env.load("modules/previewers-media.js");
    env.host.setPreviewPath("exports/a.mp4");
    const viewer = () => env.viewers["oc-studio-video"].render({}, audioProps("exports/b.mp4"));
    viewer();
    await wait();
    expect(env.calls.opened).toEqual(["exports/a.mp4"]);
    byKey(viewer(), "video-play").props.onPress();
    expect(env.host.state.videoSurface).toBe("fileViewer");
    env.services.Video.Pause(env.host.state.videoId);
    media.renderVideoPreview({ path: "exports/a.mp4" }, env.host, {}, "s1");
    env.load("modules/instance-tabs.js").buildInspectPanelSpec(env.host, env.host.registry, {}).render({}, { instance: "asset:exports/c.mp4", sessionId: "s1" });
    await wait();
    expect(env.calls.opened).toEqual(["exports/a.mp4", "exports/b.mp4"]);
    byKey(media.renderVideoPreview({ path: "exports/a.mp4" }, env.host, {}, "s1"), "video-play").props.onPress();
    expect(env.host.state.videoSurface).toBe("preview");
    expect(env.host.state.videoSrc).toBe("exports/a.mp4");
    expect(playingNow(env)).toBe(true);
  });

  it("keeps another surface's video when the Preview file changes or an Inspect tab closes", () => {
    const env = playFrom("fileViewer");
    env.host.setPreviewPath("out/a.png");
    env.load("modules/instance-tabs.js").buildInspectPanelSpec(env.host, env.host.registry, {}).onClose({ instance: "asset:exports/a.mp4" });
    expect(playingNow(env)).toBe(true);
  });

  it("transfers ownership when the same video is opened in Preview", () => {
    const env = makeEnv({ previewPath: "exports/a.mp4" });
    env.host.ensureVideo("exports/a.mp4", "fileViewer");
    env.host.setPreviewPath("exports/a.mp4");
    expect(env.host.state.videoSurface).toBe("preview");
    expect(env.calls.opened).toHaveLength(1);
  });

  it("recovers after the handle was opened and released around a deferred open", async () => {
    const env = makeEnv();
    env.registerViewers();
    const viewer = () => env.viewers["oc-studio-video"].render({}, audioProps("exports/a.mp4"));
    viewer();
    env.host.ensureVideo("exports/a.mp4", "fileViewer");
    await wait();
    env.host.releaseVideo();
    const play = byKey(viewer(), "video-play");
    expect(play.props.disabled).toBe(false);
    play.props.onPress();
    expect(playingNow(env)).toBe(true);
    env.host.releaseVideo();
    viewer();
    await wait();
    expect(env.host.state.videoId).toBeTruthy();
  });
});

describe("review: FileViewer roots", () => {
  it("keeps the same relative name in another root distinct", async () => {
    const env = makeEnv();
    env.registerViewers();
    const requests: any[] = [];
    env.host.requestOpen = async (request: any) => { requests.push(request); return { ok: true }; };
    env.host.ensureVideo("exports/a.mp4", "preview");
    for (const path of ["/other/exports/a.mp4", "exports/a.mp4"]) {
      const tree = env.viewers["oc-studio-video"].render({}, { path, sessionId: "s1", directory: "/other" });
      expect(byKey(tree, "file-viewer-path").props.text).toBe("/other/exports/a.mp4");
      byKey(tree, "file-viewer-open").props.onPress();
      byKey(tree, "video-play").props.onPress();
      expect(env.host.state.videoSrc).toBe("/other/exports/a.mp4");
    }
    expect(plain(requests[0])).toEqual({ sessionId: "s1", directory: "/other", path: "/other/exports/a.mp4", mode: "studio" });
  });
});

describe("review: carousel false positives and mixed topics", () => {
  const grouped = (files: string[]) => {
    const assets = files.map((file) => ({ path: "exports/launch/" + file, kind: "image" }));
    const env = makeEnv({ assets });
    return {
      related: plain(env.load("modules/preview-filmstrip.js").findRelated(env.host.state, assets[1]!.path).map((e: any) => e.path.split("/").pop())),
      groups: env.load("modules/assets-groups.js").groupDeliverableSeries(assets, env.host.state)
    };
  };

  it.each([
    ["dated campaign", ["campaign-2026-01-launch.png", "campaign-2026-02-recap.png", "campaign-2026-03-teaser.png"]],
    ["icon sizes", ["logo-16-dark.png", "logo-32-light.png", "logo-64-mono.png"]],
    ["listicle names", ["3-logos.png", "5-reasons.png", "10-tips.png"]]
  ])("does not group %s", (_name, files) => {
    const { related, groups } = grouped(files);
    expect(related).toEqual([]);
    expect(groups).toHaveLength(files.length);
  });

  it.each([
    ["leading with a numeric topic tail", ["01-cover.png", "02-top-5.png", "03-cta.png"]],
    ["prefixed with a lettered topic tail", ["slide-01-intro.png", "slide-02-plan-b.png", "slide-03-cta.png"]],
    ["nested numbering", ["carousel-01-tr-slide-01.png", "carousel-01-tr-slide-02.png", "carousel-01-tr-slide-03.png"]]
  ])("groups %s", (_name, files) => {
    const { related, groups } = grouped(files);
    expect(related).toEqual(files);
    expect(groups).toHaveLength(1);
    expect(groups[0].frames).toHaveLength(3);
  });

  it("keeps sibling nested carousels apart", () => {
    const files = [1, 2, 3, 4, 5].flatMap((c) => [1, 2, 3].map((s) => `carousel-0${c}-tr-slide-0${s}.png`));
    const { related, groups } = grouped(files);
    expect(related).toEqual(files.slice(0, 3));
    expect(groups).toHaveLength(5);
  });
});

describe("locales", () => {
  it("has the new keys in both languages", () => {
    for (const key of ["fileViewer.audioTitle", "fileViewer.videoTitle", "fileViewer.openPreview", "fileViewer.invalidPath", "preview.recentAll"]) {
      expect(en[key], key).toBeTruthy();
      expect(trLocale[key], key).toBeTruthy();
    }
    for (const locale of [en, trLocale]) expect(locale["mcp.previewDescription"]).toMatch(/audio|ses/i);
    expect(en["mcp.previewDescription"]).toMatch(/carousel/i);
    expect(Object.keys(trLocale).sort()).toEqual(Object.keys(en).sort());
  });
});
