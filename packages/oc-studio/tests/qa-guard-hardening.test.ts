import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, isAbsolute, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { runInNewContext } from "node:vm";
import { afterEach, describe, expect, it } from "vitest";
import { createDefaultConfig } from "../src/config.js";
import { createBeforeExecuteHook, createContextHook } from "../src/delegation.js";
import { EffortStateManager } from "../src/effort-state.js";
import type { QaExecResult } from "../src/qa/qa-exec.js";
import { runQaCheck } from "../src/qa/qa-runner.js";
import { classifyShellCommand, classifyToolCall } from "../src/resource-gate-classify.js";
import { listWorkspaceAssets } from "../src/workspace-assets.js";

const roots: string[] = [];
afterEach(() => roots.splice(0).forEach((root) => rmSync(root, { recursive: true, force: true })));
function workspace(files: Record<string, Buffer | string>): string {
  const root = mkdtempSync(join(tmpdir(), "guard-"));
  roots.push(root);
  for (const [file, content] of Object.entries(files)) {
    mkdirSync(join(root, file, ".."), { recursive: true });
    writeFileSync(join(root, file), content);
  }
  return root;
}

describe.each(["oc_qa_check", "oc_qa_proof"])("%s execute guard", (tool) => {
  const hook = createBeforeExecuteHook({
    ctx: { session: { get: async () => ({ agent: "build" }) } } as never,
    config: createDefaultConfig(),
    effortState: new EffortStateManager(),
  });
  const call = (sessionID: string, agent?: string) =>
    Promise.resolve(hook({ tool, sessionID, input: {}, ...(agent ? { agent } : {}) } as never));
  const remember = (sessionID: string, agent: string) =>
    createContextHook(createDefaultConfig())({ sessionID, agent, tools: {} } as never);

  it("refuses a studio subagent session even without context.agent", async () => {
    remember(`${tool}-art`, "art-director");
    await expect(call(`${tool}-art`)).rejects.toThrow(new RegExp(`${tool}.*art-director`));
  });

  it("allows Brand Guardian and direct top-level host calls", async () => {
    remember(`${tool}-qa`, "brand-guardian");
    await expect(call(`${tool}-qa`)).resolves.toBeUndefined();
    await expect(call("top-level")).resolves.toBeUndefined();
    await expect(call("top-level", "creative-director")).resolves.toBeUndefined();
  });
});

describe("resource gate", () => {
  const proof = (mode: string) => classifyToolCall({ tool: "oc_qa_proof", input: { mode } });

  it.each([
    "contact_sheet", "compare_sheet", "detail_crops", "safe_zone_overlay", "alpha_matte", "value_proof", "region_contrast",
  ])("gates the %s proof", (mode) => expect(proof(mode)).toBe("heavy"));

  it.each(["svg_audit", "print_meta", "unknown"])("does not gate %s", (mode) => expect(proof(mode)).toBeNull());

  it.each([
    "uvx earshot make ping", "uvx --from earshot earshot make ping", "xvfb-run -a gimp -i -b x",
    "xvfb-run --server-args '-screen 0' inkscape --export-type=png a.svg", "nohup ffmpeg -i a.mp4 b.mp4",
    "sudo -u studio ffmpeg -i a.mp4 b.mp4", "stdbuf -oL -e 0 ffmpeg -i a.mp4 b.mp4",
  ])("sees through the wrapper in %j", (command) => expect(classifyShellCommand(command)).toBe(true));

  it.each(["uvx ruff check", "nohup node server.js", "sudo apt list", "stdbuf -oL ls"])(
    "does not gate %j", (command) => expect(classifyShellCommand(command)).toBe(false));
});

