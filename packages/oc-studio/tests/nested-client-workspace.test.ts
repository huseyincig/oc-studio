import { mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { parseProjectId, parseProjectPath, scanRank } from "../src/asset-priority.js";
import { brandSummaryFor } from "../src/brand-summary.js";
import { listWorkspaceProjects } from "../src/client-workspace.js";
import { createDefaultConfig, DEFAULT_ASSET_DIRS } from "../src/config.js";
import { assignCouncil, getCouncils } from "../src/creative-lab-council.js";
import { buildCreativeLabMeetings } from "../src/creative-lab-meetings.js";
import { readCreativeLabDecision } from "../src/creative-lab-record.js";
import { extractClaimedPaths } from "../src/delegation-receipt.js";
import { EffortStateManager } from "../src/effort-state.js";
import { createServerHandlers } from "../src/server-handlers.js";
import { createStudioRuntime } from "../src/studio-runtime-wiring.js";
import { createToolSurfaceManager } from "../src/tool-surfaces.js";
import { listChannelDirs, listWorkspaceAssetsListing } from "../src/workspace-assets.js";

const tempDirs: string[] = [];
const PROJECT = "2026-12-29-yuvana-launch-tr-fr";
const ID = `yuvana-homes:${PROJECT}`;
const BASE = `yuvana-homes/projects/${PROJECT}`;

function makeTempDir(prefix: string): string {
  const dir = mkdtempSync(join(tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

function writeFile(path: string, content = "x"): void {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, content, "utf8");
}

function writeTree(root: string, paths: readonly string[]): void {
  for (const path of paths) writeFile(join(root, path));
}

function writeBrand(root: string, prefix: string, client: string): void {
  writeFile(join(root, prefix, "brand", "brand-kit.json"), JSON.stringify({ client, colors: ["#123456"] }));
  writeFile(join(root, prefix, "brand", "brand-voice.md"), `# ${client} voice`);
  writeFile(join(root, prefix, "brand", "profile.md"), `# ${client}`);
}

afterEach(() => {
  for (const dir of tempDirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

function makeHandlers(workspace: string) {
  const config = createDefaultConfig();
  const path = "/global/oc-studio.json";
  return createServerHandlers({
    ctx: { session: { get: async () => ({}) } } as never,
    config,
    loaded: { config, warnings: [], configPaths: { global: path, loaded: [path] }, globalPath: path, loadedPaths: [path] },
    effortState: new EffortStateManager(),
    getModelCatalog: async () => [],
    workspaceDir: workspace,
    toolSurfaces: createToolSurfaceManager({ workspaceDir: workspace, findOnPath: () => undefined }),
    emitState: async () => undefined,
    emitPreview: async () => undefined,
  });
}

const list = (root: string, project?: string) =>
  listWorkspaceAssetsListing(root, DEFAULT_ASSET_DIRS, undefined, undefined, project);
const paths = (root: string, project?: string) => list(root, project).assets.map((asset) => asset.path).sort();

const CHANNEL_FILES = [
  "yuvana-homes/assets/logos/logo.png",
  `${BASE}/brief.md`,
  `${BASE}/concepts.md`,
  `${BASE}/sources/hero.svg`,
  `${BASE}/exports/hero.png`,
  `${BASE}/exports/video1.mp4`,
  `${BASE}/deliverables/final.pdf`,
];
const BRAND_FILES = [
  "yuvana-homes/assets/logos/logo.png",
  "yuvana-homes/brand/brand-kit.json",
  "yuvana-homes/brand/brand-voice.md",
  "yuvana-homes/brand/profile.md",
];

function channelWorkspace(): string {
  const root = makeTempDir("oc-studio-nested-");
  writeTree(root, CHANNEL_FILES);
  writeBrand(root, "yuvana-homes", "Yuvana Homes");
  writeFile(join(root, BASE, "concepts.md"), "# Launch\n\n## Recommendation\n\nShip it. [hero](exports/hero.png)\n");
  return root;
}

describe("project path and id parsing", () => {
  it("parses top-level and channel project paths", () => {
    expect(parseProjectPath("projects/launch/exports/a.png")).toEqual({
      channel: undefined, slug: "launch", id: "launch", projectRoot: "projects/launch", prefixSegments: 2,
    });
    expect(parseProjectPath(`${BASE}/exports/video1.mp4`)).toEqual({
      channel: "yuvana-homes", slug: PROJECT, id: ID, projectRoot: BASE, prefixSegments: 3,
    });
    for (const path of [
      "assets/projects/p/a.png", "brand/projects/p/a.png", "capture/projects/p/a.png",
      ".hidden/projects/p/a.png", "node_modules/projects/p/a.png", "c/projects/p/a.png", "C:/projects/p/a.png",
      "a:b/projects/p/a.png", "projects/a:b/a.png", "yuvana/projects", "yuvana/brand/a.png",
    ]) {
      expect(parseProjectPath(path), path).toBeUndefined();
    }
  });

  it("parses ids and refuses traversal, separators and drive prefixes", () => {
    expect(parseProjectId("launch")).toEqual({ channel: undefined, slug: "launch", projectRoot: "projects/launch" });
    expect(parseProjectId(ID)).toEqual({ channel: "yuvana-homes", slug: PROJECT, projectRoot: BASE });
    for (const id of [
      "", ":", "a:", ":b", "a:b:c", "..", "../x", "a/b", "a\\b", "a\0b", ".hidden", "ch:.hidden", "ch:..",
      "..:x", "ch:a/b", "ch/x:y", "C:x", "c:slug", "assets:x", "projects:x", "node_modules:x", ".git:x",
    ]) {
      expect(parseProjectId(id), JSON.stringify(id)).toBeUndefined();
    }
  });

  it("scans a channel projects container before any campaign file", () => {
    expect(scanRank("yuvana-homes/projects")).toBe(scanRank("projects"));
    expect(scanRank("yuvana-homes/projects")).toBe(0);
  });
});

describe("3-layer channel workspace", () => {
  it("lists channel assets for all, brand and project scopes", () => {
    const root = channelWorkspace();
    const all = [...new Set([...CHANNEL_FILES, ...BRAND_FILES])].sort();
    expect(paths(root)).toEqual(all);
    expect(paths(root, "all")).toEqual(all);
    expect(paths(root, "__brand__")).toEqual([...BRAND_FILES].sort());
    expect(paths(root, ID)).toEqual(CHANNEL_FILES.filter((path) => path.startsWith(`${BASE}/`)).sort());
    expect(list(root, ID).assets.every((asset) => asset.project === ID)).toBe(true);
    expect(paths(root, PROJECT)).toEqual([]);
  });

  it("pairs sources with exports and marks channel brand files", () => {
    const root = channelWorkspace();
    const byPath = new Map(list(root).assets.map((asset) => [asset.path, asset]));
    expect(byPath.get(`${BASE}/sources/hero.svg`)).toMatchObject({
      assetRole: "master", project: ID, companionPreview: `${BASE}/exports/hero.png`,
    });
    expect(byPath.get(`${BASE}/exports/hero.png`)).toMatchObject({
      assetRole: "export", project: ID, sourceMaster: `${BASE}/sources/hero.svg`,
    });
    expect(byPath.get("yuvana-homes/brand/profile.md")?.assetRole).toBe("brand");
  });

  it("keeps top-level and channel layouts side by side", () => {
    const root = channelWorkspace();
    writeTree(root, ["brand/profile.md", "projects/flat/exports/a.png", "research/capture/site.png"]);
    expect(paths(root)).toEqual(expect.arrayContaining(["brand/profile.md", "projects/flat/exports/a.png", "research/capture/site.png"]));
    expect(paths(root, "flat")).toEqual(["projects/flat/exports/a.png"]);
    expect(paths(root, "__brand__")).toEqual(expect.arrayContaining(["brand/profile.md", "yuvana-homes/brand/profile.md"]));
    expect(listWorkspaceProjects(root).map((project) => project.id).sort()).toEqual(["flat", ID]);
  });

  it("discovers channel projects, brand summary and the decision document", () => {
    const root = channelWorkspace();
    const projects = listWorkspaceProjects(root);
    expect(projects).toEqual([expect.objectContaining({ id: ID, path: BASE, hasBrief: true, assetCount: 6 })]);
    expect(brandSummaryFor(root)).toMatchObject({
      hasKit: true, hasVoice: true, hasProfile: true, brandName: "Yuvana Homes",
      kitPath: "yuvana-homes/brand/brand-kit.json",
      voicePath: "yuvana-homes/brand/brand-voice.md",
      profilePath: "yuvana-homes/brand/profile.md",
    });
    expect(readCreativeLabDecision(root, projects, ID)).toMatchObject({
      projectId: ID, path: `${BASE}/concepts.md`, title: "Launch", mediaPaths: [`${BASE}/exports/hero.png`],
    });
  });

  it("serves the channel layout over getState and listAssets", async () => {
    const root = channelWorkspace();
    const handlers = makeHandlers(root);
    const state = await handlers.getState({ sessionID: "s1", projectSlug: ID });
    expect(state.projects).toEqual([expect.objectContaining({ id: ID, path: BASE })]);
    expect(state.brandSummary).toMatchObject({ brandName: "Yuvana Homes" });
    expect(state.creativeLabDecision).toMatchObject({ projectId: ID });
    expect(state.creativeLabMeetings).toEqual([expect.objectContaining({ projectId: ID })]);
    const rows = async (project: string) =>
      (await handlers.listAssets({ sessionID: "s1", project })).assets.map((asset) => asset.path).sort();
    expect(await rows("all")).toEqual([...new Set([...CHANNEL_FILES, ...BRAND_FILES])].sort());
    expect(await rows("__brand__")).toEqual([...BRAND_FILES].sort());
    expect(await rows(ID)).toContain(`${BASE}/exports/video1.mp4`);
  });

  it("prefers the selected channel brand and falls back to the root brand", async () => {
    const root = makeTempDir("oc-studio-nested-brand-");
    writeBrand(root, ".", "Agency");
    writeBrand(root, "client-b", "Client B");
    writeTree(root, ["client-a/projects/p/brief.md", "client-b/projects/p/brief.md"]);
    expect(brandSummaryFor(root).brandName).toBe("Agency");
    expect(brandSummaryFor(root, { projectSlug: "client-b:p" }).brandName).toBe("Client B");
    expect(brandSummaryFor(root, { projectSlug: "client-a:p" }).brandName).toBe("Agency");
    const state = await makeHandlers(root).getState({ sessionID: "s1", projectSlug: "client-b:p" });
    expect(state.brandSummary).toMatchObject({ brandName: "Client B", kitPath: "client-b/brand/brand-kit.json" });
  });

  it("prefers a channel with a brand kit and never borrows another client's brand for a channel project", () => {
    const root = makeTempDir("oc-studio-nested-brand-pick-");
    writeFile(join(root, "aaa", "brand", "profile.md"));
    writeBrand(root, "bbb", "Client B");
    writeTree(root, ["ccc/projects/p/brief.md"]);
    expect(brandSummaryFor(root).brandName).toBe("Client B");
    expect(brandSummaryFor(root, { projectSlug: "ccc:p" })).toEqual({ hasKit: false, hasVoice: false });
  });

  it("stays neutral workspace-wide when several clients have brand kits", () => {
    const root = makeTempDir("oc-studio-nested-brand-multi-");
    writeBrand(root, "client-a", "Client A");
    writeBrand(root, "client-b", "Client B");
    for (const projectSlug of ["", "all", "ALL", "__brand__"]) {
      expect(brandSummaryFor(root, { projectSlug }), projectSlug).toEqual({ hasKit: false, hasVoice: false });
    }
    expect(brandSummaryFor(root)).toEqual({ hasKit: false, hasVoice: false });
    expect(brandSummaryFor(root, { projectSlug: "client-a:p" }).brandName).toBe("Client A");
    expect(brandSummaryFor(root, { projectSlug: "client-b:p" }).brandName).toBe("Client B");
  });

  it("never lends a channel brand to a root project", () => {
    const root = channelWorkspace();
    writeTree(root, ["projects/2026-12-29-stillflow-launch/brief.md"]);
    expect(brandSummaryFor(root, { projectSlug: "2026-12-29-stillflow-launch" }))
      .toEqual({ hasKit: false, hasVoice: false });
  });

  it("stays neutral when several clients have brand files but no kit", () => {
    const root = makeTempDir("oc-studio-nested-brand-nokit-");
    writeFile(join(root, "client-a", "brand", "profile.md"));
    expect(brandSummaryFor(root).profilePath).toBe("client-a/brand/profile.md");
    writeFile(join(root, "client-b", "brand", "brand-voice.md"));
    expect(brandSummaryFor(root)).toEqual({ hasKit: false, hasVoice: false });
  });

  it("does not treat a brand as unique when the channel scan is capped", () => {
    const root = makeTempDir("oc-studio-nested-brand-capped-");
    writeBrand(root, "client-00", "Visible");
    for (let i = 1; i <= 64; i += 1) {
      mkdirSync(join(root, `client-${String(i).padStart(2, "0")}`, "assets"), { recursive: true });
    }
    expect(listChannelDirs(root, realpathSync(root)).capped).toBe(true);
    expect(brandSummaryFor(root)).toEqual({ hasKit: false, hasVoice: false });
    expect(brandSummaryFor(root, { projectSlug: "client-00:p" }).brandName).toBe("Visible");
  });

  it("keeps identical slugs in different channels apart", () => {
    const root = makeTempDir("oc-studio-nested-collide-");
    for (const channel of ["client-a", "client-b"]) {
      writeTree(root, [`${channel}/projects/2026-launch/sources/hero.svg`, `${channel}/projects/2026-launch/exports/hero.png`]);
      writeFile(join(root, channel, "projects", "2026-launch", "concepts.md"), `# ${channel}`);
    }
    const projects = listWorkspaceProjects(root);
    expect(projects.map((project) => project.id).sort()).toEqual(["client-a:2026-launch", "client-b:2026-launch"]);
    for (const channel of ["client-a", "client-b"]) {
      const assets = list(root, `${channel}:2026-launch`).assets;
      expect(assets).toHaveLength(3);
      expect(assets.every((asset) => asset.path.startsWith(`${channel}/`))).toBe(true);
      expect(assets.find((asset) => asset.path.endsWith("hero.png"))?.sourceMaster)
        .toBe(`${channel}/projects/2026-launch/sources/hero.svg`);
      expect(readCreativeLabDecision(root, projects, `${channel}:2026-launch`)?.title).toBe(channel);
    }
  });

  it("sorts dated channel campaigns newest-first together with top-level ones", () => {
    const root = makeTempDir("oc-studio-nested-sort-");
    writeTree(root, [
      "zzz/projects/2026-01-01-old/a.png", "aaa/projects/2026-03-01-new/a.png", "projects/2026-02-01-mid/a.png",
    ]);
    const old = new Date("2025-01-01T00:00:00.000Z");
    utimesSync(join(root, "aaa/projects/2026-03-01-new/a.png"), old, old);
    expect(listWorkspaceProjects(root).map((project) => project.id))
      .toEqual(["aaa:2026-03-01-new", "2026-02-01-mid", "zzz:2026-01-01-old"]);
  });
});

describe("Creative Lab meetings in channel projects", () => {
  const seat = (councilId: string) => ({
    id: "seat-1", roleId: "creative-lab-seat", label: "seat", status: "completed", councilId,
    seatRound: "ideation" as const, startedAt: "2020-01-01T00:00:00.000Z", endedAt: "2020-01-01T00:01:00.000Z",
  });

  it("pairs a council naming the channel project path with its decision", () => {
    const root = channelWorkspace();
    const effortState = new EffortStateManager();
    const councilId = assignCouncil(
      effortState, "s1", { round: "ideation" }, undefined, `Ideate for ${BASE}/brief.md`, Date.parse("2020-01-01"),
    );
    const meetings = buildCreativeLabMeetings({
      root, projects: listWorkspaceProjects(root), projectSlug: ID, effortState, sessionID: "s1",
      workers: [seat(councilId)],
    });
    expect(meetings).toEqual([expect.objectContaining({
      id: councilId, projectId: ID, decision: expect.objectContaining({ path: `${BASE}/concepts.md` }),
    })]);
  });
});

describe("channel workspace containment", () => {
  function outsideClient(): string {
    const outside = makeTempDir("oc-studio-nested-outside-");
    writeTree(outside, ["projects/leak/exports/secret.png", "projects/leak/brief.md", "assets/secret.png"]);
    writeBrand(outside, ".", "Secret");
    return outside;
  }

  function expectNothingLeaked(root: string, projectSlug: string): void {
    expect(paths(root).filter((path) => /secret|leak/.test(path))).toEqual([]);
    expect(paths(root, projectSlug)).toEqual([]);
    expect(listWorkspaceProjects(root)).toEqual([]);
    expect(brandSummaryFor(root, { projectSlug }).brandName).toBeUndefined();
  }

  it("refuses a symlinked channel", () => {
    const root = makeTempDir("oc-studio-nested-link-channel-");
    symlinkSync(outsideClient(), join(root, "evil"));
    expectNothingLeaked(root, "evil:leak");
    expect(brandSummaryFor(root)).toEqual({ hasKit: false, hasVoice: false });
    expect(paths(root)).toEqual([]);
  });

  it("refuses a symlinked channel projects folder", () => {
    const root = makeTempDir("oc-studio-nested-link-projects-");
    mkdirSync(join(root, "evil", "assets"), { recursive: true });
    symlinkSync(join(outsideClient(), "projects"), join(root, "evil", "projects"));
    expectNothingLeaked(root, "evil:leak");
  });

  it("refuses symlinked channel brand files and folders", () => {
    const outside = outsideClient();
    const root = makeTempDir("oc-studio-nested-link-kit-");
    mkdirSync(join(root, "evil", "brand"), { recursive: true });
    symlinkSync(join(outside, "brand", "brand-kit.json"), join(root, "evil", "brand", "brand-kit.json"));
    writeTree(root, ["inner/brand/profile.md"]);
    mkdirSync(join(root, "linked"));
    mkdirSync(join(root, "linked", "assets"));
    symlinkSync(join(root, "inner", "brand"), join(root, "linked", "brand"));
    expect(brandSummaryFor(root, { projectSlug: "evil:p" })).toEqual({ hasKit: false, hasVoice: false });
    expect(brandSummaryFor(root, { projectSlug: "linked:p" })).toEqual({ hasKit: false, hasVoice: false });
    expect(brandSummaryFor(root)).toMatchObject({ hasKit: false, profilePath: "inner/brand/profile.md" });
    expect(paths(root)).toEqual(["inner/brand/profile.md"]);
  });

  it("returns nothing for escaping or malformed project filters", () => {
    const root = channelWorkspace();
    for (const project of [
      "../x", "yuvana-homes:..", "..:projects", `yuvana-homes/projects/${PROJECT}`, "C:x", "c:x", "a:b:c",
      `:${PROJECT}`, "yuvana-homes:", "assets:x", "a\\b", "a\0b",
    ]) {
      expect(list(root, project), JSON.stringify(project)).toEqual({ assets: [], totalCount: 0, truncated: false });
    }
  });

  it("targets channel project folders from tool surfaces and fails closed", async () => {
    const root = channelWorkspace();
    const surfaceDir = async (project: string) => {
      const manager = createToolSurfaceManager({ clipBinary: "/bin/true", findOnPath: () => undefined });
      const surfaces = await manager.getCachedSurfaces({ workspaceDir: root, project });
      return surfaces.find((surface) => surface.id === "makemyclip")?.projectDir;
    };
    expect(await surfaceDir(ID)).toBe(resolve(root, BASE));
    expect(await surfaceDir("flat")).toBe(resolve(root, "projects", "flat"));
    for (const project of ["yuvana-homes:..", "C:x", "a:b:c", "../x", "assets:x"]) {
      expect(await surfaceDir(project), project).toBeUndefined();
      const manager = createToolSurfaceManager({ findOnPath: () => undefined });
      expect(await manager.launch({ toolId: "makemyclip", workspaceDir: root, project }))
        .toEqual({ ok: false, error: "Project path is outside the workspace." });
    }
  });

  it.each([
    ["channel", "client-a", "client-b"],
    ["projects folder", "client-a/projects", "client-b/projects"],
    ["campaign folder", "client-a/projects/p", "client-b/projects/p"],
  ])("refuses a tool surface %s symlinked to a sibling client", async (_name, link, target) => {
    const root = makeTempDir("oc-studio-nested-surface-link-");
    writeTree(root, ["client-b/projects/p/brief.md"]);
    mkdirSync(dirname(join(root, link)), { recursive: true });
    symlinkSync(join(root, target), join(root, link));
    const manager = createToolSurfaceManager({ clipBinary: "/bin/true", findOnPath: () => undefined });
    const surfaces = await manager.getCachedSurfaces({ workspaceDir: root, project: "client-a:p" });
    expect(surfaces.find((surface) => surface.id === "makemyclip")?.projectDir).toBeUndefined();
    expect(await manager.launch({ toolId: "makemyclip", workspaceDir: root, project: "client-a:p" }))
      .toEqual({ ok: false, error: "Project path is outside the workspace." });
  });
});

describe("bounded channel and project scans", () => {
  const emptyDirs = (root: string, count: number) => {
    for (let i = 0; i < count; i += 1) mkdirSync(join(root, `dir-${String(i).padStart(4, "0")}`));
  };

  it("stops probing after 512 directories and reports the cap", () => {
    const root = makeTempDir("oc-studio-nested-probe-");
    emptyDirs(root, 512);
    const rootReal = realpathSync(root);
    expect(listChannelDirs(root, rootReal)).toEqual({ channels: [], capped: false });
    writeBrand(root, "zzz", "Late");
    expect(listChannelDirs(root, rootReal)).toEqual({ channels: [], capped: true });
    expect(list(root).truncated).toBe(true);
  });

  it("reuses the brand summary between polls until it expires or is refreshed", async () => {
    const root = makeTempDir("oc-studio-nested-brand-cache-");
    writeBrand(root, "client-a", "Before");
    const handlers = makeHandlers(root);
    const clock = vi.spyOn(Date, "now").mockReturnValue(1_000_000);
    try {
      const brand = async (refresh = false, projectSlug = "client-a:p") =>
        (await handlers.getState({ sessionID: "s1", refresh, projectSlug })).brandSummary.brandName;
      expect(await brand()).toBe("Before");
      writeBrand(root, "client-a", "After");
      writeBrand(root, "client-b", "Other");
      expect(await brand()).toBe("Before");
      expect(await brand(false, "client-b:p")).toBe("Other");
      expect(await brand(true)).toBe("After");
      writeBrand(root, "client-a", "Listed");
      await handlers.listAssets({ sessionID: "s1", refresh: true });
      expect(await brand()).toBe("Listed");
      writeBrand(root, "client-a", "Expired");
      clock.mockReturnValue(1_010_000);
      expect(await brand()).toBe("Expired");
    } finally {
      clock.mockRestore();
    }
  });

  it("keeps the 128 newest campaigns across all projects folders", () => {
    const root = makeTempDir("oc-studio-nested-project-cap-");
    const day = (i: number) => new Date(Date.UTC(2026, 0, 1 + i)).toISOString().slice(0, 10);
    const ids = Array.from({ length: 130 }, (_, i) => {
      const slug = `${day(i)}-c`;
      // The oldest ones sit at the top level, which is read first.
      const channel = i < 2 ? undefined : i % 2 ? "client-a" : "client-b";
      mkdirSync(join(root, channel ?? ".", "projects", slug), { recursive: true });
      return channel ? `${channel}:${slug}` : slug;
    });
    expect(listWorkspaceProjects(root).map((project) => project.id)).toEqual(ids.slice(2).reverse());
  });

  it("shares one scan budget and spends it on the newest campaigns first", () => {
    const root = makeTempDir("oc-studio-nested-budget-");
    writeTree(root, ["projects/2025-01-01-oldest/a.png"]);
    for (let p = 1; p <= 5; p += 1) {
      const dir = join(root, "client-a", "projects", `2026-01-0${p}-new`);
      mkdirSync(dir, { recursive: true });
      for (let i = 0; i < 5000; i += 1) writeFileSync(join(dir, `${i}.png`), "");
    }
    const counts = listWorkspaceProjects(root).map((project) => project.assetCount);
    expect(counts).toEqual([5000, 5000, 5000, 5000, 5000, 0]);
  }, 60_000);

  it("skips work folders relative to the channel project root", () => {
    const root = makeTempDir("oc-studio-nested-skip-");
    writeTree(root, ["acme/projects/p/exports/a.png", "acme/projects/p/exports/reel-work/frame.png"]);
    expect(listWorkspaceProjects(root)).toEqual([expect.objectContaining({ id: "acme:p", assetCount: 1 })]);
  });
});

describe("channel prefix in campaign references", () => {
  const SLUG = "2026-12-29-launch";

  function makeRuntime(workspaceDir: string) {
    const data = new Map<string, unknown>();
    const runtime = createStudioRuntime({
      ctx: { session: { get: async () => ({}) } },
      getConfig: createDefaultConfig,
      effortState: new EffortStateManager(),
      storage: {
        get: async (key: string) => structuredClone(data.get(key)),
        set: async (key: string, value: unknown) => void data.set(key, structuredClone(value)),
        remove: async (key: string) => void data.delete(key),
      },
      workspaceDir,
      cooldowns: {},
      hardware: { limits: async () => ({ maxHeavyConcurrentJobs: 2, maxParallelStaticJobs: 4 }) },
      getStaticActive: () => 0,
      getModelCatalog: async () => [],
      signal: new AbortController().signal,
      emitState: async () => undefined,
      emitWorker: async () => undefined,
      onGateChange: () => undefined,
    } as unknown as Parameters<typeof createStudioRuntime>[0]);
    const activeProject = () =>
      (data.get("oc-studio:continuity:v1:root") as { activeProject?: string } | undefined)?.activeProject;
    return { runtime, activeProject };
  }

  it.each([
    [`Work in acme/projects/${SLUG}/brief.md`, `acme/projects/${SLUG}`],
    [`Work in projects/${SLUG}/brief.md`, `projects/${SLUG}`],
    [`Work in \`./acme/projects/${SLUG}\`.`, `acme/projects/${SLUG}`],
    [`Read <ws>/acme/projects/${SLUG}/brief.md`, `acme/projects/${SLUG}`],
    [`Read <ws>/projects/${SLUG}/brief.md`, `projects/${SLUG}`],
    [`Read /elsewhere/projects/${SLUG}/brief.md`, `projects/${SLUG}`],
    [`Ignore assets/projects/${SLUG}/x.png`, undefined],
  ])("records the campaign of the delegation %s", async (prompt, expected) => {
    const root = makeTempDir("oc-studio-nested-continuity-");
    const { runtime, activeProject } = makeRuntime(root);
    await runtime.wrapBefore(async () => undefined)({
      tool: "subagent", sessionID: "root", id: "call-1",
      input: { agent: "copywriter", prompt: prompt.replace("<ws>", root) },
    } as never);
    await runtime.dispose();
    expect(activeProject()).toBe(expected);
  });

  it.each([
    ["a relative channel path", false, "acme/"],
    ["an absolute channel path", true, "acme/"],
    ["the same slug at the top level", false, ""],
  ])("keeps the campaign of a verified deliverable given as %s", async (_name, absolute, prefix) => {
    const root = makeTempDir("oc-studio-nested-deliverable-");
    const path = `${prefix}projects/${SLUG}/exports/hero.png`;
    writeTree(root, [path]);
    const { runtime, activeProject } = makeRuntime(root);
    runtime.watchdogOptions.onWorkerCompleted({
      rootSessionID: "root", childSessionID: "child", agent: "art-director",
      finalText: `Produced files:\n- ${absolute ? join(root, path) : path}`, producedFiles: [],
    } as never);
    await vi.waitFor(() => expect(activeProject()).toBe(`${prefix}projects/${SLUG}`));
    await runtime.dispose();
  });

  it("claims prose mentions of channel deliverables", () => {
    const text = [
      `Saved \`acme/projects/${SLUG}/exports/hero.png\` and projects/${SLUG}/exports/hero.png.`,
      `Unrelated: assets/projects/x/a.png, /abs/acme/projects/x/a.png, ../projects/x/a.png`,
    ].join("\n");
    expect(extractClaimedPaths(text).mentioned)
      .toEqual([`acme/projects/${SLUG}/exports/hero.png`, `projects/${SLUG}/exports/hero.png`]);
  });

  const councilProject = (...prompts: string[]) => {
    const effortState = new EffortStateManager();
    for (const prompt of prompts) assignCouncil(effortState, "s1", { round: "ideation" }, undefined, prompt);
    return getCouncils(effortState, "s1").map((council) => council.projectId);
  };

  it("keeps councils of the same slug in different channels apart", () => {
    expect(councilProject(
      `Ideate for client-a/projects/${SLUG}/brief.md`,
      `Ideate for client-b/projects/${SLUG}.`,
      `Ideate for projects/${SLUG}`,
    )).toEqual([`client-a:${SLUG}`, `client-b:${SLUG}`, SLUG]);
  });

  it("reads council campaigns from backslash and absolute paths", () => {
    expect(councilProject(`Ideate for client-a\\projects\\${SLUG}`)).toEqual([`client-a:${SLUG}`]);
    expect(councilProject(`Ideate for /home/u/ws/projects/${SLUG}`)).toEqual([SLUG]);
    expect(councilProject(`Read client-a/projects/${SLUG}/brief.md, saved at /w/client-a/projects/${SLUG}`))
      .toEqual([`client-a:${SLUG}`]);
    expect(councilProject(`Compare client-a/projects/${SLUG} with client-b/projects/${SLUG}`)).toEqual([undefined]);
    expect(councilProject(`See assets/projects/${SLUG}`)).toEqual([undefined]);
  });
});
