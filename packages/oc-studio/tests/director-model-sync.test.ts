import { mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { createDefaultConfig } from "../src/config.js";
import {
  DirectorModelAlignment,
  MAX_ALIGNED_DIRECTOR_SESSIONS,
  syncDirectorSessionModel,
} from "../src/director-model-sync.js";
import type { DirectorModelSyncOptions } from "../src/director-model-sync.js";
import { EffortStateManager } from "../src/effort-state.js";
import plugin from "../src/index.js";
import { ModelCooldownStore } from "../src/model-fallback.js";
import type { ModelInfoLike } from "../src/variants.js";
import { makeHostMock } from "./host-mock.js";

const tempDirs: string[] = [];
afterEach(() => {
  vi.unstubAllEnvs();
  for (const dir of tempDirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

const catalog: ModelInfoLike[] = [
  { providerID: "p", id: "director", variants: ["low", "high", "xhigh"].map((id) => ({ id })) },
];
const tiers = { low: "low", balanced: "high", deep: "xhigh" };

function fixture(session: Record<string, unknown> | (() => never) = {}) {
  const config = createDefaultConfig();
  Object.assign(config.roles["creative-director"]!, {
    model: "p/director", defaultEffort: "balanced", variantsByEffort: tiers,
  });
  const switches: unknown[] = [];
  const emitted: string[] = [];
  const effortState = new EffortStateManager();
  const info = { agent: "creative-director", model: { providerID: "p", id: "other" }, ...session };
  const options: DirectorModelSyncOptions = {
    ctx: {
      session: {
        get: typeof session === "function" ? session : async () => ({ data: info }),
        switchModel: async (input) => { switches.push(input); },
      },
    },
    getConfig: () => config,
    effortState,
    getModelCatalog: async () => catalog,
    emitState: async (sessionID) => { emitted.push(sessionID); },
  };
  return { config, options, switches, emitted, effortState, info };
}

const manual = { providerID: "p", id: "manual" };

function memoryStorage() {
  const values = new Map<string, unknown>();
  return {
    values,
    get: async (key: string) => values.get(key),
    set: async (key: string, value: unknown) => { values.set(key, value); },
    remove: async (key: string) => { values.delete(key); },
  };
}

const target = (variant: string) => ({ providerID: "p", id: "director", variant });

describe("syncDirectorSessionModel", () => {
  it("switches a drifted director session to the configured model and variant", async () => {
    const fx = fixture();
    expect(await syncDirectorSessionModel(fx.options, "s1")).toEqual({ outcome: "switched", model: "p/director#high" });
    expect(fx.switches).toEqual([{ sessionID: "s1", model: target("high") }]);
    expect(fx.emitted).toEqual(["s1"]);
  });

  it("switches when only the variant differs, following an explicit session effort", async () => {
    const fx = fixture({ model: target("high") });
    expect(await syncDirectorSessionModel(fx.options, "s1")).toEqual({ outcome: "already-matched" });
    await fx.effortState.setEffort("s1", "deep");
    await syncDirectorSessionModel(fx.options, "s1");
    expect(fx.switches).toEqual([{ sessionID: "s1", model: target("xhigh") }]);
  });

  it("keeps a pinned variant unless the session effort is locked", async () => {
    const fx = fixture();
    fx.config.roles["creative-director"]!.model = "p/director#low";
    await syncDirectorSessionModel(fx.options, "s1");
    expect(fx.switches).toEqual([{ sessionID: "s1", model: target("low") }]);
  });

  it.each([
    ["another agent", "s1", { agent: "build" }],
    ["a child session", "s1", { parentID: "root" }],
    ["an automation session", "ses_aut_1", {}],
    ["an empty session id", "", {}],
  ])("leaves %s alone", async (_name, sessionID, session) => {
    const fx = fixture(session);
    expect(await syncDirectorSessionModel(fx.options, sessionID)).toEqual({ outcome: "not-applicable" });
    expect(fx.switches).toEqual([]);
  });

  it("inherits the session model when the director configures none", async () => {
    const fx = fixture();
    delete fx.config.roles["creative-director"]!.model;
    expect(await syncDirectorSessionModel(fx.options, "s1")).toEqual({ outcome: "not-applicable" });
    expect(fx.switches).toEqual([]);
  });

  it("never switches to a model the catalog does not offer", async () => {
    const fx = fixture();
    fx.config.roles["creative-director"]!.model = "p/gone";
    expect(await syncDirectorSessionModel(fx.options, "s1")).toEqual({ outcome: "not-applicable" });
    expect(fx.switches).toEqual([]);
  });

  it("persists the configured primary even while it is cooling down", async () => {
    const fx = fixture();
    fx.config.roles["creative-director"]!.fallback = { model: "p/backup" };
    const cooldowns = new ModelCooldownStore();
    cooldowns.mark("p/director", 60_000);
    Object.assign(fx.options, { cooldowns });
    fx.options.getModelCatalog = async () => [...catalog, { providerID: "p", id: "backup", variants: ["high"] }];
    await syncDirectorSessionModel(fx.options, "s1");
    expect(fx.switches).toEqual([{ sessionID: "s1", model: target("high") }]);
  });

  it("does not persist the fallback when the primary is missing from the catalog", async () => {
    const fx = fixture();
    fx.config.roles["creative-director"]!.fallback = { model: "p/director" };
    fx.config.roles["creative-director"]!.model = "p/gone";
    expect(await syncDirectorSessionModel(fx.options, "s1")).toEqual({ outcome: "not-applicable" });
  });

  it("fails open when the host throws", async () => {
    const fx = fixture(() => { throw new Error("boom"); });
    await expect(syncDirectorSessionModel(fx.options, "s1")).resolves.toEqual({ outcome: "failed" });
  });
});

describe("DirectorModelAlignment", () => {
  it("aligns once per session and again only after forget or resync", async () => {
    const fx = fixture();
    const alignment = new DirectorModelAlignment(fx.options);
    await alignment.alignOnce("s1");
    await alignment.alignOnce("s1");
    expect(fx.switches).toHaveLength(1);
    alignment.forget("s1");
    await alignment.alignOnce("s1");
    expect(fx.switches).toHaveLength(2);
    expect(await alignment.resync("s1")).toBe("p/director#high");
    expect(fx.switches).toHaveLength(3);
    await alignment.alignOnce("s1");
    expect(fx.switches).toHaveLength(3);
  });

  it.each([["switched", { providerID: "p", id: "other" }], ["already-matched", target("high")]])(
    "keeps a manual choice made after an apply that %s",
    async (_name, model) => {
      const fx = fixture({ model });
      const alignment = new DirectorModelAlignment(fx.options);
      await alignment.resync("s1");
      fx.info.model = manual;
      fx.switches.length = 0;
      await alignment.alignOnce("s1");
      expect(fx.switches).toEqual([]);
    },
  );

  it("keeps a manual choice across a plugin reload, until the session is forgotten", async () => {
    const fx = fixture();
    const storage = memoryStorage();
    fx.options.storage = storage;
    await new DirectorModelAlignment(fx.options).alignOnce("s1");
    fx.info.model = manual;
    fx.switches.length = 0;
    const reloaded = new DirectorModelAlignment(fx.options);
    await reloaded.alignOnce("s1");
    expect(fx.switches).toEqual([]);
    reloaded.forget("s1");
    await vi.waitFor(() => expect(storage.values.size).toBe(0));
  });

  it("recovers on the first director prompt after prompts under another agent", async () => {
    const fx = fixture({ agent: "build" });
    const alignment = new DirectorModelAlignment(fx.options);
    await alignment.alignOnce("s1");
    fx.info.agent = "creative-director";
    await alignment.alignOnce("s1");
    expect(fx.switches).toHaveLength(1);
  });

  it.each(["empty catalog", "catalog error", "switch error"])("retries after a transient %s", async (failure) => {
    const fx = fixture();
    const session = fx.options.ctx.session;
    const { switchModel } = session;
    if (failure === "switch error") session.switchModel = async () => { throw new Error("busy"); };
    else {
      fx.options.getModelCatalog = async () => {
        if (failure === "catalog error") throw new Error("offline");
        return [];
      };
    }
    const alignment = new DirectorModelAlignment(fx.options);
    await alignment.alignOnce("s1");
    fx.options.getModelCatalog = async () => catalog;
    session.switchModel = switchModel!;
    await alignment.alignOnce("s1");
    expect(fx.switches).toHaveLength(1);
  });

  it("coalesces concurrent calls for one session", async () => {
    const fx = fixture();
    let release!: () => void;
    const gate = new Promise<void>((resolve) => { release = resolve; });
    let loads = 0;
    fx.options.getModelCatalog = async () => { loads += 1; await gate; return catalog; };
    const alignment = new DirectorModelAlignment(fx.options);
    let secondDone = false;
    const first = alignment.alignOnce("s1");
    const second = alignment.alignOnce("s1").then(() => { secondDone = true; });
    await new Promise((resolve) => setTimeout(resolve, 0));
    // The second prompt waits for the switch instead of running ahead of it.
    expect(secondDone).toBe(false);
    release();
    await Promise.all([first, second]);
    expect(loads).toBe(1);
    expect(fx.switches).toHaveLength(1);
  });

  it("is bounded and evicts the oldest session first", async () => {
    const fx = fixture();
    const alignment = new DirectorModelAlignment(fx.options);
    for (let index = 0; index <= MAX_ALIGNED_DIRECTOR_SESSIONS; index += 1) await alignment.alignOnce(`s${index}`);
    fx.switches.length = 0;
    await alignment.alignOnce(`s${MAX_ALIGNED_DIRECTOR_SESSIONS}`);
    expect(fx.switches).toEqual([]);
    await alignment.alignOnce("s0");
    expect(fx.switches).toHaveLength(1);
  });
});

describe("plugin wiring", () => {
  async function setup() {
    const host = makeHostMock(tempDirs);
    const home = join(host.workspaceDir, "home");
    mkdirSync(home, { recursive: true });
    for (const key of ["HOME", "USERPROFILE"]) vi.stubEnv(key, home);
    vi.stubEnv("XDG_CONFIG_HOME", join(home, ".config"));
    vi.stubEnv("PATH", home);
    mkdirSync(join(host.workspaceDir, ".opencode"), { recursive: true });
    const configPath = join(host.workspaceDir, ".opencode", "oc-studio.json");
    writeFileSync(configPath, JSON.stringify({
      roles: { "creative-director": { model: "openai/gpt-test", variantsByEffort: { balanced: "high" } } },
    }));

    type Prompt = (event: { sessionID: string }) => Promise<void>;
    let prompt: Prompt | undefined;
    const deleted: Array<(id: string) => void> = [];
    const session = host.ctx.session as unknown as Record<string, unknown>;
    const hook = session.hook as (name: string, callback: unknown) => Promise<unknown>;
    session.hook = async (name: string, callback: unknown) => {
      if (name === "prompt") prompt = callback as Prompt;
      return hook(name, callback);
    };
    session.get = async () => ({ agent: "creative-director", model: { providerID: "openai", id: "other" } });
    // The bundled preset needs one offered model, or oc-studio-models has nothing to apply.
    (host.ctx as unknown as { model: unknown }).model = {
      list: async () => [
        { providerID: "openai", id: "gpt-test", variants: [{ id: "high" }] },
        { providerID: "opencode-go", id: "muse-ember-1.1", variants: [] },
      ],
    };
    (host.ctx as unknown as { event: unknown }).event = {
      subscribe: ({ signal }: { signal: AbortSignal }) => (async function* () {
        while (!signal.aborted) {
          const id = await new Promise<string | undefined>((resolve) => {
            deleted.push(resolve);
            signal.addEventListener("abort", () => resolve(undefined), { once: true });
          });
          if (id) yield { type: "session.deleted", data: { sessionID: id } };
        }
      })(),
    };
    const cleanup = await plugin.setup(host.ctx);
    if (typeof cleanup !== "function") throw new Error("setup must return a cleanup function");
    const remove = async (id: string) => {
      deleted.shift()!(id);
      await vi.waitFor(() => expect(deleted.length).toBeGreaterThan(0));
    };
    return { host, cleanup, remove, prompt: (sessionID: string) => prompt!({ sessionID }) };
  }

  const expected = { providerID: "openai", id: "gpt-test", variant: "high" };

  it("recovers the director model on the first prompt only, until the session is deleted", async () => {
    const fx = await setup();
    await fx.prompt("s1");
    await fx.prompt("s1");
    expect(fx.host.switchCalls).toEqual([{ sessionID: "s1", model: expected }]);
    expect(fx.host.emitted.some(([name]) => name === "state.updated")).toBe(true);
    await fx.remove("s1");
    await fx.prompt("s1");
    expect(fx.host.switchCalls).toHaveLength(2);
    await fx.cleanup();
    expect(fx.host.disposed).toContain("session.hook:prompt");
  });

  it("switches the calling director session when oc-studio-models is applied", async () => {
    const fx = await setup();
    const apply = fx.host.tools.get("oc_doctor_apply") as {
      execute: (input: unknown, context: unknown) => Promise<{ content: string }>;
    };
    const result = await apply.execute(
      { confirm: true, targets: ["oc-studio-models"], scope: "project" },
      { sessionID: "s9" },
    );
    expect(result.content).toContain("Switched the active Creative Director session to openai/gpt-test#high.");
    expect(fx.host.switchCalls).toEqual([{ sessionID: "s9", model: expected }]);
    expect(readFileSync(join(fx.host.workspaceDir, ".opencode", "oc-studio.json"), "utf8")).toContain("openai/gpt-test");
    await fx.cleanup();
  }, 60_000);
});
