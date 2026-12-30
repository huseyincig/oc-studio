import { readFileSync } from "node:fs";
import { dirname, isAbsolute, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { runInNewContext } from "node:vm";
import { describe, expect, it, vi } from "vitest";

const guiDir = join(dirname(fileURLToPath(import.meta.url)), "..", "gui-experimental");

function loadGui(entry: string, ui: unknown, cache: Map<string, unknown>, fromDir: string = guiDir): any {
  const resolved = isAbsolute(entry) ? entry : resolve(fromDir, entry);
  if (cache.has(resolved)) return cache.get(resolved);
  const mod = { exports: {} as any };
  runInNewContext(readFileSync(resolved, "utf8"), {
    module: mod, exports: mod.exports, console, setTimeout, clearTimeout,
    require: (id: string) => (id === "@opencode/ui" ? ui : loadGui(id, ui, cache, dirname(resolved)))
  }, { filename: resolved });
  cache.set(resolved, mod.exports);
  return mod.exports;
}

function makeUi(): any {
  const placed = new WeakSet<object>();
  const node = (kind: string) => (props: any, children?: any) => {
    const list = !children ? [] : Array.isArray(children) ? children : [children];
    for (const child of list) {
      if (child && typeof child === "object") {
        if (placed.has(child)) throw new Error("a node can only be placed once");
        placed.add(child);
      }
    }
    return { kind, props: props || {}, children: list };
  };
  const ui: any = {
    text: (text: any, props?: any) => ({ kind: "text", props: { ...(props || {}), text }, children: [] }),
    icon: (name: any, props?: any) => ({ kind: "icon", props: { ...(props || {}), name }, children: [] }),
    hex: (value: any) => ({ color: String(value) })
  };
  for (const kind of ["badge", "row", "col", "box", "button", "segmented", "divider", "select"]) ui[kind] = node(kind);
  return ui;
}

function findAll(root: any, predicate: (node: any) => boolean, out: any[] = []): any[] {
  if (!root || typeof root !== "object") return out;
  if (Array.isArray(root)) { root.forEach((entry) => findAll(entry, predicate, out)); return out; }
  if (predicate(root)) out.push(root);
  findAll(root.children, predicate, out);
  return out;
}
const byKey = (root: any, key: string): any => findAll(root, (node) => node.props?.key === key)[0];

function deferred() {
  let resolvePromise!: (value: any) => void;
  const promise = new Promise<any>((res) => { resolvePromise = res; });
  return { promise, resolve: resolvePromise };
}

const MODEL_A = "anthropic/claude-sonnet-long-model-identifier-for-overflow";
const MODEL_B = "openai/gpt-next";
const catalogOf = (...ids: string[]) => ids.map((id) => {
  const slash = id.indexOf("/");
  return { id, providerID: id.slice(0, slash), modelID: id.slice(slash + 1) };
});

type Options = {
  models?: any[];
  roles?: any[];
  setRoleModel?: (input: any) => any;
  listModels?: (input: any) => any;
};

function makeEnv(options: Options = {}) {
  const ui = makeUi();
  const cache = new Map<string, unknown>();
  const load = (entry: string) => loadGui(entry, ui, cache);
  const rpcCalls: Array<{ method: string; input: any }> = [];
  const toasts: Array<{ kind: string; title: string; description?: string }> = [];
  const server: any = {
    roles: options.roles || [{ id: "copywriter", model: MODEL_A }, { id: "art-director" }]
  };
  const snapshots = new Map<string, string>();
  const clock = { now: 1000 };
  const defaultSet = (input: any) => {
    const role = server.roles.find((entry: any) => entry.id === input.roleId);
    const previousModel = role.model || "";
    const model = input.revert ? snapshots.get(input.roleId) || "" : input.model;
    if (input.revert) snapshots.delete(input.roleId);
    else snapshots.set(input.roleId, previousModel);
    server.roles = server.roles.map((entry: any) => (entry.id === input.roleId ? { ...entry, model } : entry));
    return { ok: true, roleId: input.roleId, model, previousModel, canRevert: !input.revert, reverted: Boolean(input.revert) };
  };
  const signal = () => ({ Version: () => 0, Fire: () => undefined, Connect: () => ({ Disconnect: () => undefined }) });
  const services: any = {
    I18n: { T: (key: string) => key },
    System: { Now: () => clock.now },
    Toast: {
      Info: (title: string, description?: string) => toasts.push({ kind: "info", title, description }),
      Error: (title: string, description?: string) => toasts.push({ kind: "error", title, description })
    },
    Server: {
      RpcAsync: async (_id: string, method: string, input: any) => {
        rpcCalls.push({ method, input: { ...input } });
        if (method === "listModels") {
          const custom = options.listModels;
          return { ok: true, json: custom ? await custom(input) : { models: options.models || catalogOf(MODEL_A, MODEL_B) } };
        }
        if (method === "setRoleModel") return { ok: true, json: await (options.setRoleModel || defaultSet)(input) };
        if (method === "getState") return { ok: true, json: { roles: server.roles } };
        return { ok: true, json: {} };
      }
    }
  };
  const host = load("shell/studio-host.js").createHost({
    CreateSignal: signal,
    CreateEditor: () => ({ Text: () => "", SetText: () => undefined, Version: () => 0 }),
    GetService: (name: string) => services[name] || {}
  });
  host.ensureSession("s1");
  host.state.roles = load("rpc-helpers.js").normalizeRoles(server.roles, (key: string) => key);
  host.state.teamSections = { setup: true, roles: true };
  const render = (layout: any = { width: 900 }) => load("modules/team-environment.js").setupSection(host, "s1", layout);
  const press = async (key: string) => {
    const button = byKey(render(), key);
    expect(button, key).toBeDefined();
    expect(button.props.disabled, key).toBeFalsy();
    await button.props.onPress();
    await settle();
  };
  const choose = (key: string, value: string) => byKey(render(), key).props.onChange({ value });
  const callsOf = (method: string) => rpcCalls.filter((call) => call.method === method);
  return { host, load, render, press, choose, rpcCalls, callsOf, toasts, server, clock };
}

const settle = () => new Promise((done) => setTimeout(done, 0));
const textOf = (tree: any, key: string) => byKey(tree, key)?.props.text;
const optionValues = (tree: any, key: string): string[] => byKey(tree, key).props.options.map((option: any) => option.value);

describe("agency role card", () => {
  it("shows the full provider/model on its own row, or the session default", () => {
    const env = makeEnv();
    const tree = env.render();
    expect(textOf(tree, "role-model-prefix-0")).toBe("Model:");
    expect(textOf(tree, "role-model-0")).toBe(MODEL_A);
    expect(byKey(tree, "role-model-0").props.help).toBe(MODEL_A);
    expect(textOf(tree, "role-model-1")).toBe("Session default");
    expect(byKey(tree, "role-row-0").kind).toBe("col");
    expect(byKey(tree, "role-edit-0").props).toMatchObject({ icon: "pencil-line" });
    expect(byKey(tree, "role-undo-0")).toBeUndefined();
    expect(env.rpcCalls).toHaveLength(0);
  });

  it("keeps offline fallback roles read-only", () => {
    const env = makeEnv();
    env.host.state.roles = [];
    const tree = env.render();
    expect(byKey(tree, "role-fallback-copywriter")).toBeDefined();
    expect(findAll(tree, (node) => node.props.icon === "pencil-line")).toHaveLength(0);
  });
});

describe("inline model selection", () => {
  it("loads models only after the pencil is pressed", async () => {
    const env = makeEnv();
    env.render();
    env.render();
    expect(env.rpcCalls).toHaveLength(0);
    await env.press("role-edit-0");
    const tree = env.render();
    expect(env.callsOf("listModels")).toHaveLength(1);
    expect(env.callsOf("listModels")[0].input).toMatchObject({ sessionID: "s1" });
    expect(byKey(tree, "role-model-select-0").props).toMatchObject({ value: MODEL_A, w: "full", minW: 0 });
    expect(optionValues(tree, "role-model-select-0")).toEqual([MODEL_A, MODEL_B]);
    expect(byKey(tree, "role-model-provider-0")).toBeUndefined();
    expect(byKey(tree, "role-save-0").props).toMatchObject({ icon: "check", variant: "primary", disabled: true });
    expect(byKey(tree, "role-cancel-0").props).toMatchObject({ icon: "outline-undo", variant: "ghost" });
    await env.press("role-cancel-0");
    await env.press("role-edit-0");
    expect(env.callsOf("listModels")).toHaveLength(1);
  });

  it("deduplicates an in-flight load and shows the loading line", async () => {
    const pending = deferred();
    const env = makeEnv({ listModels: () => pending.promise });
    byKey(env.render(), "role-edit-0").props.onPress();
    byKey(env.render(), "role-edit-1").props.onPress();
    expect(textOf(env.render(), "role-models-loading-0")).toBe("Loading models…");
    pending.resolve({ models: catalogOf(MODEL_A) });
    await settle();
    expect(env.callsOf("listModels")).toHaveLength(1);
    expect(byKey(env.render(), "role-model-select-1")).toBeDefined();
  });

  it("drops a model list that arrives after a session switch", async () => {
    const pending = deferred();
    const env = makeEnv({ listModels: () => pending.promise });
    const load = env.host.loadAvailableModels("s1");
    env.host.ensureSession("s2");
    pending.resolve({ models: catalogOf(MODEL_A) });
    await load;
    expect(env.host.state.availableModels).toHaveLength(0);
    expect(env.host.state.modelsLoaded).toBe(false);
    expect(env.host.state.modelsLoading).toBe(false);
  });

  it("offers a retry when loading fails", async () => {
    let attempts = 0;
    const env = makeEnv({ listModels: () => (++attempts === 1 ? { models: [], error: "catalog offline" } : { models: catalogOf(MODEL_A) }) });
    await env.press("role-edit-0");
    expect(textOf(env.render(), "role-models-error-0")).toBe("catalog offline");
    await env.press("role-models-retry-0");
    expect(env.callsOf("listModels")[1].input).toMatchObject({ refresh: true });
    expect(byKey(env.render(), "role-model-select-0")).toBeDefined();
  });

  it("filters large catalogs by provider and keeps the current model selectable", async () => {
    const ids = Array.from({ length: 21 }, (_, index) => (index < 11 ? "openai/m" : "google/g") + index);
    const env = makeEnv({ models: catalogOf(...ids) });
    await env.press("role-edit-0");
    let tree = env.render();
    expect(byKey(tree, "role-model-provider-0").props.value).toBe("all");
    expect(optionValues(tree, "role-model-provider-0")).toEqual(["all", "google", "openai"]);
    expect(optionValues(tree, "role-model-select-0")).toContain(MODEL_A);
    env.choose("role-model-provider-0", "google");
    tree = env.render();
    const values = optionValues(tree, "role-model-select-0");
    expect(values).toContain(MODEL_A);
    expect(values).toHaveLength(11);
    expect(byKey(tree, "role-model-select-0").props.value).toBe(MODEL_A);
  });

  it("defaults the provider filter to the current provider and offers a placeholder without a model", async () => {
    const ids = Array.from({ length: 21 }, (_, index) => (index < 11 ? "openai/m" : "google/g") + index);
    const env = makeEnv({ models: catalogOf(...ids), roles: [{ id: "copywriter", model: "google/g12" }, { id: "art-director" }] });
    await env.press("role-edit-0");
    await env.press("role-edit-1");
    const tree = env.render();
    expect(byKey(tree, "role-model-provider-0").props.value).toBe("google");
    expect(byKey(tree, "role-model-select-1").props.value).toBe("");
    expect(optionValues(tree, "role-model-select-1")[0]).toBe("");
    expect(byKey(tree, "role-save-1").props.disabled).toBe(true);
  });

  it("cancels a changed draft without saving", async () => {
    const env = makeEnv();
    await env.press("role-edit-0");
    env.choose("role-model-select-0", MODEL_B);
    await env.press("role-cancel-0");
    const tree = env.render();
    expect(env.callsOf("setRoleModel")).toHaveLength(0);
    expect(byKey(tree, "role-model-select-0")).toBeUndefined();
    expect(textOf(tree, "role-model-0")).toBe(MODEL_A);
    await env.press("role-edit-0");
    expect(byKey(env.render(), "role-model-select-0").props.value).toBe(MODEL_A);
  });

  it("saves, closes the editor, reveals undo and reverts", async () => {
    const env = makeEnv();
    await env.press("role-edit-0");
    env.choose("role-model-select-0", MODEL_B);
    await env.press("role-save-0");
    let tree = env.render();
    expect(env.callsOf("setRoleModel")[0].input).toEqual({ sessionID: "s1", roleId: "copywriter", model: MODEL_B });
    expect(env.host.state.roleModelHistory.copywriter).toEqual({ previousModel: MODEL_A, canRevert: true });
    expect(textOf(tree, "role-model-0")).toBe(MODEL_B);
    expect(byKey(tree, "role-model-select-0")).toBeUndefined();
    expect(byKey(tree, "role-undo-0").props.icon).toBe("outline-undo");
    expect(env.toasts.at(-1)).toMatchObject({ kind: "info", title: "team.roleModel.saved" });
    expect(env.callsOf("getState").length).toBeGreaterThan(0);

    await env.press("role-undo-0");
    tree = env.render();
    expect(env.callsOf("setRoleModel")[1].input).toEqual({ sessionID: "s1", roleId: "copywriter", revert: true });
    expect(textOf(tree, "role-model-0")).toBe(MODEL_A);
    expect(byKey(tree, "role-undo-0")).toBeUndefined();
    expect(env.toasts.at(-1)).toMatchObject({ kind: "info", title: "team.roleModel.reverted" });
  });

  it("prevents double submission while a save is in flight", async () => {
    const pending = deferred();
    const env = makeEnv({ setRoleModel: () => pending.promise });
    await env.press("role-edit-0");
    env.choose("role-model-select-0", MODEL_B);
    const save = byKey(env.render(), "role-save-0");
    save.props.onPress();
    save.props.onPress();
    const busy = env.render();
    expect(byKey(busy, "role-save-0").props).toMatchObject({ loading: true, disabled: true });
    expect(byKey(busy, "role-cancel-0").props.disabled).toBe(true);
    await vi.waitFor(() => expect(env.callsOf("setRoleModel")).toHaveLength(1));
    pending.resolve({ ok: true, roleId: "copywriter", model: MODEL_B, previousModel: MODEL_A, restartRequired: true });
    await settle();
    expect(env.callsOf("setRoleModel")).toHaveLength(1);
    expect(env.toasts.at(-1)?.description).toBe("team.roleModel.restartRequired");
  });

  it("keeps a failure inline without changing the role", async () => {
    const env = makeEnv({ setRoleModel: () => ({ ok: false, roleId: "copywriter", error: "Pinned in plugin options" }) });
    await env.press("role-edit-0");
    env.choose("role-model-select-0", MODEL_B);
    await env.press("role-save-0");
    const tree = env.render();
    expect(byKey(tree, "role-model-feedback-0").props).toMatchObject({ text: "Pinned in plugin options", color: "status-danger", wrap: true, size: 11 });
    expect(byKey(tree, "role-model-select-0").props.value).toBe(MODEL_B);
    expect(env.host.state.roles[0].model).toBe(MODEL_A);
    expect(env.host.state.roleModelHistory.copywriter).toBeUndefined();
    expect(env.toasts.at(-1)).toMatchObject({ kind: "error", title: "team.roleModel.saveFailed" });
    await env.press("role-cancel-0");
    expect(byKey(env.render(), "role-model-feedback-0")).toBeUndefined();
  });

  it("offers no undo when the server says the role had inherited the session model", async () => {
    const env = makeEnv({ setRoleModel: (input) => ({ ok: true, roleId: input.roleId, model: input.model, previousModel: "" }) });
    env.server.roles = [{ id: "copywriter", model: MODEL_B }];
    await env.host.saveRoleModel("s1", "copywriter", MODEL_B);
    expect(env.host.state.roleModelHistory.copywriter).toBeUndefined();
  });

  it("keeps undo history when a revert fails", async () => {
    const env = makeEnv({ setRoleModel: () => { throw new Error("server down"); } });
    env.host.state.roleModelHistory.copywriter = { previousModel: MODEL_B, canRevert: true };
    await env.press("role-undo-0");
    expect(env.host.state.roleModelHistory.copywriter).toEqual({ previousModel: MODEL_B, canRevert: true });
    expect(textOf(env.render(), "role-model-feedback-0")).toBe("server down");
    expect(byKey(env.render(), "role-undo-0")).toBeDefined();
  });

  it("shows a server warning inline after a successful save", async () => {
    const env = makeEnv({ setRoleModel: (input) => ({ ok: true, roleId: input.roleId, model: input.model, warning: "Project config overrides this" }) });
    env.server.roles = [{ id: "copywriter", model: MODEL_B }, { id: "art-director" }];
    await env.host.saveRoleModel("s1", "copywriter", MODEL_B);
    await settle();
    expect(byKey(env.render(), "role-model-feedback-0").props.color).toBe("status-warning");
  });

  it("keeps edits and history across a background refresh and clears them on session switch", async () => {
    const env = makeEnv();
    await env.press("role-edit-0");
    env.choose("role-model-select-0", MODEL_B);
    env.host.state.roleModelHistory["art-director"] = { previousModel: MODEL_B, canRevert: true };
    await env.host.refresh("s1", "", "", { silent: true, includeAssets: false });
    expect(byKey(env.render(), "role-model-select-0").props.value).toBe(MODEL_B);
    expect(env.host.state.roleModelHistory["art-director"]).toEqual({ previousModel: MODEL_B, canRevert: true });
    env.host.ensureSession("s2");
    expect(Object.keys(env.host.state.roleModelEditors)).toHaveLength(0);
    expect(Object.keys(env.host.state.roleModelHistory)).toHaveLength(0);
    expect(env.host.state.availableModels).toHaveLength(0);
  });
});

describe("exact one-step undo", () => {
  it("reverts the first override of a session-default role", async () => {
    const env = makeEnv();
    await env.press("role-edit-1");
    env.choose("role-model-select-1", MODEL_B);
    await env.press("role-save-1");
    expect(env.host.state.roleModelHistory["art-director"]).toEqual({ previousModel: "", canRevert: true });
    const undo = byKey(env.render(), "role-undo-1");
    expect(undo.props.help).toBe("Revert to Session default");
    await env.press("role-undo-1");
    expect(env.callsOf("setRoleModel")[1].input).toEqual({ sessionID: "s1", roleId: "art-director", revert: true });
    expect(textOf(env.render(), "role-model-1")).toBe("Session default");
    expect(env.host.state.roleModelHistory["art-director"]).toBeUndefined();
    expect(byKey(env.render(), "role-undo-1")).toBeUndefined();
  });

  it("offers undo for a #variant and when previous equals current", async () => {
    for (const previousModel of [MODEL_A + "#high", MODEL_B]) {
      const env = makeEnv({
        setRoleModel: (input) => ({ ok: true, roleId: input.roleId, model: MODEL_B, previousModel, canRevert: true })
      });
      env.server.roles = [{ id: "copywriter", model: MODEL_B }, { id: "art-director" }];
      await env.host.saveRoleModel("s1", "copywriter", MODEL_B);
      await settle();
      expect(env.host.state.roleModelHistory.copywriter).toEqual({ previousModel, canRevert: true });
      expect(byKey(env.render(), "role-undo-0").props.help).toBe("Revert to " + previousModel);
    }
  });

  it("trusts canRevert false over a differing previous model", async () => {
    const env = makeEnv({
      setRoleModel: (input) => ({ ok: true, roleId: input.roleId, model: input.model, previousModel: MODEL_A, canRevert: false })
    });
    await env.host.saveRoleModel("s1", "copywriter", MODEL_B);
    expect(env.host.state.roleModelHistory.copywriter).toBeUndefined();
  });
});

describe("prototype-named roles", () => {
  it("does not treat inherited object members as editor state", async () => {
    const env = makeEnv({ roles: [{ id: "constructor", model: MODEL_A }, { id: "toString" }] });
    const assertIdle = (tree: any) => {
      for (const index of [0, 1]) {
        expect(byKey(tree, "role-model-select-" + index)).toBeUndefined();
        expect(byKey(tree, "role-undo-" + index)).toBeUndefined();
        expect(byKey(tree, "role-model-feedback-" + index)).toBeUndefined();
        expect(byKey(tree, "role-edit-" + index).props.disabled).toBe(false);
      }
      expect(textOf(tree, "role-label-0")).toBe("constructor");
      expect(textOf(tree, "role-label-1")).toBe("toString");
      for (const node of findAll(tree, (n) => n.kind === "text")) expect(typeof node.props.text, node.props.key).toBe("string");
    };
    assertIdle(env.render());
    await env.press("role-edit-0");
    env.choose("role-model-select-0", MODEL_B);
    await env.press("role-save-0");
    expect(env.callsOf("setRoleModel")).toHaveLength(1);
    await env.press("role-undo-0");
    expect(env.callsOf("setRoleModel")[1].input).toEqual({ sessionID: "s1", roleId: "constructor", revert: true });
    assertIdle(env.render());
    await env.host.revertRoleModel("s1", "toString");
    expect(env.callsOf("setRoleModel")).toHaveLength(2);
  });
});

describe("display sanitization", () => {
  const hostile = "openai/gpt\u001b[31m-\u009b0mne\u0085xt\u202e\u2066" + "x".repeat(200);

  it("strips C1 and bidi characters from shown text but keeps raw option values", async () => {
    const env = makeEnv({
      roles: [{ id: "copywriter", model: hostile }],
      setRoleModel: () => ({ ok: false, roleId: "copywriter", error: "bad\u009b31m\u202egnp\u0085end" })
    });
    const clean = (value: string) => {
      expect(value).not.toMatch(/[\p{Cc}\p{Cf}]/u);
      expect(value.length).toBeLessThanOrEqual(160);
    };
    let tree = env.render();
    const shown = textOf(tree, "role-model-0");
    expect(shown.startsWith("openai/gpt-next")).toBe(true);
    expect(shown).toHaveLength(120);
    clean(shown);
    clean(byKey(tree, "role-model-0").props.help);

    await env.press("role-edit-0");
    tree = env.render();
    const option = byKey(tree, "role-model-select-0").props.options.find((entry: any) => entry.value === hostile);
    expect(option).toBeDefined();
    clean(option.label);
    env.choose("role-model-select-0", MODEL_B);
    await env.press("role-save-0");
    expect(textOf(env.render(), "role-model-feedback-0")).toBe("bad gnp end");

    env.host.state.roleModelEditors = Object.create(null);
    env.host.state.roleModelHistory.copywriter = { previousModel: hostile, canRevert: true };
    clean(byKey(env.render(), "role-undo-0").props.help);
  });
});

describe("model catalog freshness", () => {
  it("refreshes a list older than 60s in the background without emptying it", async () => {
    const pending = deferred();
    let calls = 0;
    const env = makeEnv({ listModels: () => (++calls === 1 ? { models: catalogOf(MODEL_A) } : pending.promise) });
    await env.press("role-edit-0");
    await env.press("role-cancel-0");
    env.clock.now += 60_000;
    await env.press("role-edit-0");
    await env.press("role-cancel-0");
    expect(env.callsOf("listModels")).toHaveLength(1);

    env.clock.now += 1;
    byKey(env.render(), "role-edit-0").props.onPress();
    await settle();
    expect(env.callsOf("listModels")).toHaveLength(2);
    expect(env.callsOf("listModels")[1].input).toMatchObject({ refresh: true });
    expect(optionValues(env.render(), "role-model-select-0")).toEqual([MODEL_A]);
    expect(byKey(env.render(), "role-models-loading-0")).toBeUndefined();

    pending.resolve({ models: catalogOf(MODEL_A, MODEL_B) });
    await settle();
    expect(optionValues(env.render(), "role-model-select-0")).toEqual([MODEL_A, MODEL_B]);
  });

  it("hints at a truncated catalog inside a clipped wrapper", async () => {
    const env = makeEnv({ listModels: () => ({ models: catalogOf(MODEL_A, MODEL_B), truncated: true, totalCount: 900 }) });
    await env.press("role-edit-0");
    const tree = env.render({ width: 320, isCompact: true });
    expect(byKey(tree, "role-models-truncated-0").props).toMatchObject({ text: "Showing 2 of 900 models", color: "text-weak", size: 11 });
    expect(byKey(tree, "role-models-truncated-0-box").props).toMatchObject({ minW: 0, clip: true });
    expect(env.host.state.modelsTotalCount).toBe(900);
  });

  it("shows no hint for a complete catalog", async () => {
    const env = makeEnv();
    await env.press("role-edit-0");
    expect(byKey(env.render(), "role-models-truncated-0")).toBeUndefined();
    expect(env.host.state.modelsTotalCount).toBe(2);
  });
});

describe("narrow sidebar and localization", () => {
  it("bounds every container and never puts model ids in badges or buttons", async () => {
    const env = makeEnv({
      roles: [{ id: "my-very-long-custom-role-identifier", model: MODEL_A, defaultEffort: "high", disabled: true }],
    });
    await env.press("role-edit-0");
    env.host.state.roleModelErrors["my-very-long-custom-role-identifier"] = { message: "Pinned", tone: "danger" };
    const card = byKey(env.render({ width: 340, isCompact: true }), "role-row-0");
    const containers = findAll(card, (node) => node.kind === "col" || node.kind === "row" || node.kind === "box");
    for (const node of containers) expect(node.props, node.props.key).toMatchObject({ minW: 0 });
    expect(card.props).toMatchObject({ w: "full", minW: 0, clip: true });
    expect(byKey(card, "role-id-0")).toBeUndefined();
    for (const node of findAll(card, (n) => n.props.truncate === true)) {
      expect(byKey(card, node.props.key + "-box")?.props).toMatchObject({ grow: expect.any(Number), minW: 0, clip: true });
    }
    for (const node of findAll(card, (n) => n.kind === "badge" || n.kind === "button")) {
      expect(String(node.props.text || "")).not.toContain("/");
    }
    for (const node of findAll(card, (n) => n.kind === "button")) {
      expect(node.props.label).toBeTruthy();
      expect(node.props.help).toBeTruthy();
    }
  });

  it("keeps EN and TR keys aligned without the forbidden Turkish root", () => {
    const en = JSON.parse(readFileSync(join(guiDir, "locales", "en.json"), "utf8"));
    const trText = readFileSync(join(guiDir, "locales", "tr.json"), "utf8");
    const tr = JSON.parse(trText);
    expect(Object.keys(en).sort()).toEqual(Object.keys(tr).sort());
    const source = readFileSync(join(guiDir, "modules", "team-role-editor.js"), "utf8")
      + readFileSync(join(guiDir, "shell", "role-model-actions.js"), "utf8");
    const used = [...new Set(source.match(/team\.roleModel\.[A-Za-z]+/g) || [])];
    expect(used.length).toBeGreaterThan(10);
    for (const key of used) {
      expect(en[key], key).toBeTruthy();
      expect(tr[key], key).toBeTruthy();
    }
    expect(trText.toLocaleLowerCase("tr")).not.toContain("yarat");
  });
});
