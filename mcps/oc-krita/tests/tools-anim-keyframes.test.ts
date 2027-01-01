/** Keyframe, brush tip and transform mask declarations at the MCP tool boundary. */
import { mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { createOcKritaServer, type KritaBridgeResponse, type McpServer, type OcKritaBridgeClient, type ToolResult } from "../src/index";

const tempDirs: string[] = [];
afterEach(() => { for (const dir of tempDirs.splice(0)) rmSync(dir, { recursive: true, force: true }); });

let rpcId = 0;
async function request(server: McpServer, method: string, params?: unknown): Promise<any> {
  const response: any = await server.handleMessage({ jsonrpc: "2.0", id: ++rpcId, method, ...(params === undefined ? {} : { params }) });
  return response.result;
}
const call = async (server: McpServer, name: string, args: Record<string, unknown>): Promise<ToolResult> => await request(server, "tools/call", { name, arguments: args }) as ToolResult;
const textOf = (result: ToolResult): string => result.content.map((item) => item.type === "text" ? item.text : "").join("\n");

function harness() {
  const workspaceRoot = realpathSync(mkdtempSync(path.join(tmpdir(), "oc-krita-keyframes-")));
  tempDirs.push(workspaceRoot);
  const calls: Array<Record<string, any>> = [];
  // `live` is the document held in Krita's memory; doc_save writes it to disk.
  const state = { unsupported: false, live: "kra", damage: undefined as "code" | "timeout" | undefined, reloadFails: false };
  const bridge: OcKritaBridgeClient = {
    status: async () => ({ installed: true, enabledInKritaRc: true, running: true, pluginDir: "/mock/plugin", desktopFilePath: "/mock/plugin.desktop", kritaRcPath: "/mock/kritarc", discoveryPath: "/mock/discovery.json" }),
    install: async () => ({ ok: false } as any),
    uninstall: async () => ({ ok: false } as any),
    call: async (op, args): Promise<KritaBridgeResponse> => {
      if (op === "doc_create") { writeFileSync(String(args.name), "kra"); return { ok: true, data: { width: 8, height: 8, layers: [] } }; }
      if (op === "doc_save") { writeFileSync(String(args.path), state.live); return { ok: true, data: {} }; }
      if (op === "reload_document") {
        if (state.reloadFails) return { ok: false, code: "DOCUMENT_OPEN_FAILED", error: "cannot reopen" };
        state.live = readFileSync(String(args.path), "utf8");
        return { ok: true, data: { reloaded: true } };
      }
      calls.push({ bridgeOp: op, ...args });
      if (state.damage) {
        state.live = "art";
        if (state.damage === "timeout") throw Object.assign(new Error("timed out"), { code: "BRIDGE_TIMEOUT" });
        return { ok: false, code: "KEYFRAME_VERIFY_FAILED", error: "remove_frames also changed other frames" };
      }
      if (state.unsupported) return { ok: false, code: "KEYFRAME_OP_UNSUPPORTED", error: "add_blank_frame did not take effect" };
      return { ok: true, data: { op: args.op } };
    },
  };
  const { server, runtime } = createOcKritaServer({ workspaceRoot, bridgeClient: bridge, detect: async () => null });
  return { server, runtime, calls, state };
}

describe("keyframe, brush and transform mask tool boundary", () => {
  it("forwards every keyframe op with a pre-mutation snapshot", async () => {
    const { server, calls } = harness();
    const { docId } = JSON.parse(textOf(await call(server, "doc_create", { title: "anim", width: 8, height: 8 })));
    for (const op of ["add_keyframe", "duplicate_keyframe", "remove_keyframe", "toggle_onion_skin"]) {
      const result = await call(server, "doc_animation_ops", { docId, op, layer: "cel", frame: 3 });
      expect(result.isError, textOf(result)).toBeUndefined();
      expect(JSON.parse(textOf(result))).toMatchObject({ ok: true, op, snapshot: { label: `doc_animation_ops:${op}` } });
      expect(calls.at(-1)).toMatchObject({ bridgeOp: "doc_animation_ops", op, layer: "cel", frame: 3 });
    }
  });

  it("requires a frame, and drops the snapshot when Krita cannot perform the op", async () => {
    const { server, runtime, calls, state } = harness();
    const { docId } = JSON.parse(textOf(await call(server, "doc_create", { title: "anim", width: 8, height: 8 })));
    const missing = await call(server, "doc_animation_ops", { docId, op: "add_keyframe" });
    expect(textOf(missing)).toMatch(/`frame` is required/);
    expect(calls).toHaveLength(0);
    state.unsupported = true;
    const failed = await call(server, "doc_animation_ops", { docId, op: "add_keyframe", frame: 1 });
    expect(failed.isError).toBe(true);
    expect(textOf(failed)).toMatch(/did not take effect/);
    expect(runtime.store.getSession(docId).snapshots).toHaveLength(0);
  });

  it("reloads the working copy after a failed verification, so the next op cannot persist the damage", async () => {
    for (const failure of ["code", "timeout"] as const) {
      const { server, runtime, state } = harness();
      const { docId } = JSON.parse(textOf(await call(server, "doc_create", { title: "anim", width: 8, height: 8 })));
      state.live = "art+keyframes";
      state.damage = failure;
      const failed = await call(server, "doc_animation_ops", { docId, op: "remove_keyframe", frame: 1 });
      expect(failed.isError).toBe(true);
      expect(textOf(failed)).toMatch(/reloaded from the working copy/);
      expect(runtime.store.getSession(docId).snapshots).toHaveLength(0);
      state.damage = undefined;
      const next = await call(server, "doc_animation_ops", { docId, op: "add_keyframe", frame: 2 });
      expect(next.isError, textOf(next)).toBeUndefined();
      expect(runtime.store.readWorkingCopy(docId).toString()).toBe("art+keyframes");
    }
  });

  it("keeps the snapshot and blocks further ops while the reload cannot be confirmed", async () => {
    const { server, runtime, state, calls } = harness();
    const { docId } = JSON.parse(textOf(await call(server, "doc_create", { title: "anim", width: 8, height: 8 })));
    state.live = "art+keyframes";
    state.damage = "code";
    state.reloadFails = true;
    const failed = await call(server, "doc_animation_ops", { docId, op: "remove_keyframe", frame: 1 });
    expect(textOf(failed)).toMatch(/could not be confirmed.*snapshot 0001/);
    const [snapshot] = runtime.store.getSession(docId).snapshots;
    expect(readFileSync(snapshot!.path, "utf8")).toBe("art+keyframes");

    state.damage = undefined;
    const sent = calls.length;
    const blocked = await call(server, "doc_animation_ops", { docId, op: "add_keyframe", frame: 2 });
    expect(blocked.isError).toBe(true);
    const saved = await call(server, "doc_save", { docId });
    expect(JSON.parse(textOf(saved))).toMatchObject({ bridgeSaved: false });
    expect(calls).toHaveLength(sent);
    expect(runtime.store.readWorkingCopy(docId).toString()).toBe("art+keyframes");

    state.reloadFails = false;
    const next = await call(server, "doc_animation_ops", { docId, op: "add_keyframe", frame: 2 });
    expect(next.isError, textOf(next)).toBeUndefined();
    expect(runtime.store.readWorkingCopy(docId).toString()).toBe("art+keyframes");
  });

  it("declares the painterly tips and the transform mask op", async () => {
    const { server } = harness();
    const { tools } = await request(server, "tools/list");
    const properties = (name: string) => tools.find((tool: { name: string }) => tool.name === name).inputSchema.properties;
    expect(properties("doc_paint_ops").tip.enum).toEqual(expect.arrayContaining(["charcoal", "watercolor", "dry_brush", "ink"]));
    expect(properties("doc_paint_ops")).toHaveProperty("wetEdge");
    expect(properties("doc_layer_ops").op.enum).toContain("add_transform_mask");
    expect(properties("doc_layer_ops")).toHaveProperty("rotateDeg");
  });
});
