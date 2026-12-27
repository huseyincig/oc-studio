import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { ToolSurfaceInfo, ToolSurfaceUpdatedEvent } from "../src/rpc.js";
import { createToolSurfaceManager } from "../src/tool-surfaces.js";
import type { ToolSurfaceExecResult } from "../src/tool-surfaces.js";

const url = "http://127.0.0.1:4173/";
const dirs: string[] = [];

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
});
afterEach(() => {
  vi.useRealTimers();
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

const ok = (stdout: string): ToolSurfaceExecResult => ({ ok: true, status: 0, stdout, stderr: "" });
const running = () => ok(JSON.stringify([{ url }]));
const empty = () => ok("[]");
const failed = (): ToolSurfaceExecResult => ({ ok: false, status: 1, error: "probe failed" });

function setup() {
  const workspace = mkdtempSync(join(tmpdir(), "oc-studio-lifecycle-"));
  dirs.push(workspace);
  writeFileSync(join(workspace, "hyperframes.json"), "{}");
  const events: ToolSurfaceUpdatedEvent[] = [];
  const probe = { next: running as () => ToolSurfaceExecResult };
  const manager = createToolSurfaceManager({
    workspaceDir: workspace,
    exec: async (_file, args) => {
      if (args.includes("--list")) return probe.next();
      return ok(JSON.stringify({ url }));
    },
    findOnPath: async (command) => (command === "hyperframes" ? "/usr/bin/hyperframes" : undefined),
    env: { PATH: "/usr/bin" },
    onSurfaceChange: (event) => void events.push(event),
  });
  const call = { sessionID: "s1", workspaceDir: workspace };
  const pick = (surfaces: ToolSurfaceInfo[]) => surfaces.find((surface) => surface.id === "hyperframes")!;
  /** Reads after the probe TTL, so each read probes the CLI again. */
  const read = async (method: "list" | "getCachedSurfaces" = "getCachedSurfaces") => {
    vi.advanceTimersByTime(5_000);
    return pick(await manager[method](call));
  };
  const launch = () => manager.launch({ ...call, toolId: "hyperframes" });
  return { workspace, events, probe, manager, call, pick, read, launch };
}

const stopped = { status: "stopped", launchable: true };

describe("HyperFrames stop and crash lifecycle", () => {
  it("stays stopped and launchable after stop(), across cached reads, probes and lists", async () => {
    const h = setup();
    await h.launch();
    await h.manager.stop({ ...h.call, toolId: "hyperframes" });
    h.probe.next = empty;
    const cached = h.pick(await h.manager.getCachedSurfaces(h.call));
    expect(cached).toMatchObject({ ...stopped, projectDir: h.workspace });
    expect(cached.url).toBeUndefined();
    expect(cached.detail).toBeUndefined();
    for (const method of ["getCachedSurfaces", "list", "getCachedSurfaces"] as const) {
      expect(await h.read(method)).toMatchObject(stopped);
    }
  });

  it("refreshes launchability of a stopped surface", async () => {
    const h = setup();
    await h.launch();
    await h.manager.stop({ ...h.call, toolId: "hyperframes" });
    h.probe.next = empty;
    rmSync(join(h.workspace, "hyperframes.json"));
    expect(await h.read()).toMatchObject({
      status: "stopped", launchable: false, detail: expect.stringContaining("No HyperFrames composition"),
    });
  });

  it.each(["getCachedSurfaces", "list"] as const)("needs two empty probes to call a preview gone (%s)", async (method) => {
    const h = setup();
    await h.launch();
    h.probe.next = empty;
    expect(await h.read(method)).toMatchObject({ status: "running", url });
    expect(await h.read(method)).toMatchObject(stopped);
    expect(await h.read(method)).toMatchObject(stopped);
    expect(h.events.filter((event) => event.status === "stopped")).toHaveLength(1);
  });

  it.each(["getCachedSurfaces", "list"] as const)("keeps running through failed probes (%s)", async (method) => {
    const h = setup();
    await h.launch();
    for (const next of [empty, failed, empty, failed, failed]) {
      h.probe.next = next;
      expect(await h.read(method)).toMatchObject({ status: "running", url });
    }
  });

  it("counts concurrent empty probes as one miss", async () => {
    const h = setup();
    await h.launch();
    h.probe.next = empty;
    vi.advanceTimersByTime(5_000);
    const both = await Promise.all([h.manager.getCachedSurfaces(h.call), h.manager.list(h.call)]);
    for (const surfaces of both) expect(h.pick(surfaces).status).toBe("running");
  });

  it("forgets the stop once a preview runs again", async () => {
    const h = setup();
    await h.launch();
    await h.manager.stop({ ...h.call, toolId: "hyperframes" });
    expect(await h.read()).toMatchObject({ status: "running", url });
    h.probe.next = empty;
    expect(await h.read()).toMatchObject({ status: "running" });
    await h.launch();
    expect(h.pick(await h.manager.getCachedSurfaces(h.call))).toMatchObject({ status: "running", url });
  });

  it("does not report one project's stop to a sibling", async () => {
    const h = setup();
    for (const project of ["a", "b"]) {
      mkdirSync(join(h.workspace, "projects", project), { recursive: true });
      writeFileSync(join(h.workspace, "projects", project, "hyperframes.json"), "{}");
    }
    await h.manager.stop({ ...h.call, toolId: "hyperframes", project: "a" });
    h.probe.next = empty;
    const sibling = await h.manager.getCachedSurfaces({ ...h.call, project: "b" });
    expect(h.pick(sibling).status).toBe("available");
  });
});
