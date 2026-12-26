/** Registers the bundled MCP servers and every bundled skill from memory. */
import { registerBundledMcps } from "./bundled-mcps.js";
import { loadAllBundledSkills, registerBundledSkills } from "./skills.js";
export async function registerBundledMedia(ctx, packageRoot, handles) {
    if (typeof ctx.mcp?.transform === "function") {
        handles.push(await ctx.mcp.transform((editor) => registerBundledMcps(editor, packageRoot)));
    }
    const skills = loadAllBundledSkills(packageRoot);
    handles.push(await ctx.skill.transform((editor) => { registerBundledSkills(editor, skills); }));
}
//# sourceMappingURL=bundled-media.js.map