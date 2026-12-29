import { describe, expect, it } from "vitest";
import { createResearchAccessGuard } from "../src/research-access-guard.js";

describe("unconfigured websearch pre-call guard", () => {
  const setup = (unconfigured: boolean, gui = { attached: false }) => createResearchAccessGuard({
    isWebSearchUnconfigured: () => unconfigured, isGuiAttached: () => gui.attached,
  });
  const context = () => ({
    sessionID: "root", tools: { websearch: {}, web_search: {}, webfetch: {}, read: {} },
    system: [] as Array<{ type: "text"; text: string }>,
  });

  it("hides websearch, adds one hint and refuses the call before the host runs it", () => {
    const guard = setup(true);
    const event = context();
    guard.shapeContext(event);
    guard.shapeContext(event);
    expect(Object.keys(event.tools)).toEqual(["webfetch", "read"]);
    expect(event.system.map((part) => part.text)).toEqual([expect.stringMatching(/^\[Research access\] /)]);
    expect(() => guard.checkBefore({ tool: "websearch", sessionID: "root" })).toThrow(/no configured provider/);
    expect(() => guard.checkBefore({ tool: "webfetch", sessionID: "root" })).not.toThrow();
  });

  it("stands down when a GUI attaches, but keeps a denied session blocked", () => {
    const gui = { attached: false };
    const guard = setup(true, gui);
    gui.attached = true;
    const event = context();
    guard.shapeContext(event);
    expect(event).toEqual(context());
    expect(() => guard.checkBefore({ tool: "websearch", sessionID: "root" })).not.toThrow();
    guard.recordAfter({ tool: "websearch", sessionID: "root", status: "error", error: "Request was cancelled" });
    expect(() => guard.checkBefore({ tool: "websearch", sessionID: "root" })).toThrow(/cancelled or denied/);
  });

  it("does nothing with a configured provider", () => {
    const guard = setup(false);
    const event = context();
    guard.shapeContext(event);
    expect(event).toEqual(context());
    expect(() => guard.checkBefore({ tool: "websearch", sessionID: "root" })).not.toThrow();
  });
});
