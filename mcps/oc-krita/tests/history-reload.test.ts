/** doc_history undo/restore must replace the live bridge document, not only the file on disk. */
import { mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { createOcKritaServer, type KritaBridgeStatus, type OcKritaBridgeClient, type ToolResult } from "../src/index";
import { getBridgeStatus } from "../src/krita-bridge";
import { createDocTools } from "../src/tools-doc";

const tempDirs: string[] = [];
afterEach(() => { for (const dir of tempDirs.splice(0)) rmSync(dir, { recursive: true, force: true }); });

function harness() {
  const workspaceRoot = realpathSync(mkdtempSync(path.join(tmpdir(), "oc-krita-reload-")));
  tempDirs.push(workspaceRoot);
  writeFileSync(path.join(workspaceRoot, "art.kra"), "base");
  const live = new Map<string, string>();
  const state = {
    reloadSupported: true, statusFails: false, saveError: undefined as string | undefined,
    // One entry per reload_document call: "timeout"/"abort" lose the reply after Krita has reloaded.
    reloads: [] as ("timeout" | "abort" | "busy" | "down")[], reloadSignals: [] as (AbortSignal | undefined)[],
    abort: undefined as AbortController | undefined,
    // When set, status comes from the real getBridgeStatus probing through this fetch.
    probe: undefined as typeof fetch | undefined,
  };
  const discoveryPath = path.join(workspaceRoot, "oc_krita_bridge.json");
  writeFileSync(discoveryPath, JSON.stringify({ port: 50000, token: "t".repeat(32) }));
  const probeStatus = () => getBridgeStatus({ platform: "linux", env: {}, homeDir: workspaceRoot, discoveryPath, pingTimeoutMs: 20, fetchImpl: state.probe! });
  const status = { installed: true, enabledInKritaRc: true, running: true } as KritaBridgeStatus;
  const failure = (name: string, code: string) => Object.assign(new Error(code), { name, code });
  const bridgeClient: OcKritaBridgeClient = {
    status: async () => { if (state.statusFails) throw new Error("status probe failed"); return state.probe ? probeStatus() : status; },
    install: async () => status, uninstall: async () => status,
    call: async (op, args, options) => {
      const key = String(args.document ?? args.path);
      if (op === "doc_open") live.set(key, readFileSync(key, "utf8"));
      else if (op === "doc_layer_ops") live.set(key, `${live.get(key)}+${String(args.name)}`);
      else if (op === "doc_save") {
        if (state.saveError) return { ok: false, code: state.saveError, error: state.saveError };
        writeFileSync(String(args.path), live.get(key)!);
      } else if (op === "reload_document") {
        state.reloadSignals.push(options?.signal);
        if (!state.reloadSupported) return { ok: false, code: "UNSUPPORTED_OP", error: "Unsupported bridge op: reload_document" };
        const outcome = state.reloads.shift();
        if (outcome === "busy") return { ok: false, code: "BRIDGE_BUSY", error: "busy" };
        if (outcome === "down") throw failure("KritaBridgeError", "BRIDGE_UNREACHABLE");
        live.set(key, readFileSync(String(args.path), "utf8"));
        if (outcome === "timeout") throw failure("KritaBridgeError", "BRIDGE_TIMEOUT");
        if (outcome === "abort") { state.abort!.abort(); throw failure("AbortError", "ABORTED"); }
      }
      return { ok: true, data: {} };
    },
  };
  const { server, runtime } = createOcKritaServer({ workspaceRoot, bridgeClient });
  const call = async (name: string, args: Record<string, unknown>): Promise<ToolResult> => {
    const response = await server.handleMessage({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name, arguments: args } });
    return (response as { result: ToolResult }).result;
  };
  const json = async (name: string, args: Record<string, unknown>) => {
    const result = await call(name, args), text = (result.content[0] as { text: string }).text;
    if (result.isError) throw new Error(text);
    return JSON.parse(text);
  };
  return { runtime, live, state, call, json, probeStatus };
}

