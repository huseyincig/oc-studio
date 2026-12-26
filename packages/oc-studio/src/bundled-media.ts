/** Registers the bundled MCP servers and every bundled skill from memory. */
import { registerBundledMcps } from "./bundled-mcps.js";
import type { McpEditorLike } from "./bundled-mcps.js";
import { loadAllBundledSkills, registerBundledSkills } from "./skills.js";
import type { SkillEditorLike } from "./skills.js";

interface Registration {
  dispose: () => Promise<void> | void;
}

/** Structural view of the host domains used here; editors use branded ids upstream. */
export interface BundledMediaHostLike {
  mcp?: { transform?: (callback: (editor: unknown) => void) => Promise<Registration> };
  skill: { transform: (callback: (editor: unknown) => void) => Promise<Registration> };
}

export async function registerBundledMedia(
  ctx: BundledMediaHostLike,
  packageRoot: string,
  handles: Registration[],
): Promise<void> {
  if (typeof ctx.mcp?.transform === "function") {
    handles.push(await ctx.mcp.transform((editor) => registerBundledMcps(editor as McpEditorLike, packageRoot)));
  }
  const skills = loadAllBundledSkills(packageRoot);
  handles.push(await ctx.skill.transform((editor) => { registerBundledSkills(editor as SkillEditorLike, skills); }));
}
