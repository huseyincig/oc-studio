import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { createDefaultConfig, loadConfig } from "../src/config.js";
import type { OcStudioConfig, RoleConfig } from "../src/config.js";
import { EffortStateManager } from "../src/effort-state.js";
import {
  ModelCooldownStore,
  coolRolePrimary,
  cooldownDurationFor,
  isFallbackEligibleForFailure,
  isProviderTransportError,
} from "../src/model-fallback.js";
import { MAX_SWITCHED_SESSIONS, registerModelFallbackHooks } from "../src/model-fallback-hooks.js";
import type { ActiveFallback, FallbackChange } from "../src/model-fallback-hooks.js";
import type { ModelInfoLike } from "../src/variants.js";

const MINUTE = 60_000;
const tempDirs: string[] = [];
afterEach(() => {
  for (const dir of tempDirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

const model = (providerID: string, id: string, variants: string[]): ModelInfoLike => ({
  providerID,
  id,
  variants: variants.map((variant) => ({ id: variant })),
});
const CATALOG = [
  model("go", "primary", ["low", "medium", "high"]),
  model("go", "backup", ["off", "on"]),
  model("other", "backup", ["none", "max"]),
];

function role(fallback: string | null = "other/backup"): RoleConfig {
  return {
    model: "go/primary",
    defaultEffort: "balanced",
    variantsByEffort: { low: "low", balanced: "high", deep: "high" },
    fallback: fallback ? { model: fallback, variantsByEffort: { low: "none", balanced: "max" } } : null,
  };
}

function configWith(roleConfig: RoleConfig = role()): OcStudioConfig {
  const config = createDefaultConfig();
  config.roles.copywriter = roleConfig;
  return config;
}

interface ModelShape {
  providerID: string;
  id: string;
  variant?: string | undefined;
}
type Hook = (event: Record<string, unknown>) => Promise<void>;

const ERRORS = {
  rateLimit: { type: "provider.rate-limit", message: "429", status: 429 },
  transient: { type: "provider.transport", message: "reset" },
  deprecated: { type: "provider.invalid-request", message: "ModelDeprecated", status: 410 },
  quota: { type: "provider.quota", message: "quota exceeded" },
  payment: { message: "payment required", status: 402 },
  auth: { type: "provider.auth", message: "no", status: 401 },
  disabled: { message: "Your account has been disabled" },
};

async function setup(options: { config?: OcStudioConfig; switchFails?: boolean; rejectResolve?: boolean } = {}) {
  const clock = { now: 1_000 };
  const cooldowns = new ModelCooldownStore(() => clock.now);
  const effortState = new EffortStateManager();
  const registered = new Map<string, Hook>();
  const switched: Array<{ sessionID: string; model: ModelShape }> = [];
  const changes: FallbackChange[] = [];
  const sameProvider: ActiveFallback[] = [];
  const catalogGate: { wait?: Promise<void> } = {};
  const config = options.config ?? configWith();
  const session = {
    hook: async (name: string, callback: Hook) => {
      if (options.rejectResolve && name === "experimental.model.resolve") throw new Error("unknown hook");
      registered.set(name, callback);
      return { dispose: () => undefined };
    },
    switchModel: vi.fn(async (input: { sessionID: string; model: ModelShape }) => {
      if (options.switchFails) throw new Error("refused");
      switched.push(input);
    }),
  };
  const controller = await registerModelFallbackHooks(
    session as never,
    {
      getConfig: () => config,
      effortState,
      cooldowns,
      getModelCatalog: async () => {
        await catalogGate.wait;
        return CATALOG;
      },
      onFallbackChange: (change) => void changes.push(change),
      onSameProviderFallback: (entry) => void sameProvider.push(entry),
    },
    [],
  );
  const retry = async (overrides: Record<string, unknown> = {}) => {
    const event = {
      sessionID: "root",
      agent: "copywriter",
      model: { providerID: "go", id: "primary" } as ModelShape,
      error: ERRORS.rateLimit as unknown,
      attempt: 1,
      decision: { retry: false } as unknown,
      ...overrides,
    };
    await registered.get("retry")!(event);
    return event;
  };
  const resolve = async (current: ModelShape, overrides: Record<string, unknown> = {}) => {
    const event = { sessionID: "root", agent: "copywriter", kind: "primary", model: current, ...overrides };
    await registered.get("experimental.model.resolve")!(event);
    return event;
  };
  const lastModel = () => switched.at(-1)!.model;
  return { catalogGate, clock, cooldowns, effortState, session, switched, changes, sameProvider, controller, retry, resolve, lastModel };
}

const FORCED = { retry: true, delay: 0 };
const HOST = { retry: false };
const FALLBACK: ModelShape = { providerID: "other", id: "backup", variant: "max" };

describe("cross-provider failover", () => {
  it("leaves a same-provider swap to model resolution", async () => {
    const env = await setup({ config: configWith(role("go/backup")) });
    expect((await env.retry()).decision).toEqual(FORCED);
    expect(env.session.switchModel).not.toHaveBeenCalled();
    expect((await env.resolve({ providerID: "go", id: "primary" })).model).toMatchObject({ id: "backup" });
  });

  it.each([
    ["rate-limit", ERRORS.rateLimit, 1],
    ["a second transient error", ERRORS.transient, 2],
    ["model-deprecated", ERRORS.deprecated, 1],
    ["quota", ERRORS.quota, 1],
  ])("switches the session to the fallback's own variant on %s", async (_name, error, attempt) => {
    const env = await setup();
    expect((await env.retry({ error, attempt })).decision).toEqual(FORCED);
    expect(env.switched).toHaveLength(1);
    expect(env.switched[0]!.sessionID).toBe("root");
    expect(env.lastModel()).toMatchObject(FALLBACK);
    expect(env.cooldowns.isCooling("go/primary")).toBe(true);
    expect(env.controller.getActiveFallbacks()).toMatchObject([
      { sessionID: "root", agent: "copywriter", primaryRef: "go/primary", fallbackRef: "other/backup#max" },
    ]);
    expect(env.changes).toMatchObject([{ active: true, sessionID: "root" }]);
  });

  it("respects a session effort lock over a pinned fallback variant", async () => {
    const env = await setup({ config: configWith(role("other/backup#max")) });
    env.effortState.setEffortSync("root", "low");
    await env.retry();
    expect(env.lastModel()).toMatchObject({ providerID: "other", variant: "none" });
  });

  it.each([
    ["payment", ERRORS.payment],
    ["auth", ERRORS.auth],
    ["account-disabled", ERRORS.disabled],
  ])("never cools or switches on %s", async (_name, error) => {
    const env = await setup();
    expect((await env.retry({ error, attempt: 2 })).decision).toEqual(HOST);
    expect(env.session.switchModel).not.toHaveBeenCalled();
    expect(env.cooldowns.snapshot()).toEqual([]);
  });

  it("does not switch after the second attempt", async () => {
    const env = await setup();
    expect((await env.retry({ attempt: 3 })).decision).toEqual(HOST);
    expect(env.session.switchModel).not.toHaveBeenCalled();
  });

  it("never loops when the fallback fails as well", async () => {
    const env = await setup();
    await env.retry();
    expect((await env.retry({ model: FALLBACK, attempt: 2 })).decision).toEqual(HOST);
    expect((await env.retry({ attempt: 2 })).decision).toEqual(HOST);
    expect(env.session.switchModel).toHaveBeenCalledTimes(1);
  });

  it("keeps the host decision and records nothing when the switch fails", async () => {
    const env = await setup({ switchFails: true });
    expect((await env.retry()).decision).toEqual(HOST);
    expect(env.controller.getActiveFallbacks()).toEqual([]);
    expect(env.changes).toEqual([]);
  });

  it("bounds the tracked sessions", async () => {
    const env = await setup();
    for (let index = 0; index <= MAX_SWITCHED_SESSIONS; index += 1) await env.retry({ sessionID: `s${index}` });
    const active = env.controller.getActiveFallbacks();
    expect(MAX_SWITCHED_SESSIONS).toBe(200);
    expect(active).toHaveLength(MAX_SWITCHED_SESSIONS);
    expect(active[0]!.sessionID).toBe("s1");
  });
});

describe("same-provider fallback reporting", () => {
  const same = () => ({ config: configWith(role("go/backup")) });

  it("reports the swap once per cooldown episode and never tracks it for restore", async () => {
    const env = await setup(same());
    await env.retry();
    await env.retry({ attempt: 2 });
    expect(env.sameProvider).toMatchObject([
      { sessionID: "root", agent: "copywriter", primaryRef: "go/primary", fallbackRef: "go/backup#on", reason: "rate-limit" },
    ]);
    expect(env.controller.getActiveFallbacks()).toEqual([]);
    expect(env.changes).toEqual([]);

    env.clock.now += 20 * MINUTE;
    await env.retry();
    expect(env.sameProvider).toHaveLength(2);
    await env.resolve({ providerID: "go", id: "primary" });
    expect(env.session.switchModel).not.toHaveBeenCalled();
  });

  it("reports a session that resolves during another session's cooldown", async () => {
    const env = await setup(same());
    await env.retry();
    await env.resolve({ providerID: "go", id: "primary" }, { sessionID: "later" });
    await env.resolve({ providerID: "go", id: "primary" }, { sessionID: "later" });
    await env.resolve({ providerID: "go", id: "primary" });
    expect(env.sameProvider).toMatchObject([
      { sessionID: "root" },
      { sessionID: "later", primaryRef: "go/primary", fallbackRef: "go/backup#on", reason: "rate-limit" },
    ]);
  });

  it("stays silent on auxiliary requests and once the cooldown is over", async () => {
    const env = await setup(same());
    await env.retry();
    await env.resolve({ providerID: "go", id: "primary" }, { sessionID: "aux", kind: "title" });
    env.clock.now += 20 * MINUTE;
    await env.resolve({ providerID: "go", id: "primary" }, { sessionID: "late" });
    expect(env.sameProvider.map((entry) => entry.sessionID)).toEqual(["root"]);
  });

  it("reports each session separately", async () => {
    const env = await setup(same());
    await env.retry();
    await env.retry({ sessionID: "child" });
    expect(env.sameProvider.map((entry) => entry.sessionID)).toEqual(["root", "child"]);
  });

  it.each([
    ["the host cannot swap", { ...same(), rejectResolve: true }],
    ["the switch crosses providers", {}],
  ])("stays silent when %s", async (_name, options) => {
    const env = await setup(options);
    await env.retry();
    expect(env.sameProvider).toEqual([]);
  });
});

describe("delegated transient cooling", () => {
  const cool = (providerExhausted?: boolean) => {
    const store = new ModelCooldownStore(() => 0);
    coolRolePrimary(configWith(), store, {
      agent: "copywriter", ran: "go/primary", failureClass: "transient",
      ...(providerExhausted === undefined ? {} : { providerExhausted }),
    });
    return store.snapshot();
  };

  it("cools only a transient failure the provider layer reported after its retries", () => {
    expect(cool(true)).toEqual([{ model: "go/primary", untilMs: 2 * MINUTE, trippedAtMs: 0, reason: "transient" }]);
    expect(cool()).toEqual([]);
    expect(cool(false)).toEqual([]);
  });

  it.each([
    [{ type: "provider.transport", message: "reset" }, true],
    [{ _tag: "Provider.Internal", message: "boom" }, true],
    [{ message: "failed", cause: { type: "provider.internal-provider" } }, true],
    [{ type: "transport", message: "MCP server closed" }, false],
    [{ message: "connect ECONNREFUSED 127.0.0.1:5678" }, false],
    [{ type: "tool.execution", message: "render timed out" }, false],
    [{ status: 503 }, false],
    ["provider.transport", false],
  ])("recognises provider transport evidence in %j: %s", (error, expected) => {
    expect(isProviderTransportError(error)).toBe(expected);
  });
});

describe("primary restoration", () => {
  const failedOver = async (options: Parameters<typeof setup>[0] = {}) => {
    const env = await setup(options);
    await env.retry({ model: { providerID: "go", id: "primary", variant: "low" } });
    env.switched.length = 0;
    env.changes.length = 0;
    const current = { ...env.session.switchModel.mock.calls[0]![0].model };
    return { env, current };
  };

  it("waits for the cooldown, then restores the original primary ref once", async () => {
    const { env, current } = await failedOver();
    await env.resolve(current);
    expect(env.switched).toEqual([]);
    env.clock.now += 5 * MINUTE;
    await env.resolve(current);
    await env.resolve(current);
    expect(env.switched).toHaveLength(1);
    expect(env.lastModel()).toMatchObject({ providerID: "go", id: "primary", variant: "low" });
    expect(env.controller.getActiveFallbacks()).toEqual([]);
    expect(env.changes).toMatchObject([{ active: false, sessionID: "root" }]);
  });

  it.each([
    ["another model", { providerID: "go", id: "backup" }, {}],
    ["another variant of the fallback", FALLBACK, {}],
    ["another agent", FALLBACK, { agent: "art-director" }],
  ])("never overrides a session that moved to %s", async (_name, chosen, event) => {
    const { env, current } = await failedOver();
    await env.resolve(chosen, event);
    expect(env.controller.getActiveFallbacks()).toEqual([]);
    env.clock.now += 5 * MINUTE;
    await env.resolve(current);
    expect(env.switched).toEqual([]);
  });

  it("ignores auxiliary requests", async () => {
    const { env } = await failedOver();
    await env.resolve({ providerID: "go", id: "small" }, { kind: "title" });
    expect(env.controller.getActiveFallbacks()).toHaveLength(1);
  });

  it("can be driven without the resolve hook", async () => {
    const { env } = await failedOver({ rejectResolve: true });
    env.clock.now += 5 * MINUTE;
    expect(await env.controller.maybeRestorePrimary("root", "other/backup#none")).toBe(true);
    expect(env.lastModel()).toMatchObject({ providerID: "go", id: "primary" });
    expect(await env.controller.maybeRestorePrimary("root", "other/backup#none")).toBe(false);
  });

  it("clears the primary cooldown only for a success newer than the trip", async () => {
    const { env } = await failedOver();
    expect(env.controller.onSessionModelSuccess("root", "go/primary#low", 1_000)).toBe(false);
    expect(env.controller.getActiveFallbacks()).toHaveLength(1);
    expect(env.controller.onSessionModelSuccess("root", "go/primary#low", 1_001)).toBe(true);
    expect(env.cooldowns.isCooling("go/primary")).toBe(false);
    expect(env.controller.getActiveFallbacks()).toEqual([]);
  });

  it("keeps the entry after a success on the fallback", async () => {
    const { env } = await failedOver();
    expect(env.controller.onSessionModelSuccess("root", "other/backup#max", 2_000)).toBe(false);
    expect(env.controller.getActiveFallbacks()).toHaveLength(1);
  });
});

describe("reload and manual model changes", () => {
  it("returns a hydrated session to its primary", async () => {
    const env = await setup();
    env.controller.hydrateActiveFallback({
      sessionID: "root", agent: "copywriter", primaryRef: "go/primary", fallbackRef: "other/backup#max",
      switchedAt: 0, reason: "rate-limit",
    });
    await env.resolve(FALLBACK);
    expect(env.switched).toHaveLength(1);
    expect(env.lastModel()).toMatchObject({ providerID: "go", id: "primary" });
    expect(env.controller.getActiveFallbacks()).toEqual([]);
  });

  it.each([
    ["another model", { providerID: "go", id: "backup" }, 0],
    ["the failed model", { providerID: "go", id: "primary" }, 1],
  ])("reads the session before switching: %s", async (_name, current, switches) => {
    const env = await setup();
    let release = () => {};
    const pending = new Promise<void>((resolve) => (release = resolve));
    let chosen: ModelShape = { providerID: "go", id: "primary" };
    Object.assign(env.session, { get: async () => ({ model: chosen }) });
    env.catalogGate.wait = pending;
    const retried = env.retry();
    // The user changes the model while the catalog lookup is still pending.
    chosen = current;
    release();
    await retried;
    expect(env.session.switchModel).toHaveBeenCalledTimes(switches);
    expect(env.controller.getActiveFallbacks()).toHaveLength(switches);
  });
});

describe("cooldown store telemetry", () => {
  it("clears only when the success is newer than the trip", () => {
    const clock = { now: 100 };
    const store = new ModelCooldownStore(() => clock.now);
    store.mark("Go/Primary", 1_000, "quota");
    expect(store.recordSuccess("go/primary", 99)).toBe(false);
    expect(store.recordSuccess("go/primary", 100)).toBe(false);
    expect(store.isCooling("go/primary")).toBe(true);
    expect(store.recordSuccess("GO/primary", 101)).toBe(true);
    expect(store.isCooling("go/primary")).toBe(false);
    expect(store.recordSuccess("go/primary", 102)).toBe(false);
  });

  it("snapshots only active cooldowns", () => {
    const clock = { now: 100 };
    const store = new ModelCooldownStore(() => clock.now);
    store.mark("go/a", 50);
    store.mark("go/b", 1_000, "rate-limit");
    clock.now = 200;
    expect(store.snapshot()).toEqual([{ model: "go/b", untilMs: 1_100, trippedAtMs: 100, reason: "rate-limit" }]);
  });
});

describe("quota eligibility", () => {
  it.each([
    ["other/backup", true],
    ["go/backup", true],
    ["other/primary", true],
    ["go/primary#low", false],
    [null, false],
  ])("fallback %s is eligible: %s", (fallback, expected) => {
    expect(isFallbackEligibleForFailure(role(fallback), "quota")).toBe(expected);
  });

  it.each(["payment", "auth", "account-disabled", "cancelled", "task"] as const)("is never eligible on %s", (failure) => {
    expect(isFallbackEligibleForFailure(role(), failure)).toBe(false);
  });

  it("cools the primary after a delegated quota failure", () => {
    const store = new ModelCooldownStore(() => 0);
    coolRolePrimary(configWith(), store, { agent: "copywriter", ran: "go/primary", failureClass: "quota" });
    expect(store.snapshot()).toEqual([
      { model: "go/primary", untilMs: 30 * MINUTE, trippedAtMs: 0, reason: "quota" },
    ]);
  });

  it("does not cool when the fallback is the primary itself", () => {
    const store = new ModelCooldownStore(() => 0);
    const config = configWith(role("go/primary#low"));
    coolRolePrimary(config, store, { agent: "copywriter", ran: "go/primary", failureClass: "quota" });
    expect(store.snapshot()).toEqual([]);
  });

  it("reads, clamps and layers quotaCooldownMs", () => {
    const dir = mkdtempSync(join(tmpdir(), "oc-studio-quota-"));
    tempDirs.push(dir);
    const load = (fallback: Record<string, unknown>) =>
      loadConfig({ workspaceDir: dir, packageRoot: dir, userConfigDir: dir, pluginOptions: { global: { fallback } } });
    const set = load({ quotaCooldownMs: 120_000, rateLimitCooldownMs: 70_000 });
    expect(set.config.global.fallback).toEqual({ quotaCooldownMs: 120_000, rateLimitCooldownMs: 70_000 });
    expect(set.warnings).toEqual([]);
    expect(cooldownDurationFor("quota", { attempt: 1, config: set.config.global.fallback })).toBe(120_000);
    expect(load({ quotaCooldownMs: 1 }).config.global.fallback?.quotaCooldownMs).toBe(MINUTE);
    expect(load({ quotaCooldownMs: 1e12 }).config.global.fallback?.quotaCooldownMs).toBe(1_440 * MINUTE);
    const invalid = load({ quotaCooldownMs: "soon" });
    expect(invalid.config.global.fallback?.quotaCooldownMs).toBeUndefined();
    expect(invalid.warnings.join("\n")).toContain("quotaCooldownMs");
  });
});