/** A session with one snapshot ("base") and a saved edit ("base+edit"). */
async function edited() {
  const context = harness();
  const { docId, workingPath } = await context.json("doc_open", { path: "art.kra" });
  await context.json("doc_layer_ops", { docId, op: "add_paint_layer", name: "edit" });
  const before = context.runtime.store.listSnapshots(docId);
  const text = async (args: Record<string, unknown>) => {
    const result = await context.call("doc_history", { docId, ...args });
    expect(result.isError).toBe(true);
    return (result.content[0] as { text: string }).text;
  };
  return { ...context, docId: docId as string, workingPath: workingPath as string, before, text };
}

describe("doc_history with a live bridge document", () => {
  it.each(["undo", "restore"])("does not resurrect an edit removed by %s", async (action) => {
    const { runtime, json } = harness();
    const { docId, workingPath } = await json("doc_open", { path: "art.kra" });
    const edit = (name: string) => json("doc_layer_ops", { docId, op: "add_paint_layer", name });
    await edit("undone");
    await json("doc_history", { docId, action, ...(action === "restore" ? { snapshotId: runtime.store.listSnapshots(docId)[0].id } : {}) });
    expect(readFileSync(workingPath, "utf8")).toBe("base");
    await edit("kept");
    expect(readFileSync(workingPath, "utf8")).toBe("base+kept");
  });

  it("leaves the working copy untouched when the bridge cannot reload", async () => {
    const { runtime, state, call, json } = harness();
    const { docId, workingPath } = await json("doc_open", { path: "art.kra" });
    await json("doc_layer_ops", { docId, op: "add_paint_layer", name: "edit" });
    const before = runtime.store.listSnapshots(docId);
    state.reloadSupported = false;
    const result = await call("doc_history", { docId, action: "undo" });
    expect(result.isError).toBe(true);
    expect((result.content[0] as { text: string }).text).toMatch(/not applied.*krita_bridge_setup/s);
    expect(readFileSync(workingPath, "utf8")).toBe("base+edit");
    expect(runtime.store.listSnapshots(docId)).toEqual(before);
    expect(state.reloadSignals).toHaveLength(1);
  });

  it.each(["undo", "restore"])("syncs live-only edits before %s so they stay recoverable", async (action) => {
    const { live, json, docId, workingPath, before } = await edited();
    live.set(workingPath, "base+edit+keyframe");
    const result = await json("doc_history", { docId, action, ...(action === "restore" ? { snapshotId: before[0].id } : {}) });
    expect(readFileSync(workingPath, "utf8")).toBe("base");
    await json("doc_history", { docId, action: "restore", snapshotId: result.preRestoreSnapshot.id });
    expect(readFileSync(workingPath, "utf8")).toBe("base+edit+keyframe");
    expect(live.get(workingPath)).toBe("base+edit+keyframe");
  });

  it("does not touch history when the live sync fails", async () => {
    const { runtime, state, text, docId, workingPath, before } = await edited();
    state.saveError = "SAVE_FAILED";
    expect(await text({ action: "undo" })).toMatch(/not applied.*SAVE_FAILED/s);
    expect(readFileSync(workingPath, "utf8")).toBe("base+edit");
    expect(runtime.store.listSnapshots(docId)).toEqual(before);
    expect(state.reloadSignals).toHaveLength(0);
  });

  it("restores when the document is not open in Krita", async () => {
    const { state, json, docId, workingPath } = await edited();
    state.saveError = "DOCUMENT_NOT_FOUND";
    await json("doc_history", { docId, action: "undo" });
    expect(readFileSync(workingPath, "utf8")).toBe("base");
  });

  it("reloads again after a timeout so disk and live Krita converge on the pre-restore state", async () => {
    const { runtime, live, state, text, docId, workingPath, before } = await edited();
    state.reloads = ["timeout", "busy"];
    expect(await text({ action: "undo" })).toMatch(/not applied.*BRIDGE_TIMEOUT/s);
    expect(readFileSync(workingPath, "utf8")).toBe("base+edit");
    expect(live.get(workingPath)).toBe("base+edit");
    expect(runtime.store.listSnapshots(docId)).toEqual(before);
    expect(state.reloadSignals).toHaveLength(3);
  });

  it("keeps the pre-restore snapshot and reports uncertainty when the recovery reload fails", async () => {
    const { runtime, state, text, docId, workingPath, before } = await edited();
    state.reloads = ["timeout", "down"];
    const message = await text({ action: "undo" });
    expect(message).toMatch(/uncertain/);
    expect(message).not.toMatch(/was not applied/);
    expect(readFileSync(workingPath, "utf8")).toBe("base+edit");
    const snapshots = runtime.store.listSnapshots(docId);
    expect(snapshots).toHaveLength(before.length + 1);
    expect(readFileSync(snapshots.at(-1)!.path, "utf8")).toBe("base+edit");
    expect(message).toContain(snapshots.at(-1)!.id);
  });

  it("issues the recovery reload without the aborted signal", async () => {
    const { runtime, live, state, docId, workingPath, before } = await edited();
    state.abort = new AbortController();
    state.reloads = ["abort"];
    const history = createDocTools(runtime).find((tool) => tool.name === "doc_history")!;
    await expect(history.handler({ docId, action: "undo" }, { signal: state.abort.signal })).rejects.toMatchObject({ name: "AbortError" });
    expect(state.reloadSignals).toEqual([state.abort.signal, undefined]);
    expect(live.get(workingPath)).toBe("base+edit");
    expect(runtime.store.listSnapshots(docId)).toEqual(before);
  });

  const hung: typeof fetch = () => new Promise<Response>(() => {});
  const reportsTimeout: typeof fetch = async () => new Response(JSON.stringify({ ok: false, code: "BRIDGE_TIMEOUT", error: "main thread busy" }), { status: 504 });
  const refused: typeof fetch = async () => { throw new TypeError("fetch failed: ECONNREFUSED"); };

  it.each([["the ping times out", hung], ["the bridge reports a timeout", reportsTimeout]])("syncs and reloads when %s", async (_label, probe) => {
    const { live, state, json, docId, workingPath, probeStatus } = await edited();
    live.set(workingPath, "base+edit+keyframe");
    state.probe = probe;
    expect(await probeStatus()).toMatchObject({ running: false, probeTimedOut: true });
    const result = await json("doc_history", { docId, action: "undo" });
    expect(readFileSync(result.preRestoreSnapshot.path, "utf8")).toBe("base+edit+keyframe");
    expect(live.get(workingPath)).toBe("base");
    expect(state.reloadSignals).toHaveLength(1);
  });

  it("does not mutate offline when the ping and the live sync both time out", async () => {
    const { runtime, state, text, workingPath, before, docId } = await edited();
    state.probe = hung;
    state.saveError = "BRIDGE_TIMEOUT";
    expect(await text({ action: "undo" })).toMatch(/not applied.*BRIDGE_TIMEOUT/s);
    expect(readFileSync(workingPath, "utf8")).toBe("base+edit");
    expect(runtime.store.listSnapshots(docId)).toEqual(before);
  });

  it("undoes offline when the connection is refused despite a stale discovery file", async () => {
    const { state, json, docId, workingPath, probeStatus } = await edited();
    state.probe = refused;
    state.saveError = "BRIDGE_UNREACHABLE";
    const status = await probeStatus();
    expect(status.running).toBe(false);
    expect(status.probeTimedOut).toBeFalsy();
    await json("doc_history", { docId, action: "undo" });
    expect(readFileSync(workingPath, "utf8")).toBe("base");
    expect(state.reloadSignals).toHaveLength(0);
  });

  it("still syncs and reloads when the bridge status is unknown", async () => {
    const { live, state, json, docId, workingPath } = await edited();
    live.set(workingPath, "base+edit+keyframe");
    state.statusFails = true;
    const result = await json("doc_history", { docId, action: "undo" });
    expect(live.get(workingPath)).toBe("base");
    expect(result.preRestoreSnapshot).toBeDefined();
    expect(state.reloadSignals).toHaveLength(1);
  });
});
