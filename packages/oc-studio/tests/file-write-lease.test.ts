import { mkdirSync, mkdtempSync, rmSync, symlinkSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createFileWriteLease, writeTargetsOf } from "../src/file-write-lease.js";
import type { FileWriteLease, FileWriteLeaseOptions } from "../src/file-write-lease.js";

const WORKSPACE = resolve("/work/studio");
const leases: FileWriteLease[] = [];

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(1_000_000);
});

afterEach(() => {
  for (const lease of leases.splice(0)) lease.dispose();
  vi.useRealTimers();
});

const settle = async (): Promise<void> => {
  await vi.advanceTimersByTimeAsync(0);
};

const write = (id: string, sessionID: string, path = "out/a.svg") => ({
  tool: "write",
  sessionID,
  id,
  agent: "art-director",
  input: { path },
});

function setup(options: Partial<FileWriteLeaseOptions> = {}) {
  const lease = createFileWriteLease({ workspaceDir: WORKSPACE, graceMs: 100, ...options });
  leases.push(lease);
  const before = lease.wrapBefore(async () => undefined);
  const after = lease.wrapAfter(async () => undefined);
  const outcomes: string[] = [];
  const start = async (call: Parameters<typeof before>[0]): Promise<void> => {
    void before(call).then(
      () => outcomes.push(`ok:${call.id}`),
      (error: Error) => outcomes.push(`no:${call.id}:${error.message}`),
    );
    await settle();
  };
  const finish = async (call: Parameters<typeof before>[0]): Promise<void> => {
    await after({ ...call, status: "completed" });
    await settle();
  };
  const emit = async (type: string, data: Record<string, unknown>, created = Date.now()): Promise<void> => {
    lease.handleEvent({ type, data, created });
    await settle();
  };
  return { lease, start, finish, emit, outcomes };
}

describe("write target detection", () => {
  const targets = (tool: string, input: unknown, namespace?: string) =>
    writeTargetsOf({ tool, input, ...(namespace ? { info: { options: { namespace } } } : {}) });

  it("reads the path of host write tools and every file of a patch", () => {
    expect(targets("write", { path: "a.txt" })).toEqual(["a.txt"]);
    expect(targets("edit", { filePath: "b.txt" })).toEqual(["b.txt"]);
    const patchText = "*** Begin Patch\n*** Add File: a\n*** Update File: b\n*** Move to: c\n*** Delete File: d\n*** End Patch";
    expect(targets("patch", { patchText })).toEqual(["a", "b", "c", "d"]);
    expect(targets("apply_patch", { patchText })).toEqual(["a", "b", "c", "d"]);
  });

  it("reads explicit outputs of the bundled media tools", () => {
    expect(targets("oc-gimp_doc_export", { docId: "1", outputPath: "a.png" })).toEqual(["a.png"]);
    expect(targets("oc_inkscape_doc_save", { docId: "1", path: "a.svg" })).toEqual(["a.svg"]);
    expect(targets("mcp__oc-krita__doc_render_export", { outputDir: "out", filename: "a.png" })).toEqual(["out/a.png"]);
    expect(targets("doc_save", { path: "a.kra" }, "oc-krita")).toEqual(["a.kra"]);
  });

  it.each([
    ["read", { path: "a" }],
    ["shell", { command: "ls a b" }],
    ["oc-gimp_doc_open", { path: "a.png" }],
    ["oc-inkscape_doc_open_in_inkscape", { path: "a.svg" }],
    ["oc-gimp_doc_save", { docId: "1" }],
    ["oc-gimp_doc_export", { outputDir: "out" }],
    ["other_doc_save", { path: "a" }],
    ["write", { path: "" }],
    ["write", undefined],
  ])("ignores %s %j", (tool, input) => {
    expect(targets(tool, input)).toEqual([]);
  });
});

