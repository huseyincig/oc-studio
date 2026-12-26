import {
  existsSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
  symlinkSync,
  utimesSync,
  writeFileSync,
} from "node:fs";
import { homedir, tmpdir } from "node:os";
import { dirname, isAbsolute, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, describe, expect, it } from "vitest";
import {
  OC_CLIENT_COMMAND_DESCRIPTION,
  OC_CLIENT_COMMAND_NAME,
  OC_INIT_COMMAND_DESCRIPTION,
  OC_INIT_COMMAND_NAME,
  buildClientSubfolderCommandText,
  createClientSubfolderWorkspace,
  initClientWorkspace,
  listWorkspaceProjects,
  registerClientWorkspaceCommands,
  resolveSharedLibraryDir,
  slugifyClientName,
} from "../src/client-workspace.js";
import {
  OC_CLIENT_INIT_INPUT_SCHEMA,
  OC_CLIENT_INIT_TOOL_NAME,
  registerClientWorkspaceTool,
} from "../src/client-workspace-tool.js";
import { createDefaultConfig, DEFAULT_ASSET_DIRS, loadConfig } from "../src/config.js";
import { EffortStateManager } from "../src/effort-state.js";
import plugin from "../src/index.js";
import { OcStudioRpc } from "../src/rpc.js";
import { createServerHandlers } from "../src/server-handlers.js";
import { createToolSurfaceManager } from "../src/tool-surfaces.js";
import { listWorkspaceAssets } from "../src/workspace-assets.js";
import { makeHostMock } from "./host-mock.js";

const packageRoot = join(dirname(fileURLToPath(import.meta.url)), "..");
const tempDirs: string[] = [];