describe("interlaced blank PNG", () => {
  it("is measured through FFmpeg", async () => {
    const header = Buffer.alloc(25);
    header.writeUInt32BE(13, 0);
    header.write("IHDR", 4, "latin1");
    header.writeUInt32BE(4, 8);
    header.writeUInt32BE(4, 12);
    header.set([8, 2, 0, 0, 1], 16);
    const root = workspace({ "a.png": Buffer.concat([Buffer.from("89504e470d0a1a0a", "hex"), header]) });
    const stats = ["Y", "U", "V"].flatMap((plane) => [
      `lavfi.signalstats.${plane}MIN=10`, `lavfi.signalstats.${plane}MAX=10`,
    ]).join("\n");
    const exec = async (file: string, args: string[]): Promise<QaExecResult> => ({
      ok: true, code: 0, truncated: false, timedOut: false, aborted: false, missingBinary: false,
      stdout: file === "ffprobe"
        ? JSON.stringify({ streams: [{ codec_type: "video", width: 4, height: 4, pix_fmt: "rgb24" }], format: {} }) : "",
      stderr: args.join(" ").includes("signalstats") ? stats : "",
    });
    const result = await runQaCheck({ files: ["a.png"] }, { workspaceRoot: root, exec, find: async (name) => name });
    expect(result.findings.map((finding) => finding.code)).toEqual(["flat-image"]);
  });
});

describe("jpeg exports", () => {
  it("pairs a master with a .jpeg export", () => {
    const base = "projects/p1";
    const root = workspace({ [`${base}/sources/a.xcf`]: "x", [`${base}/exports/a.jpeg`]: "x" });
    const master = listWorkspaceAssets(root, ["projects"]).find((asset) => asset.path.endsWith(".xcf"));
    expect(master?.companionPreview).toBe(`${base}/exports/a.jpeg`);
  });
});

describe("Desktop asset thumbnails", () => {
  const guiDir = join(dirname(fileURLToPath(import.meta.url)), "..", "gui-experimental");
  async function requested(asset: Record<string, unknown>): Promise<string[]> {
    const paths: string[] = [];
    const node = (kind: string) => (props: unknown, children?: unknown) => ({ kind, props, children });
    const ui = new Proxy({}, { get: (_, kind: string) => (kind === "text" || kind === "icon" ? node(kind) : node(kind)) });
    const cache = new Map<string, any>();
    const load = (entry: string, fromDir: string): any => {
      const file = isAbsolute(entry) ? entry : resolve(fromDir, entry);
      if (!cache.has(file)) {
        const module = { exports: {} as any };
        cache.set(file, module.exports);
        runInNewContext(readFileSync(file, "utf8"), {
          module, exports: module.exports, console, setTimeout, clearTimeout,
          require: (id: string) => (id === "@opencode/ui" ? ui : load(id, dirname(file))),
        }, { filename: file });
        cache.set(file, module.exports);
      }
      return cache.get(file);
    };
    const host = {
      state: { sessionId: "s1", activeProject: "all", assetView: "grid", assets: [asset] },
      editors: {}, t: (key: string) => key, fire: () => {},
      svc: (name: string) => (name === "Images" ? {
        Load: (path: string) => ({ path }),
        LoadWorkspace: (path: string) => { paths.push(path); return { path }; },
        Release: () => {},
      } : null),
      thumbFor: (path: string) => { paths.push(path); return { path }; },
    };
    const module = load("modules/assets-module.js", guiDir);
    const render = () => module.renderAssets({}, host, "s1", { width: 800, isWide: true, isCompact: false });
    // Workspace thumbnails load after the first render.
    render();
    await new Promise((done) => setTimeout(done, 0));
    render();
    return paths;
  }
  const item = (path: string, extra: Record<string, unknown> = {}) => ({ path, kind: "image", ...extra });

  it("shows a master only through a raster companion", async () => {
    const companion = "projects/p1/exports/a.png";
    const paths = await requested(item("projects/p1/sources/a.kra", { assetRole: "master", companionPreview: companion }));
    expect(paths.join()).toContain("a.png");
  });

  it.each([
    item("projects/p1/sources/a.kra", { assetRole: "master", companionPreview: "projects/p1/exports/a.svg" }),
    item("projects/p1/sources/logo.svg", { assetRole: "export" }),
    item("projects/p1/exports/deck.fig", { assetRole: "export" }),
  ])("asks the host for no vector or native raster: $path", async (asset) => {
    expect(await requested(asset)).toEqual([]);
  });

  it("still shows library icons", async () => {
    const paths = await requested(item("projects/p1/assets/icons/star.svg", { assetRole: "master" }));
    expect(paths.join()).toContain("star.svg");
  });
});