describe("file write lease", () => {
  it("never delays the same session", async () => {
    const env = setup();
    await env.start(write("a", "s1"));
    await env.start(write("b", "s1"));
    expect(env.outcomes).toEqual(["ok:a", "ok:b"]);
    await env.finish(write("a", "s1"));
    await env.start(write("c", "s2"));
    expect(env.outcomes).toEqual(["ok:a", "ok:b"]);
    await env.finish(write("b", "s1"));
    expect(env.outcomes).toEqual(["ok:a", "ok:b", "ok:c"]);
  });

  it("lets different sessions write different paths in parallel", async () => {
    const env = setup();
    await env.start(write("a", "s1", "one.svg"));
    await env.start(write("b", "s2", "two.svg"));
    expect(env.outcomes).toEqual(["ok:a", "ok:b"]);
  });

  it("waits for the holder of the same normalized path, then proceeds", async () => {
    const env = setup();
    await env.start(write("a", "s1", "out/a.svg"));
    await env.start(write("b", "s2", resolve(WORKSPACE, "out/../out/a.svg")));
    expect(env.outcomes).toEqual(["ok:a"]);
    await vi.advanceTimersByTimeAsync(50);
    await env.finish(write("a", "s1", "out/a.svg"));
    expect(env.outcomes).toEqual(["ok:a", "ok:b"]);
  });

  it("refuses with a retryable conflict after the grace period", async () => {
    const env = setup({ platform: "win32" });
    await env.start(write("a", "s1", "Out/A.svg"));
    await env.start(write("b", "s2", "out/a.svg"));
    await vi.advanceTimersByTimeAsync(99);
    expect(env.outcomes).toEqual(["ok:a"]);
    await vi.advanceTimersByTimeAsync(1);
    expect(env.outcomes[1]).toContain("no:b:[oc-studio] File write conflict");
    expect(env.outcomes[1]).toContain(resolve(WORKSPACE, "out/a.svg"));
    expect(env.outcomes[1]).toContain("session s1 (art-director)");
    expect(env.outcomes[1]).toContain("retry");
  });

  it("defaults to a five second grace", async () => {
    const env = setup({ graceMs: undefined });
    await env.start(write("a", "s1"));
    await env.start(write("b", "s2"));
    await vi.advanceTimersByTimeAsync(4_999);
    expect(env.outcomes).toHaveLength(1);
    await vi.advanceTimersByTimeAsync(1);
    expect(env.outcomes).toHaveLength(2);
  });

  it("takes all files of a patch at once, so a waiting patch holds nothing", async () => {
    const env = setup();
    const patch = {
      tool: "patch",
      sessionID: "s2",
      id: "b",
      input: { patchText: "*** Update File: x\n*** Update File: y" },
    };
    await env.start(write("a", "s1", "y"));
    await env.start(patch);
    await env.start(write("c", "s3", "x"));
    expect(env.outcomes).toEqual(["ok:a", "ok:c"]);
  });

  it.each([
    ["win32", 1],
    ["linux", 2],
  ] as const)("normalizes letter case on %s as the platform requires", async (platform, admitted) => {
    const env = setup({ platform });
    await env.start(write("a", "s1", "A.svg"));
    await env.start(write("b", "s2", "a.svg"));
    expect(env.outcomes).toHaveLength(admitted);
  });

  it.each([
    "session.execution.succeeded",
    "session.execution.failed",
    "session.execution.interrupted",
    "session.deleted",
  ])("releases on %s", async (type) => {
    const env = setup();
    await env.start(write("a", "s1"));
    await env.start(write("b", "s2"));
    await env.emit(type, { sessionID: "s1" });
    expect(env.outcomes).toEqual(["ok:a", "ok:b"]);
  });

  it("releases on a failed tool event and ignores stale events", async () => {
    const env = setup();
    await env.start(write("a", "s1"));
    await env.start(write("b", "s2"));
    await env.emit("session.execution.succeeded", { sessionID: "s1" }, 999_999);
    expect(env.outcomes).toEqual(["ok:a"]);
    await env.emit("session.tool.failed", { sessionID: "s1", id: "a" });
    expect(env.outcomes).toEqual(["ok:a", "ok:b"]);
  });

  it("releases one of two Code Mode writes that share a call ID", async () => {
    const env = setup();
    const inner = (path: string) => ({ ...write("x", "s1", path), codemode: true });
    await env.start(inner("one"));
    await env.start(inner("two"));
    await env.finish(inner("two"));
    await env.start(write("b", "s2", "two"));
    await env.start(write("c", "s2", "one"));
    expect(env.outcomes).toEqual(["ok:x", "ok:x", "ok:b"]);
  });

  it("drops a waiter whose own session ended", async () => {
    const env = setup();
    await env.start(write("a", "s1"));
    await env.start(write("b", "s2"));
    await env.emit("session.execution.interrupted", { sessionID: "s2" });
    expect(env.outcomes[1]).toContain("no:b:");
    await env.finish(write("a", "s1"));
    await env.start(write("c", "s3"));
    expect(env.outcomes.at(-1)).toBe("ok:c");
  });

  it("expires a lease whose call never finished", async () => {
    const env = setup();
    await env.start(write("a", "s1"));
    await vi.advanceTimersByTimeAsync(120_000);
    await env.start(write("b", "s2"));
    expect(env.outcomes).toEqual(["ok:a", "ok:b"]);
  });

  it("stops tracking, without blocking, past the lease bound", async () => {
    const env = setup({ maxLeases: 1 });
    await env.start(write("a", "s1", "one"));
    await env.start(write("b", "s2", "two"));
    await env.start(write("c", "s3", "two"));
    expect(env.outcomes).toEqual(["ok:a", "ok:b", "ok:c"]);
    expect(vi.getTimerCount()).toBe(1);
  });

  it.each(["darwin", "win32"] as const)("folds case on %s", async (platform) => {
    const env = setup({ platform });
    await env.start(write("a", "s1", "A.svg"));
    await env.start(write("b", "s2", "a.svg"));
    expect(env.outcomes).toEqual(["ok:a"]);
  });

  it("treats a symlinked directory and its target as one file", async () => {
    const dir = mkdtempSync(join(tmpdir(), "oc-lease-"));
    try {
      mkdirSync(join(dir, "real"));
      symlinkSync(join(dir, "real"), join(dir, "link"));
      const env = setup({ workspaceDir: dir });
      await env.start(write("a", "s1", "real/new.svg"));
      await env.start(write("b", "s2", "link/new.svg"));
      expect(env.outcomes).toEqual(["ok:a"]);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("resolves relative paths per session and releases the same keys", async () => {
    let moved = false;
    const env = setup({ resolveWorkspaceDir: (id) => resolve(moved ? "/moved" : `/work/${id === "s3" ? "b" : "a"}`) });
    await env.start(write("a", "s1"));
    await env.start(write("b", "s3"));
    expect(env.outcomes).toEqual(["ok:a", "ok:b"]);
    moved = true;
    await env.finish(write("a", "s1"));
    moved = false;
    await env.start(write("c", "s2"));
    expect(env.outcomes).toEqual(["ok:a", "ok:b", "ok:c"]);
  });

  it("ignores automation sessions", async () => {
    const env = setup();
    await env.start(write("a", "ses_aut_1"));
    await env.start(write("b", "s1"));
    await env.start(write("c", "ses_aut_2"));
    expect(env.outcomes).toEqual(["ok:a", "ok:b", "ok:c"]);
  });

  it("rejects queued writes and clears timers on dispose", async () => {
    const env = setup();
    await env.start(write("a", "s1"));
    await env.start(write("b", "s2"));
    env.lease.dispose();
    await settle();
    expect(env.outcomes).toEqual(["ok:a", "no:b:[oc-studio] File write cancelled: the plugin was disposed."]);
    expect(vi.getTimerCount()).toBe(0);
  });
});

describe("backgrounded shell write and tool success", () => {
  const render = { tool: "shell", sessionID: "s1", id: "a", input: { command: "ffmpeg -i in.mp4 out/a.mp4" } };
  const other = write("b", "s2", "out/a.mp4");
  const running = { status: "running", shellID: "sh_1" };
  const success = { sessionID: "s1", callID: "a", metadata: running };

  function env() {
    const base = setup({ graceMs: 1_000_000 });
    const after = base.lease.wrapAfter(async () => undefined);
    const done = async (metadata: Record<string, unknown> = running): Promise<void> => {
      await after({ ...render, status: "completed", result: { metadata } });
      await settle();
    };
    const begin = async (): Promise<void> => {
      await base.start(render);
      await base.start(other);
    };
    return { ...base, done, begin };
  }

  it.each(["output", "metadata", "structured", "result"])(
    "holds the path when success reports a running shell in data.%s before the after hook",
    async (field) => {
      const test = env();
      await test.begin();
      await test.emit("session.tool.success", { sessionID: "s1", callID: "a", [field]: running });
      await test.done();
      await test.emit("session.execution.succeeded", { sessionID: "s1" });
      expect(test.outcomes).toEqual(["ok:a"]);
      await test.emit("shell.exited", { id: "sh_1" });
      expect(test.outcomes).toEqual(["ok:a", "ok:b"]);
    },
  );

  it("holds the path when the after hook arrives before the success event", async () => {
    const test = env();
    await test.begin();
    await test.done();
    await test.emit("session.tool.success", success);
    await test.emit("session.execution.succeeded", { sessionID: "s1" });
    expect(test.outcomes).toEqual(["ok:a"]);
    await test.emit("shell.exited", { id: "sh_1" });
    expect(test.outcomes).toEqual(["ok:a", "ok:b"]);
  });

  it("releases at the success event when the shell already exited", async () => {
    const test = env();
    await test.begin();
    await test.emit("shell.exited", { id: "sh_1" });
    await test.emit("session.tool.success", success);
    expect(test.outcomes).toEqual(["ok:a", "ok:b"]);
  });

  it("binds the shell ID that only the after hook reports", async () => {
    const test = env();
    await test.begin();
    await test.emit("session.tool.success", { sessionID: "s1", callID: "a", metadata: { status: "running" } });
    expect(test.outcomes).toEqual(["ok:a"]);
    await test.done();
    expect(test.outcomes).toEqual(["ok:a"]);
    await test.emit("shell.exited", { id: "sh_1" });
    expect(test.outcomes).toEqual(["ok:a", "ok:b"]);
  });

  it("releases at the after hook when the late-bound shell already exited", async () => {
    const test = env();
    await test.begin();
    await test.emit("session.tool.success", { sessionID: "s1", callID: "a", metadata: { status: "running" } });
    await test.emit("shell.exited", { id: "sh_1" });
    await test.done();
    expect(test.outcomes).toEqual(["ok:a", "ok:b"]);
  });

  it("still releases a foreground write at the success event", async () => {
    const test = env();
    await test.begin();
    await test.emit("session.tool.success", { sessionID: "s1", callID: "a" });
    expect(test.outcomes).toEqual(["ok:a", "ok:b"]);
  });
});

describe("lease change notifications", () => {
  it("fires when a root session takes and releases a write", async () => {
    const onChange = vi.fn();
    const env = setup({ onChange });
    await env.start(write("a", "root"));
    expect(onChange).toHaveBeenCalledTimes(1);
    await env.finish(write("a", "root"));
    expect(onChange).toHaveBeenCalledTimes(2);
  });

  it("fires when a lease expires", async () => {
    const onChange = vi.fn();
    const env = setup({ onChange });
    await env.start(write("a", "root"));
    onChange.mockClear();
    await vi.advanceTimersByTimeAsync(120_000);
    expect(onChange).toHaveBeenCalledTimes(1);
    expect(env.lease.snapshot()).toEqual([]);
  });

  it("fires when a waiter arrives and gives up, and survives a throwing listener", async () => {
    const onChange = vi.fn(() => {
      throw new Error("listener");
    });
    const env = setup({ onChange });
    await env.start(write("a", "s1"));
    await env.start(write("b", "s2"));
    expect(onChange).toHaveBeenCalledTimes(2);
    await vi.advanceTimersByTimeAsync(100);
    expect(onChange).toHaveBeenCalledTimes(3);
    expect(env.outcomes[1]).toContain("File write conflict");
  });
});

describe("read-only lease snapshot", () => {
  it("reports workspace-relative paths and waiting writers without host paths", async () => {
    const env = setup();
    await env.start(write("a", "s1", "out/a.svg"));
    await env.start(write("b", "s2", "out/a.svg"));
    await env.start(write("c", "s3", resolve("/elsewhere/private/secret.svg")));
    expect(env.lease.snapshot()).toEqual([
      { path: "out/a.svg", sessionID: "s1", agent: "art-director", waitingCount: 1 },
      { path: "secret.svg", sessionID: "s3", agent: "art-director", waitingCount: 0 },
    ]);
    expect(JSON.stringify(env.lease.snapshot())).not.toContain("elsewhere");
  });

  it("is bounded to eight entries and empty after disposal", async () => {
    const env = setup();
    for (let index = 0; index < 12; index += 1) await env.start(write(`w${index}`, "s1", `f${index}.svg`));
    expect(env.lease.snapshot()).toHaveLength(8);
    env.lease.dispose();
    expect(env.lease.snapshot()).toEqual([]);
  });
});