function makeTempDir(prefix: string): string {
  const dir = mkdtempSync(join(tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

function writeFile(path: string, content = "x"): void {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, content, "utf8");
}

function writeJson(path: string, value: unknown): void {
  writeFile(path, `${JSON.stringify(value, null, 2)}\n`);
}

function writeFileAt(path: string, timestamp: string, content = "x"): void {
  writeFile(path, content);
  const when = new Date(timestamp);
  utimesSync(path, when, when);
}

afterEach(() => {
  for (const dir of tempDirs.splice(0)) {
    rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  }
});

function makeHandlers(workspace: string, config = createDefaultConfig()) {
  const path = "/global/oc-studio.json";
  return createServerHandlers({
    ctx: { session: { get: async () => ({}) } } as never,
    config,
    loaded: {
      config,
      warnings: [],
      configPaths: { global: path, loaded: [path] },
      globalPath: path,
      loadedPaths: [path],
    },
    effortState: new EffortStateManager(),
    getModelCatalog: async () => [],
    workspaceDir: workspace,
    toolSurfaces: createToolSurfaceManager({ workspaceDir: workspace, findOnPath: () => undefined }),
    emitState: async () => undefined,
    emitPreview: async () => undefined,
  });
}

describe("Phase 2 config defaults and shared library", () => {
  it("adds projects to DEFAULT_ASSET_DIRS and keeps sharedLibraryDir optional", () => {
    expect(DEFAULT_ASSET_DIRS).toEqual([
      "assets",
      "outputs",
      "exports",
      "deliverables",
      "brand",
      "projects",
    ]);
    expect(createDefaultConfig().global.sharedLibraryDir).toBeUndefined();
  });

  it("parses trimmed sharedLibraryDir and ignores invalid values", () => {
    const workspaceDir = makeTempDir("oc-studio-shared-ws-");
    const userConfigDir = makeTempDir("oc-studio-shared-user-");
    writeJson(join(userConfigDir, "oc-studio.json"), {
      global: { sharedLibraryDir: "  ~/shared-library  " },
    });
    const loaded = loadConfig({ workspaceDir, packageRoot, userConfigDir });
    expect(loaded.config.global.sharedLibraryDir).toBe("~/shared-library");

    const invalidWs = makeTempDir("oc-studio-shared-bad-ws-");
    const invalidUser = makeTempDir("oc-studio-shared-bad-user-");
    writeJson(join(invalidUser, "oc-studio.json"), { global: { sharedLibraryDir: "   " } });
    const invalid = loadConfig({ workspaceDir: invalidWs, packageRoot, userConfigDir: invalidUser });
    expect(invalid.config.global.sharedLibraryDir).toBeUndefined();
    expect(invalid.warnings.join(" ")).toContain("sharedLibraryDir");
  });

  it("resolves shared library paths with ~ expansion and no default duplication", () => {
    expect(resolveSharedLibraryDir()).toBeUndefined();
    expect(resolveSharedLibraryDir("   ")).toBeUndefined();
    expect(resolveSharedLibraryDir("~/brand-library", "/home/alice")).toBe(
      resolve("/home/alice", "brand-library"),
    );
    expect(resolveSharedLibraryDir("~", "/home/alice")).toBe(resolve("/home/alice"));
    expect(resolveSharedLibraryDir("/opt/shared library")).toBe(resolve("/opt/shared library"));
    const relative = resolveSharedLibraryDir("relative/library");
    expect(relative).toBeDefined();
    expect(isAbsolute(relative!)).toBe(true);
  });
});

describe("listWorkspaceProjects", () => {
  it("lists dated projects newest-first, counts assets, and skips hidden or linked entries", () => {
    const workspace = makeTempDir("oc-studio-projects-");
    const outside = makeTempDir("oc-studio-projects-outside-");
    writeFile(join(outside, "brief.md"), "outside");
    const alpha = join(workspace, "projects", "2026-01-10-alpha");
    writeFile(join(alpha, "brief.md"), "# Alpha");
    writeFile(join(alpha, "sources", "hero.kra"), "x");
    writeFile(join(alpha, "exports", "hero.png"), "x");
    writeFile(join(workspace, "projects", "2026-01-10-zeta", "notes.md"), "x");
    writeFile(join(workspace, "projects", "2026-01-05-beta", "brief.md"), "x");
    writeFile(join(workspace, "projects", ".hidden", "brief.md"), "x");
    writeFile(join(workspace, "projects", "node_modules", "x.png"), "x");
    writeFile(join(workspace, "projects", "README.md"), "x");
    symlinkSync(outside, join(workspace, "projects", "2026-02-01-link"));
    symlinkSync(join(outside, "brief.md"), join(workspace, "projects", "2026-01-05-beta", "linked.md"));

    const projects = listWorkspaceProjects(workspace);
    expect(projects.map((project) => project.id)).toEqual([
      "2026-01-10-zeta",
      "2026-01-10-alpha",
      "2026-01-05-beta",
    ]);
    const alphaSummary = projects.find((project) => project.id === "2026-01-10-alpha")!;
    expect(alphaSummary).toMatchObject({
      path: "projects/2026-01-10-alpha",
      hasBrief: true,
      assetCount: 3,
    });
    expect(alphaSummary.modifiedAt).toEqual(expect.any(String));
    expect(projects[0]).toMatchObject({ hasBrief: false, assetCount: 1 });
    expect(projects[2]).toMatchObject({ hasBrief: true, assetCount: 1 });
  });

  it("sorts undated projects by modifiedAt descending and rejects symlinked projects dirs", () => {
    const workspace = makeTempDir("oc-studio-projects-mtime-");
    writeFileAt(join(workspace, "projects", "legacy-old", "art.png"), "2025-01-01T00:00:00.000Z");
    writeFileAt(join(workspace, "projects", "legacy-new", "art.png"), "2025-06-01T00:00:00.000Z");
    expect(listWorkspaceProjects(workspace).map((project) => project.id)).toEqual([
      "legacy-new",
      "legacy-old",
    ]);

    const linkedWorkspace = makeTempDir("oc-studio-projects-linked-");
    const outside = makeTempDir("oc-studio-projects-linked-outside-");
    writeFile(join(outside, "2026-01-01-evil", "brief.md"), "x");
    symlinkSync(outside, join(linkedWorkspace, "projects"));
    expect(listWorkspaceProjects(linkedWorkspace)).toEqual([]);
    expect(listWorkspaceProjects(makeTempDir("oc-studio-projects-missing-"))).toEqual([]);
  });

  it("reserves scope names all and __brand__", () => {
    const ws = makeTempDir("oc-studio-projects-reserved-");
    for (const id of ["all", "ALL", "__brand__", "2026-12-25-launch"]) writeFile(join(ws, "projects", id, "brief.md"), "x");
    expect(listWorkspaceProjects(ws).map((p) => p.id)).toEqual(["2026-12-25-launch"]);
  });
});

describe("initClientWorkspace and /oc-init", () => {
  it("creates the folder scaffold and starter brand memory files", () => {
    const workspace = makeTempDir("oc-studio-init-");
    const result = initClientWorkspace(workspace, {
      clientName: "Acme Studio",
      language: "Turkish",
    });
    expect(result.workspaceRoot).toBe(resolve(workspace));
    expect(result.skipped).toEqual([]);
    expect(result.created).toHaveLength(10);
    for (const relativeDir of [
      "brand",
      "assets/logos",
      "assets/products",
      "assets/images",
      "assets/videos",
      "assets/templates",
      "projects",
    ]) {
      expect(statSync(join(workspace, relativeDir)).isDirectory()).toBe(true);
      expect(result.created).toContain(relativeDir);
    }
    const profile = readFileSync(join(workspace, "brand", "profile.md"), "utf8");
    expect(profile).toContain("Acme Studio");
    expect(profile).toContain("Permanent approved brand memory");
    expect(profile).toContain("projects/YYYY-MM-DD-slug/");
    const voice = readFileSync(join(workspace, "brand", "brand-voice.md"), "utf8");
    expect(voice).toContain("projects/YYYY-MM-DD-slug/");
    const kit = JSON.parse(readFileSync(join(workspace, "brand", "brand-kit.json"), "utf8")) as Record<string, unknown>;
    expect(kit.client).toBe("Acme Studio");
    expect(kit.language).toBe("Turkish");
    expect(kit.palette).toEqual({ primary: [], supporting: [], accent: [], text: [] });
    expect(kit.typography).toEqual({ display: "", body: "", caption: "" });
    expect(kit.disclosures).toEqual([]);
    expect(kit.visualConstants).toMatchObject({
      safeZones: { still_9x16: { top: 250, bottom: 380 }, video_captions_9x16: { top: 150, leftMin: 96 } },
    });
    expect(result.created).toEqual(expect.arrayContaining(["brand/profile.md", "brand/brand-kit.json", "brand/brand-voice.md"]));
  });

  it("is idempotent and never overwrites existing brand files", () => {
    const workspace = makeTempDir("oc-studio-init-idem-");
    writeFile(join(workspace, "brand", "profile.md"), "CUSTOM PROFILE");
    writeFile(join(workspace, "brand", "brand-voice.md"), "CUSTOM VOICE");
    const first = initClientWorkspace(workspace, { clientName: "Other" });
    expect(first.created).not.toContain("brand/profile.md");
    expect(first.created).not.toContain("brand/brand-voice.md");
    expect(first.created).toContain("brand/brand-kit.json");
    expect(first.skipped).toEqual(
      expect.arrayContaining(["brand/profile.md", "brand/brand-voice.md"]),
    );
    const second = initClientWorkspace(workspace, { clientName: "Different" });
    expect(second.created).toEqual([]);
    expect(second.skipped).toEqual(
      expect.arrayContaining([
        "brand",
        "projects",
        "brand/profile.md",
        "brand/brand-kit.json",
        "brand/brand-voice.md",
      ]),
    );
    expect(readFileSync(join(workspace, "brand", "profile.md"), "utf8")).toBe("CUSTOM PROFILE");
    expect(readFileSync(join(workspace, "brand", "brand-voice.md"), "utf8")).toBe("CUSTOM VOICE");
  });

  it("confines initialization when a target folder is a symlink outside the workspace", () => {
    const workspace = makeTempDir("oc-studio-init-escape-");
    const outside = makeTempDir("oc-studio-init-outside-");
    symlinkSync(outside, join(workspace, "brand"));
    const result = initClientWorkspace(workspace, { clientName: "Escape" });
    expect(result.created).not.toContain("brand");
    expect(result.created).not.toContain("brand/profile.md");
    expect(result.skipped).toEqual(
      expect.arrayContaining(["brand", "brand/profile.md", "brand/brand-kit.json"]),
    );
    expect(existsSync(join(outside, "profile.md"))).toBe(false);
    expect(existsSync(join(outside, "brand-kit.json"))).toBe(false);
  });

  it("skips symlinked brand and dangling assets symlinks", () => {
    const ws = makeTempDir("oc-studio-init-symlink-");
    const outsideBrand = makeTempDir("oc-studio-init-symlink-brand-");
    symlinkSync(outsideBrand, join(ws, "brand")); symlinkSync(join(outsideBrand, "missing-assets"), join(ws, "assets"));
    const result = initClientWorkspace(ws, { clientName: "Symlink Guard" });
    expect(result.created).toEqual(["projects"]);
    expect(result.skipped).toEqual(expect.arrayContaining(["brand", "brand/profile.md", "brand/brand-kit.json", "brand/brand-voice.md", "assets/logos", "assets/products", "assets/images", "assets/videos", "assets/templates"]));
    for (const path of [join(ws, "brand"), join(ws, "assets")]) expect(lstatSync(path).isSymbolicLink()).toBe(true);
    expect([existsSync(join(outsideBrand, "profile.md")), existsSync(join(outsideBrand, "brand-kit.json")), existsSync(join(outsideBrand, "missing-assets"))]).toEqual([false, false, false]);
  });

  it("registers and executes /oc-init against the session workspace", async () => {
    const setup = makeClientCommands({ language: "Turkish" });
    expect(setup.names).toEqual(["oc-init", "oc-client"]);
    expect([OC_INIT_COMMAND_NAME, OC_CLIENT_COMMAND_NAME]).toEqual(["oc-init", "oc-client"]);
    expect(OC_INIT_COMMAND_DESCRIPTION).toContain("Example: /oc-init Yuvana");
    expect(OC_CLIENT_COMMAND_DESCRIPTION).toContain("Example: /oc-client Yuvana");
    expect(`${OC_INIT_COMMAND_DESCRIPTION}${OC_CLIENT_COMMAND_DESCRIPTION}`).not.toMatch(/[<>\[\]]/);

    await setup.run("oc-init", "  Yuvana  ");
    const profilePath = join(setup.session, "brand", "profile.md");
    expect(readFileSync(profilePath, "utf8")).toContain("Yuvana");
    expect(existsSync(join(setup.fallback, "projects"))).toBe(false);
    expect(setup.synthetic).toHaveLength(1);
    expect(setup.synthetic[0]).toMatchObject({ sessionID: "s1", description: "oc-init", resume: true });
    expect(setup.synthetic[0]!.text).toContain("Created:");
    expect(setup.synthetic[0]!.text).toContain("naturally in conversation");

    writeFileSync(profilePath, "keep me", "utf8");
    await setup.run("oc-init");
    expect(readFileSync(profilePath, "utf8")).toBe("keep me");
    expect(setup.synthetic[1]!.text).toContain("Already present or preserved:");
    expect(setup.synthetic[1]!.text).toContain("brand/profile.md");
  });

  it("initializes without a client name", async () => {
    const setup = makeClientCommands();
    await setup.run("oc-init");
    expect(readFileSync(join(setup.session, "brand", "profile.md"), "utf8")).toContain("# Client - Brand Profile");
  });

  it("is wired into the plugin next to /oc-doctor", async () => {
    const host = makeHostMock(tempDirs);
    const cleanup = await plugin.setup(host.ctx);
    try {
      expect(["oc-init", "oc-client", "oc-doctor"].every((name) => host.commands.has(name))).toBe(true);
      expect(host.commands.has("oc-init-client")).toBe(false);
      expect(host.tools.has("oc_client_init")).toBe(true);
    } finally {
      if (typeof cleanup === "function") await cleanup();
    }
  });
});

type Turn = { sessionID: string; text: string; description?: string; resume?: boolean };
type ClientCommand = { execute: (input: { sessionID: string; prompt?: { text?: string } }) => Promise<void> };

function makeClientCommands(options: { language?: string } = {}) {
  const definitions = new Map<string, ClientCommand>();
  const fallback = makeTempDir("oc-studio-cmd-fallback-");
  const session = makeTempDir("oc-studio-cmd-session-");
  const synthetic: Turn[] = [];
  const names = registerClientWorkspaceCommands(
    { add: (definition: ClientCommand & { name: string }) => { definitions.set(definition.name, definition); } },
    {
      ctx: {
        session: {
          get: async () => ({ data: { location: { directory: session } } }),
          synthetic: async (input: Turn) => { synthetic.push(input); },
        },
      },
      workspaceDir: fallback,
      ...options,
    },
  );
  const run = (name: string, text?: string) =>
    definitions.get(name)!.execute({ sessionID: "s1", ...(text === undefined ? {} : { prompt: { text } }) });
  return { names, run, session, fallback, synthetic };
}

describe("client subfolder workspaces and /oc-client", () => {
  it("slugifies Turkish names into bounded ASCII", () => {
    expect(slugifyClientName("Mis Süt")).toBe("mis-sut");
    expect(slugifyClientName("İĞŞÖÜÇ ığşöüç I")).toBe("igsouc-igsouc-i");
    expect(slugifyClientName("I\u0307pek Gu\u0308n")).toBe("ipek-gun");
    expect(slugifyClientName("  Café -- Déjà_Vu!  ")).toBe("cafe-deja-vu");
    expect(slugifyClientName("../../etc/passwd")).toBe("etc-passwd");
    expect(slugifyClientName(`${"a".repeat(63)} b`)).toBe("a".repeat(63));
    expect(slugifyClientName("x".repeat(90))).toHaveLength(64);
    for (const name of ["", "   ", ".", "..", "!!!", "мир"]) expect(slugifyClientName(name)).toBe("");
  });

  it("creates the client folder from /oc-client without touching the root", async () => {
    const setup = makeClientCommands({ language: "Turkish" });
    await setup.run("oc-client", "Mis Süt");
    const target = join(setup.session, "mis-sut");
    expect(readFileSync(join(target, "brand", "profile.md"), "utf8")).toContain("Mis Süt");
    expect(readFileSync(join(target, "brand", "brand-voice.md"), "utf8")).toContain("Mis Süt");
    expect(JSON.parse(readFileSync(join(target, "brand", "brand-kit.json"), "utf8"))).toMatchObject({ client: "Mis Süt", language: "Turkish" });
    expect(statSync(join(target, "projects")).isDirectory()).toBe(true);
    expect(existsSync(join(setup.session, "brand"))).toBe(false);
    expect(setup.synthetic[0]).toMatchObject({ sessionID: "s1", description: "oc-client", resume: true });
    expect(setup.synthetic[0]!.text).toContain("mis-sut/");
    expect(setup.synthetic[0]!.text).toContain("as the OpenCode workspace");
    expect(setup.synthetic[0]!.text).toContain('targets: ["studio-isolation"]');

    writeFileSync(join(target, "brand", "profile.md"), "keep me", "utf8");
    await setup.run("oc-client", "Mis Süt");
    expect(readFileSync(join(target, "brand", "profile.md"), "utf8")).toBe("keep me");
  });

  it("gives usage guidance for a missing or unusable name without throwing", async () => {
    const setup = makeClientCommands();
    for (const text of [undefined, "   ", "..", "!!!"]) await setup.run("oc-client", text);
    expect(setup.synthetic).toHaveLength(4);
    for (const turn of setup.synthetic) {
      expect(turn.text).toContain("Example: /oc-client Yuvana");
      expect(turn.text).not.toMatch(/[<>\[\]]/);
    }
    expect(readdirSync(setup.session)).toEqual([]);
  });

  it("reports the new folder and rejects blank names", () => {
    const root = makeTempDir("oc-studio-client-");
    const result = createClientSubfolderWorkspace(root, "Mis Süt");
    expect(result).toMatchObject({ workspaceRoot: resolve(root), targetDir: join(resolve(root), "mis-sut"), relativeDir: "mis-sut", slug: "mis-sut", skipped: [] });
    expect(result.alreadyRoot).toBeUndefined();
    expect(result.created).toContain("brand/profile.md");
    for (const name of ["", "  ", "..", "!!!"]) expect(() => createClientSubfolderWorkspace(root, name)).toThrow(/client name/i);
    expect(() => createClientSubfolderWorkspace(" ", "Acme")).toThrow(/workspaceDir/);
  });

  it("refuses symlinked targets and a file in the way, and keeps traversal inside", () => {
    const root = makeTempDir("oc-studio-client-link-");
    const outside = makeTempDir("oc-studio-client-outside-");
    symlinkSync(outside, join(root, "acme"));
    symlinkSync(join(outside, "missing"), join(root, "dangling"));
    writeFile(join(root, "taken"), "file");
    for (const name of ["Acme", "Dangling"]) expect(() => createClientSubfolderWorkspace(root, name)).toThrow(/symlink|outside/i);
    expect(() => createClientSubfolderWorkspace(root, "Taken")).toThrow(/not a folder/);
    expect(readdirSync(outside)).toEqual([]);

    const traversal = createClientSubfolderWorkspace(root, "../../escape");
    expect(traversal.targetDir).toBe(join(resolve(root), "escape"));
  });

  it("does not nest slug/slug inside an initialized client root", () => {
    const parent = makeTempDir("oc-studio-client-nest-");
    const root = join(parent, "Yuvana");
    mkdirSync(join(root, "brand"), { recursive: true });
    const result = createClientSubfolderWorkspace(root, "Yuvana");
    expect(result).toMatchObject({ alreadyRoot: true, relativeDir: ".", slug: "yuvana" });
    expect(existsSync(join(root, "yuvana"))).toBe(false);
    expect(existsSync(join(root, "brand", "profile.md"))).toBe(true);

    const fresh = join(parent, "acme");
    mkdirSync(fresh);
    expect(createClientSubfolderWorkspace(fresh, "Acme").relativeDir).toBe("acme");
  });

  it("recognizes initialized roots with Turkish or spaced folder names", () => {
    const parent = makeTempDir("oc-studio-client-nest-tr-");
    for (const name of ["Mis Süt", "Işık", "Acme Co"]) {
      const root = join(parent, name);
      mkdirSync(join(root, "brand"), { recursive: true });
      expect(createClientSubfolderWorkspace(root, name)).toMatchObject({ alreadyRoot: true, relativeDir: "." });
      expect(existsSync(join(root, slugifyClientName(name)))).toBe(false);
    }
  });

  it("rejects structural and Windows device names", async () => {
    const reserved = ["Projects", "Brand", "Assets", "CON", "prn", "AUX", "NUL", "COM0", "COM1", "LPT9"];
    const root = makeTempDir("oc-studio-client-reserved-");
    for (const name of reserved) expect(() => createClientSubfolderWorkspace(root, name)).toThrow(/reserved/);
    expect(readdirSync(root)).toEqual([]);

    const setup = makeClientCommands();
    for (const name of reserved) await setup.run("oc-client", name);
    expect(readdirSync(setup.session)).toEqual([]);
    expect(setup.synthetic).toHaveLength(reserved.length);
    for (const turn of setup.synthetic) {
      expect(turn.text).toContain("reserved");
      expect(turn.text).toContain("Example: /oc-client Yuvana");
      expect(turn.text).not.toMatch(/[<>\[\]]/);
    }
    expect(createClientSubfolderWorkspace(root, "Brand Studio").slug).toBe("brand-studio");
    expect(createClientSubfolderWorkspace(root, "COM10").slug).toBe("com10");
  });

  it("defers the isolation offer until the new client folder is the workspace", async () => {
    const setup = makeClientCommands();
    await setup.run("oc-client", "Acme");
    expect(setup.synthetic[0]!.text).toContain("only after acme/ is opened as the workspace");

    await setup.run("oc-init");
    expect(setup.synthetic[1]!.text).toContain('targets: ["studio-isolation"]');
    expect(setup.synthetic[1]!.text).not.toContain("is opened as the workspace");

    const rooted = buildClientSubfolderCommandText({
      workspaceRoot: "/w/acme", targetDir: "/w/acme", relativeDir: ".", slug: "acme", alreadyRoot: true, created: [], skipped: [],
    });
    expect(rooted).toContain('targets: ["studio-isolation"]');
    expect(rooted).not.toContain("is opened as the workspace");
  });
});

describe("oc_client_init tool", () => {
  type Tool = {
    name: string;
    input: Record<string, unknown>;
    options?: Record<string, unknown>;
    execute: (input: unknown, context?: { sessionID?: string; signal?: AbortSignal }) => Promise<{ content: string; output: Record<string, unknown> }>;
  };

  function makeTool() {
    const session = makeTempDir("oc-studio-tool-session-");
    const fallback = makeTempDir("oc-studio-tool-fallback-");
    let tool: Tool | undefined;
    registerClientWorkspaceTool(
      { add: (definition: unknown) => { tool = definition as Tool; } },
      { workspaceDir: fallback, ctx: { session: { get: async () => ({ location: { directory: session } }) } } },
    );
    return { tool: tool!, session, fallback };
  }

  it("is a direct tool with a strict input schema", () => {
    const { tool } = makeTool();
    expect(tool.name).toBe(OC_CLIENT_INIT_TOOL_NAME);
    expect(tool.options).toEqual({ codemode: false });
    expect(tool.input).toBe(OC_CLIENT_INIT_INPUT_SCHEMA);
    expect(OC_CLIENT_INIT_INPUT_SCHEMA).toMatchObject({
      type: "object",
      additionalProperties: false,
      required: ["mode"],
      properties: {
        mode: { enum: ["current", "subfolder"] },
        clientName: { type: "string", minLength: 1, maxLength: 80 },
        language: { type: "string", maxLength: 40 },
      },
    });
  });

  it("initializes the current session workspace", async () => {
    const { tool, session, fallback } = makeTool();
    const result = await tool.execute({ mode: "current", clientName: "Acme", language: "Turkish" }, { sessionID: "s1" });
    expect(result.output).toMatchObject({ ok: true, mode: "current", workspaceRoot: session, targetDir: session, relativeDir: "." });
    expect(result.output).not.toHaveProperty("slug");
    expect(result.output.created).toContain("brand/profile.md");
    expect(result.output.nextStep).toEqual(expect.any(String));
    expect(result.content).toContain(session);
    expect(existsSync(join(fallback, "brand"))).toBe(false);
  });

  it("creates a client subfolder", async () => {
    const { tool, session } = makeTool();
    const result = await tool.execute({ mode: "subfolder", clientName: "Mis Süt" }, { sessionID: "s1" });
    expect(result.output).toMatchObject({ ok: true, mode: "subfolder", workspaceRoot: session, targetDir: join(session, "mis-sut"), relativeDir: "mis-sut", slug: "mis-sut", skipped: [] });
    expect(result.output).not.toHaveProperty("alreadyRoot");
    expect(readFileSync(join(session, "mis-sut", "brand", "profile.md"), "utf8")).toContain("Mis Süt");
  });

  it("rejects invalid input and aborted calls before writing", async () => {
    const { tool, session } = makeTool();
    for (const input of [null, {}, { mode: "other" }, { mode: "subfolder" }, { mode: "subfolder", clientName: "  " }]) {
      await expect(tool.execute(input, { sessionID: "s1" })).rejects.toThrow(/oc_client_init|client name/i);
    }
    await expect(tool.execute({ mode: "current" }, { sessionID: "s1", signal: AbortSignal.abort() })).rejects.toThrow();
    expect(readdirSync(session)).toEqual([]);
  });
});

describe("master to derivative lineage", () => {
  const project = "2026-04-05-lineage";
  const base = `projects/${project}`;
  const BEFORE = "2026-04-05T10:00:00.000Z";
  const AFTER = "2026-04-05T11:00:00.000Z";

  function scan(workspace: string) {
    const assets = listWorkspaceAssets(workspace, createDefaultConfig().global.assetDirs);
    return new Map(assets.map((asset) => [asset.path, asset]));
  }

  it("links one master to every recognized derivative and keeps the primary companionPreview", () => {
    const ws = makeTempDir("oc-studio-lineage-");
    const master = `${base}/sources/campaign_v01.svg`;
    const derivatives = [
      "exports/campaign_v01.png",
      "exports/campaign_v01.webp",
      "exports/campaign_v01-1080x1920.png",
      "exports/campaign_v01@2x.png",
      "exports/campaign_v01@3x.png",
      "deliverables/campaign_v01-web.jpg",
      "deliverables/campaign_v01-print.pdf",
      "deliverables/campaign_v01.jpeg",
    ].map((path) => `${base}/${path}`);
    for (const path of [master, ...derivatives]) writeFileAt(join(ws, path), BEFORE);
    const byPath = scan(ws);
    for (const path of derivatives) {
      expect(byPath.get(path)?.sourceMaster, path).toBe(master);
      expect(byPath.get(path), path).not.toHaveProperty("sourceNewer");
    }
    expect(byPath.get(master)?.companionPreview).toBe(`${base}/exports/campaign_v01.png`);
    expect(byPath.get(master)).not.toHaveProperty("sourceMaster");
    expect(byPath.get(`${base}/exports/campaign_v01.png`)).toMatchObject({ assetRole: "export", companionPreview: master });
    expect(byPath.get(`${base}/exports/campaign_v01.webp`)?.companionPreview).toBeUndefined();
    expect(byPath.get(`${base}/exports/campaign_v01.webp`)?.assetRole).toBeUndefined();
  });

  it("marks sourceNewer only when the master is more than 2000 ms newer", () => {
    const ws = makeTempDir("oc-studio-lineage-stale-");
    writeFileAt(join(ws, base, "sources", "poster.kra"), "2026-04-05T10:00:10.000Z");
    const cases: Array<[string, string, true | undefined]> = [
      ["poster.png", "2026-04-05T10:00:00.000Z", true],
      ["poster-web.png", "2026-04-05T10:00:07.999Z", true],
      ["poster-print.png", "2026-04-05T10:00:08.000Z", undefined],
      ["poster@2x.png", "2026-04-05T10:00:10.000Z", undefined],
      ["poster@3x.png", "2026-04-05T10:00:20.000Z", undefined],
    ];
    for (const [name, at] of cases) writeFileAt(join(ws, base, "exports", name), at);
    const byPath = scan(ws);
    for (const [name, , newer] of cases) {
      expect(byPath.get(`${base}/exports/${name}`)?.sourceMaster, name).toBe(`${base}/sources/poster.kra`);
      expect(byPath.get(`${base}/exports/${name}`)?.sourceNewer, name).toBe(newer);
    }
  });

  it("leaves ambiguous, cross-project, cross-kind, and unrelated files unlinked", () => {
    const ws = makeTempDir("oc-studio-lineage-unlinked-");
    const other = "projects/2026-04-06-other";
    const unlinked = [
      `${base}/exports/twin.png`,
      `${base}/exports/hero-alt.png`,
      `${base}/exports/hero-1080.png`,
      `${base}/exports/hero.mp4`,
      `${other}/exports/hero.png`,
      "exports/hero.png",
      "assets/elsewhere/hero.png",
    ];
    for (const path of [
      `${base}/sources/twin.svg`,
      `${base}/sources/twin.kra`,
      `${base}/sources/hero.svg`,
      ...unlinked,
    ]) writeFileAt(join(ws, path), path.includes("/sources/") ? AFTER : BEFORE);
    const byPath = scan(ws);
    for (const path of unlinked) {
      expect(byPath.get(path), path).toBeDefined();
      expect(byPath.get(path), path).not.toHaveProperty("sourceMaster");
      expect(byPath.get(path), path).not.toHaveProperty("sourceNewer");
    }
  });

  it("links unscoped masters to workspace-root exports", () => {
    const ws = makeTempDir("oc-studio-lineage-root-");
    writeFileAt(join(ws, "assets", "card.xcf"), AFTER);
    writeFileAt(join(ws, "exports", "card-1080x1350.png"), BEFORE);
    expect(scan(ws).get("exports/card-1080x1350.png")).toMatchObject({
      sourceMaster: "assets/card.xcf",
      sourceNewer: true,
    });
  });
});

describe("project-aware workspace assets", () => {
  it("tags projects, classifies project sources and exports, and pairs within projects", () => {
    const workspace = makeTempDir("oc-studio-project-assets-");
    const projectA = "2026-01-02-campaign-a";
    const projectB = "2026-01-03-campaign-b";
    const files = [
      "assets/logo.png",
      "brand/brand-kit.json",
      "outputs/render.mp4",
      `projects/${projectA}/sources/hero.svg`,
      `projects/${projectA}/exports/hero.webp`,
      `projects/${projectA}/exports/hero.svg`,
      `projects/${projectA}/sources/solo.svg`,
      `projects/${projectA}/sources/poster.xcf`,
      `projects/${projectA}/deliverables/poster.pdf`,
      `projects/${projectA}/sources/art.psd`,
      `projects/${projectA}/sources/vector.ai`,
      `projects/${projectA}/sources/motion.aep`,
      `projects/${projectA}/sources/cut.prproj`,
      `projects/${projectA}/sources/timeline.fcpxml`,
      `projects/${projectA}/sources/edit.xml`,
      `projects/${projectA}/sources/board.json`,
      `projects/${projectB}/sources/hero.kra`,
      `projects/${projectB}/exports/hero.png`,
      `projects/${projectB}/exports/solo.png`,
    ];
    for (const file of files) writeFile(join(workspace, file));
    const assetDirs = createDefaultConfig().global.assetDirs;
    const all = listWorkspaceAssets(workspace, assetDirs);
    const byPath = new Map(all.map((asset) => [asset.path, asset]));
    expect(byPath.get(`projects/${projectA}/sources/hero.svg`)).toMatchObject({
      kind: "image",
      assetRole: "master",
      project: projectA,
      companionPreview: `projects/${projectA}/exports/hero.webp`,
    });
    expect(byPath.get(`projects/${projectA}/exports/hero.webp`)).toMatchObject({
      assetRole: "export",
      project: projectA,
      companionPreview: `projects/${projectA}/sources/hero.svg`,
    });
    expect(byPath.get(`projects/${projectA}/exports/hero.svg`)?.assetRole).toBeUndefined();
    expect(byPath.get(`projects/${projectB}/sources/hero.kra`)).toMatchObject({
      assetRole: "master",
      project: projectB,
      companionPreview: `projects/${projectB}/exports/hero.png`,
    });
    expect(byPath.get(`projects/${projectB}/exports/hero.png`)).toMatchObject({
      assetRole: "export",
      project: projectB,
      companionPreview: `projects/${projectB}/sources/hero.kra`,
    });
    expect(byPath.get(`projects/${projectA}/sources/solo.svg`)?.companionPreview).toBeUndefined();
    expect(byPath.get(`projects/${projectB}/exports/solo.png`)?.assetRole).toBeUndefined();
    expect(byPath.get(`projects/${projectA}/sources/poster.xcf`)).toMatchObject({
      assetRole: "master",
      companionPreview: `projects/${projectA}/deliverables/poster.pdf`,
    });
    for (const name of ["art.psd", "vector.ai", "motion.aep", "cut.prproj", "timeline.fcpxml", "edit.xml", "board.json"]) {
      expect(byPath.get(`projects/${projectA}/sources/${name}`)?.assetRole, name).toBe("master");
    }
    expect(byPath.get(`projects/${projectA}/sources/art.psd`)?.kind).toBe("image");
    expect(byPath.get(`projects/${projectA}/sources/motion.aep`)?.kind).toBe("video");
    expect(byPath.get(`projects/${projectA}/sources/edit.xml`)?.kind).toBe("document");
  });

  it("filters assets by all, __brand__, project id, and rejects invalid ids", () => {
    const workspace = makeTempDir("oc-studio-project-filter-");
    const projectA = "2026-01-02-campaign-a";
    const projectB = "2026-01-03-campaign-b";
    for (const file of [
      "assets/logo.png",
      "brand/brand-kit.json",
      "outputs/render.mp4",
      `projects/${projectA}/sources/hero.svg`,
      `projects/${projectA}/exports/hero.webp`,
      `projects/${projectB}/sources/poster.kra`,
    ]) {
      writeFile(join(workspace, file));
    }
    const assetDirs = createDefaultConfig().global.assetDirs;
    const all = listWorkspaceAssets(workspace, assetDirs);
    expect(listWorkspaceAssets(workspace, assetDirs, undefined, undefined, undefined)).toHaveLength(all.length);
    expect(listWorkspaceAssets(workspace, assetDirs, undefined, undefined, "")).toHaveLength(all.length);
    expect(listWorkspaceAssets(workspace, assetDirs, undefined, undefined, "all")).toHaveLength(all.length);
    const brand = listWorkspaceAssets(workspace, assetDirs, undefined, undefined, "__brand__");
    expect(brand.map((asset) => asset.path).sort()).toEqual([
      "assets/logo.png",
      "brand/brand-kit.json",
    ]);
    const onlyA = listWorkspaceAssets(workspace, assetDirs, undefined, undefined, projectA);
    expect(onlyA.length).toBeGreaterThan(0);
    expect(onlyA.every((asset) => asset.project === projectA)).toBe(true);
    expect(onlyA.map((asset) => asset.path)).toContain(`projects/${projectA}/exports/hero.webp`);
    expect(listWorkspaceAssets(workspace, assetDirs, undefined, undefined, "../escape")).toEqual([]);
    expect(listWorkspaceAssets(workspace, assetDirs, undefined, undefined, "a/b")).toEqual([]);
    expect(listWorkspaceAssets(workspace, assetDirs, undefined, undefined, "a\\b")).toEqual([]);
  });

  it("does not pair project source masters with root exports", () => {
    const ws = makeTempDir("oc-studio-project-root-export-");
    for (const path of ["projects/2026-12-25-a/sources/hero.svg", "exports/hero.png"]) writeFile(join(ws, path), "x");
    const byPath = new Map(listWorkspaceAssets(ws, createDefaultConfig().global.assetDirs).map((asset) => [asset.path, asset]));
    expect([byPath.get("projects/2026-12-25-a/sources/hero.svg")?.assetRole, byPath.get("projects/2026-12-25-a/sources/hero.svg")?.companionPreview, byPath.get("exports/hero.png")?.assetRole, byPath.get("exports/hero.png")?.companionPreview]).toEqual(["master", undefined, undefined, undefined]);
  });

  it("exposes projects, brand profile status, sharedLibraryDir, and listAssets filters over RPC", async () => {
    const workspace = makeTempDir("oc-studio-state-projects-");
    const config = createDefaultConfig();
    config.global.sharedLibraryDir = "~/agency-library";
    initClientWorkspace(workspace, { clientName: "State Client" });
    const projectId = "2026-02-01-launch";
    writeFile(join(workspace, "projects", projectId, "brief.md"), "# Brief");
    writeFile(join(workspace, "projects", projectId, "exports", "cover.png"), "x");
    const handlers = makeHandlers(workspace, config);
    const state = await handlers.getState({ sessionID: "s1" });
    expect(state.projects).toEqual([
      expect.objectContaining({
        id: projectId,
        path: `projects/${projectId}`,
        hasBrief: true,
        assetCount: 2,
      }),
    ]);
    expect(state.brandSummary).toMatchObject({
      hasKit: true,
      hasVoice: true,
      hasProfile: true,
      kitPath: "brand/brand-kit.json",
      voicePath: "brand/brand-voice.md",
      profilePath: "brand/profile.md",
    });
    expect(state.sharedLibraryDir).toBe(resolve(homedir(), "agency-library"));

    const brandAssets = await handlers.listAssets({ sessionID: "s1", project: "__brand__" });
    expect(brandAssets.assets.map((asset) => asset.path).sort()).toEqual([
      "brand/brand-kit.json",
      "brand/brand-voice.md",
      "brand/profile.md",
    ]);
    const projectAssets = await handlers.listAssets({ sessionID: "s1", project: projectId });
    expect(projectAssets.assets.map((asset) => asset.path).sort()).toEqual([
      `projects/${projectId}/brief.md`,
      `projects/${projectId}/exports/cover.png`,
    ]);
    expect(projectAssets.assets.every((asset) => asset.project === projectId)).toBe(true);
    const allAssets = await handlers.listAssets({ sessionID: "s1", project: "all" });
    expect(allAssets.assets.length).toBeGreaterThan(projectAssets.assets.length);
    const noLibrary = await makeHandlers(workspace).getState({ sessionID: "s1" });
    expect(noLibrary).not.toHaveProperty("sharedLibraryDir");
  });

  it("declares the additive Phase 2 RPC schema fields", () => {
    const getStateOutput = OcStudioRpc.methods.getState.output as {
      properties?: Record<string, { properties?: Record<string, unknown>; items?: { properties?: Record<string, unknown> } }>;
    };
    expect(getStateOutput.properties).toHaveProperty("projects");
    expect(getStateOutput.properties).toHaveProperty("sharedLibraryDir");
    expect(getStateOutput.properties?.brandSummary?.properties).toMatchObject({
      hasProfile: expect.any(Object),
      profilePath: expect.any(Object),
    });
    const listInput = OcStudioRpc.methods.listAssets.input as {
      properties?: Record<string, unknown>;
    };
    expect(listInput.properties).toHaveProperty("project");
    const listOutput = OcStudioRpc.methods.listAssets.output as {
      properties?: { assets?: { items?: { properties?: Record<string, unknown> } } };
    };
    expect(listOutput.properties?.assets?.items?.properties).toHaveProperty("project");
  });
});
