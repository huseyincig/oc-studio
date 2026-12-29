import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import type { Plugin } from "@opencode/plugin";
import { createCleanupEngine } from "../src/cleanup/cleanup-engine.js";
import type { CleanupEngineOptions } from "../src/cleanup/cleanup-engine.js";
import { createProvenanceStore } from "../src/cleanup/cleanup-provenance.js";
import { createScratchTracker } from "../src/cleanup/cleanup-scratch.js";
import plugin from "../src/index.js";

const temporary: string[] = [];
export function removeWorkspaces(): void {
  for (const dir of temporary.splice(0)) rmSync(dir, { recursive: true, force: true });
}

export function makeWorkspace(): { workspace: string; project: string } {
  const workspace = realpathSync(mkdtempSync(join(tmpdir(), "oc-auto-close-")));
  temporary.push(workspace);
  const project = join(workspace, "projects/p1");
  mkdirSync(project, { recursive: true });
  return { workspace, project };
}

export function write(root: string, path: string, content = "data"): string {
  const target = join(root, path);
  mkdirSync(dirname(target), { recursive: true });
  writeFileSync(target, content);
  return target;
}

export function memoryStorage() {
  const data = new Map<string, unknown>();
  return {
    data,
    get: async (key: string) => structuredClone(data.get(key)),
    set: async (key: string, value: unknown) => void data.set(key, structuredClone(value)),
    remove: async (key: string) => void data.delete(key),
  };
}

export type Outcome = "completed" | "failed" | "interrupted";

/** A workspace with one delivered project and one finished delegation of session "root". */
export async function setup(options: Partial<CleanupEngineOptions> & { delivered?: boolean } = {}) {
  const { delivered = true, ...engineOptions } = options;
  const { workspace, project } = makeWorkspace();
  if (delivered) write(project, "deliverables/final.png");
  const storage = memoryStorage();
  const store = createProvenanceStore(storage);
  const ctx = { session: { get: async () => ({ location: { directory: workspace } }) } };
  const scratch = createScratchTracker({ store, ctx });
  const clock = { now: Date.now() };
  const engine = createCleanupEngine({ store, getActivity: () => undefined, now: () => clock.now, ...engineOptions });
  const launch = async (call: string, how: { running?: boolean; parent?: string; outcome?: Outcome } = {}) => {
    const { running = false, parent = "root", outcome } = how;
    const planned = (await scratch.prepare(parent, "projects/p1"))!;
    const created = scratch.create(planned)!;
    await scratch.commit(created, parent, call);
    await scratch.settle(parent, call, {
      prompt: planned.line, childSessionId: `child-${call}`, running, ...(outcome ? { outcome } : {}),
    });
    return `.oc-work/${created.callId}`;
  };
  const scratchRel = await launch("call-1");
  const close = (sessionID?: string, signal?: AbortSignal) =>
    engine.autoClose(workspace, "p1", { ...(sessionID ? { sessionID } : {}), ...(signal ? { signal } : {}) });
  return { workspace, project, storage, store, scratch, engine, clock, scratchRel, launch, close };
}

type Hook = (event: Record<string, unknown>) => Promise<void> | void;

/** The real plugin on a minimal host, with one `oc_delegate` round trip. */
export async function pluginHost() {
  const { workspace, project } = makeWorkspace();
  write(project, "deliverables/final.png");
  const hooks = new Map<string, Hook>();
  const agents = new Map<string, Record<string, unknown>>();
  const storage = memoryStorage();
  const queue: Array<{ type: string; data: unknown }> = [];
  let wake: (() => void) | undefined;
  const registration = { dispose: async () => undefined };
  const transform = (editor: unknown) => async (callback: (value: unknown) => void) => {
    callback(editor);
    return registration;
  };
  const hook = (domain: string) => async (name: string, callback: Hook) => {
    hooks.set(`${domain}:${name}`, callback);
    return registration;
  };
  const ctx = {
    location: { directory: workspace },
    options: {},
    storage,
    agent: {
      transform: transform({
        get: (id: string) => agents.get(id),
        update: (id: string, update: (agent: Record<string, unknown>) => void) => {
          const agent = agents.get(id) ?? { id, permissions: [] };
          update(agent);
          agents.set(id, agent);
        },
      }),
      get: async () => ({}),
      reload: async () => undefined,
    },
    skill: { transform: transform({ get: () => undefined, add: () => undefined }), reload: async () => undefined },
    tool: { transform: transform({ get: () => undefined, add: () => undefined }), reload: async () => undefined, hook: hook("tool") },
    command: { transform: transform({ add: () => undefined }), reload: async () => undefined },
    session: {
      hook: hook("session"),
      get: async ({ sessionID }: { sessionID: string }) => ({
        id: sessionID, agent: "creative-director", location: { directory: workspace },
        ...(sessionID === "root" ? {} : { parentID: "root" }),
      }),
    },
    model: { list: async () => [] },
    rpc: { register: async () => ({ ...registration, events: { emit: async () => undefined } }) },
    event: {
      subscribe: ({ signal }: { signal: AbortSignal }) => (async function* () {
        signal.addEventListener("abort", () => wake?.(), { once: true });
        while (!signal.aborted) {
          const event = queue.shift();
          if (event) yield event;
          else await new Promise<void>((done) => void (wake = done));
        }
      })(),
    },
  };
  const dispose = (await plugin.setup(ctx as unknown as Plugin.Context)) as () => Promise<void>;
  const emit = (type: string, sessionID: string) => {
    queue.push({ type, data: { sessionID } });
    wake?.();
  };
  const delegate = async (id = "c1", background = false, status = background ? "running" : "completed") => {
    const call = { tool: "oc_delegate", sessionID: "root", agent: "creative-director", id };
    const input = { agent: "art-director", description: "visuals", prompt: "Edit projects/p1 assets" };
    // The hook rewrites both the tool name and the input, as the host would see them.
    const event = { ...call, input: input as Record<string, unknown> };
    await hooks.get("tool:execute.before")!(event);
    const callDir = /\.oc-work\/call-[a-f0-9]{16}/.exec(String(event.input.prompt))![0];
    const temp = write(project, `${callDir}/tmp.txt`);
    await hooks.get("tool:execute.after")!({
      ...event, status: "completed",
      result: { content: "done", output: "done", metadata: { sessionID: `child-${id}`, status } },
    });
    return temp;
  };
  return { project, emit, delegate, dispose };
}
