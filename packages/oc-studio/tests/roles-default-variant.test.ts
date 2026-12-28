import { describe, expect, it } from "vitest";
import { createDefaultConfig } from "../src/config.js";
import type { OcStudioConfig } from "../src/config.js";
import { EffortStateManager } from "../src/effort-state.js";
import { registerModelFallbackHooks } from "../src/model-fallback-hooks.js";
import { ModelCooldownStore } from "../src/model-fallback.js";
import { registerRoles } from "../src/roles.js";
import type { AgentInfoLike } from "../src/roles.js";

function directorModel(change: (config: OcStudioConfig) => void): AgentInfoLike["model"] {
  const config = createDefaultConfig();
  Object.assign(config.roles["creative-director"]!, {
    model: "p/m", defaultEffort: "balanced", variantsByEffort: { low: "low", balanced: "high", deep: "xhigh" },
  });
  change(config);
  const agents = new Map<string, AgentInfoLike>();
  registerRoles({
    get: (id) => agents.get(id),
    update: (id, update) => {
      const agent = agents.get(id) ?? {};
      update(agent);
      agents.set(id, agent);
    },
  }, config, {});
  return agents.get("creative-director")?.model;
}

const director = (config: OcStudioConfig) => config.roles["creative-director"]!;

describe("registerRoles default variant", () => {
  it("uses the variant mapped to the role's default tier", () => {
    expect(directorModel(() => undefined)).toEqual({ providerID: "p", id: "m", variant: "high" });
  });

  it("falls back to the global default tier, then balanced", () => {
    expect(directorModel((config) => {
      director(config).defaultEffort = "auto";
      config.global.defaultEffort = "deep";
    })).toMatchObject({ variant: "xhigh" });
    expect(directorModel((config) => {
      director(config).defaultEffort = "auto";
      config.global.defaultEffort = "auto";
    })).toMatchObject({ variant: "high" });
  });

  it("keeps an explicit variant and omits an unmapped or reserved one", () => {
    expect(directorModel((config) => { director(config).model = "p/m#low"; })).toMatchObject({ variant: "low" });
    for (const variantsByEffort of [undefined, { deep: "max" }, { balanced: "persistent" }]) {
      expect(directorModel((config) => { director(config).variantsByEffort = variantsByEffort; }))
        .toEqual({ providerID: "p", id: "m" });
    }
  });
});

describe("a registered variant the model does not offer", () => {
  async function resolveVariant(variant: string, offered: string[]): Promise<string | undefined> {
    const config = createDefaultConfig();
    Object.assign(director(config), {
      model: "p/m", defaultEffort: "balanced", variantsByEffort: { balanced: "bogus" },
    });
    type Event = { sessionID: string; agent: string; kind: string; model: Record<string, string | undefined> };
    let resolve!: (event: Event) => Promise<void>;
    await registerModelFallbackHooks(
      {
        hook: async (name: string, callback: unknown) => {
          if (name === "experimental.model.resolve") resolve = callback as typeof resolve;
          return { dispose: () => undefined };
        },
      } as never,
      {
        getConfig: () => config,
        effortState: new EffortStateManager(),
        cooldowns: new ModelCooldownStore(),
        getModelCatalog: async () => [{ providerID: "p", id: "m", variants: offered.map((id) => ({ id })) }],
      },
      [],
    );
    const event = { sessionID: "s1", agent: "creative-director", kind: "primary", model: { providerID: "p", id: "m", variant } };
    await resolve(event);
    return event.model.variant;
  }

  it("is replaced by one the catalog offers, or dropped", async () => {
    expect(await resolveVariant("bogus", ["low", "medium", "high"])).toBe("medium");
    expect(await resolveVariant("bogus", ["turbo"])).toBeUndefined();
    expect(await resolveVariant("bogus", [])).toBeUndefined();
  });

  it("leaves an offered variant and the host default alone", async () => {
    expect(await resolveVariant("high", ["low", "medium", "high"])).toBe("high");
    expect(await resolveVariant("default", ["low", "medium"])).toBe("default");
  });
});
