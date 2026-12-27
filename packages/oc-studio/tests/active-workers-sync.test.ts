import { describe, expect, it } from "vitest";
import { EffortStateManager } from "../src/effort-state.js";

const running = (id: string, extra: { roleId?: string; childSessionID?: string; status?: string } = {}) => ({
  id,
  roleId: "brand-guardian",
  status: "running",
  ...extra,
});

describe("activeWorkers follows the live workerDetails", () => {
  it("lists a running detail no call ever added, until its terminal transition", () => {
    const state = new EffortStateManager();
    const id = "brand-guardian:ses_child";
    state.upsertWorkerDetail("root", running(id, { childSessionID: "ses_child" }));
    expect(state.getActiveWorkers("root")).toEqual([id]);
    expect(state.snapshot("root").activeWorkers).toEqual([id]);
    expect(state.activeWorkerCount("root")).toBe(1);
    expect(state.activeWorkerCount()).toBe(1);

    state.upsertWorkerDetail("root", running(id, { childSessionID: "ses_child", status: "stalled" }));
    expect(state.getActiveWorkers("root")).toEqual([id]);

    for (const status of ["completed", "failed", "cancelled"]) {
      state.upsertWorkerDetail("root", running(id, { childSessionID: "ses_child" }));
      state.removeWorkerDetail("root", id, { status });
      expect(state.getActiveWorkers("root"), status).toEqual([]);
      expect(state.activeWorkerCount(), status).toBe(0);
    }
  });

  it("drops the added key when its detail ends and keeps other added workers", () => {
    const state = new EffortStateManager();
    state.addWorker("root", "manual");
    state.addWorker("root", "brand-guardian:call-1");
    state.upsertWorkerDetail("root", running("brand-guardian:call-1"));
    expect(state.getActiveWorkers("root")).toEqual(["brand-guardian:call-1", "manual"]);

    state.removeWorkerDetail("root", "brand-guardian:call-1", { status: "failed" });
    expect(state.getActiveWorkers("root")).toEqual(["manual"]);
  });

  it("counts one running child once across keys", () => {
    const state = new EffortStateManager();
    state.addWorker("root", "brand-guardian:call-1");
    state.upsertWorkerDetail("root", running("brand-guardian:call-1", { childSessionID: "ses_a" }));
    state.upsertWorkerDetail("root", running("brand-guardian:ses_a", { childSessionID: "ses_a" }));
    state.addWorker("root", "art-director:ses_b");
    state.upsertWorkerDetail("root", running("art-director:other", { childSessionID: "ses_b" }));
    expect(state.getActiveWorkers("root")).toEqual(["art-director:ses_b", "brand-guardian:call-1"]);
  });

  const track = (state: EffortStateManager, id: string, roleId = "brand-guardian") => {
    state.addWorker("root", id);
    state.upsertWorkerDetail("root", running(id, { roleId }));
  };

  it("counts anonymous provisional children against unbound calls of any role", () => {
    const state = new EffortStateManager();
    track(state, "brand-guardian:call-1");
    track(state, "copywriter:call-2", "copywriter");
    for (const child of ["ses_a", "ses_b"]) {
      state.upsertWorkerDetail("root", running(`subagent:${child}`, { roleId: "subagent", childSessionID: child }));
    }
    expect(state.getActiveWorkers("root")).toEqual(["brand-guardian:call-1", "copywriter:call-2"]);
  });

  it("counts a child whose agent was named late once", () => {
    const state = new EffortStateManager();
    track(state, "brand-guardian:call-1");
    track(state, "brand-guardian:call-2");
    for (const child of ["ses_a", "ses_b"]) {
      state.upsertWorkerDetail("root", running(`subagent:${child}`, { childSessionID: child }));
    }
    expect(state.getActiveWorkers("root")).toEqual(["brand-guardian:call-1", "brand-guardian:call-2"]);
  });

  it("matches named provisional rows before anonymous ones take the remaining calls", () => {
    const state = new EffortStateManager();
    track(state, "brand-guardian:call-1");
    track(state, "copywriter:call-2", "copywriter");
    state.upsertWorkerDetail("root", running("subagent:ses_a", { roleId: "subagent", childSessionID: "ses_a" }));
    state.upsertWorkerDetail("root", running("brand-guardian:ses_b", { childSessionID: "ses_b" }));
    expect(state.getActiveWorkers("root")).toEqual(["brand-guardian:call-1", "copywriter:call-2"]);
  });

  it("does not count a provisional row beside the unbound call it stands for", () => {
    const state = new EffortStateManager();
    for (const id of ["brand-guardian:call-1", "brand-guardian:call-2"]) {
      state.addWorker("root", id);
      state.upsertWorkerDetail("root", running(id));
    }
    for (const child of ["ses_a", "ses_b", "ses_c"]) {
      state.upsertWorkerDetail("root", running(`brand-guardian:${child}`, { childSessionID: child }));
    }
    expect(state.getActiveWorkers("root")).toEqual([
      "brand-guardian:call-1",
      "brand-guardian:call-2",
      "brand-guardian:ses_c",
    ]);
  });
});
