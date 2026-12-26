/** Explicit-only `studio-isolation` target: project policies that hide foreign skills and MCP servers. */
import { lstatSync, realpathSync } from "node:fs";
import { writeFileAtomicSync } from "./doctor/atomic-write.js";
import { failedAction } from "./doctor/doctor-apply-results.js";
import {
  findJsonProperty, insertJsonProperty, parseJsonc, prependJsonArrayItems, scanJsonObject, skipJsonTrivia,
} from "./doctor/doctor-jsonc.js";
import { isProjectConfigPathConfined, isWithinRoot } from "./doctor/doctor-opencode-paths.js";
import { pathApiFor } from "./doctor/doctor-path.js";
import { getEnvValue } from "./doctor/doctor-proc.js";
import type { DoctorApplyAction, DoctorDeps } from "./doctor/doctor-types.js";
import { STUDIO_MCP_PATTERNS, STUDIO_SKILL_PATTERNS } from "./studio-allowlist.js";

interface PolicyRule {
  action: "skill.use" | "mcp.use";
  resource: string;
  effect: "allow" | "deny";
}

// OpenCode policies are last-match-wins: deny everything first, then allow the studio ids.
const block = (action: PolicyRule["action"], patterns: readonly string[]): PolicyRule[] => [
  { action, resource: "*", effect: "deny" },
  ...patterns.map((resource): PolicyRule => ({ action, resource, effect: "allow" })),
];
const BLOCKS = [block("skill.use", STUDIO_SKILL_PATTERNS), block("mcp.use", STUDIO_MCP_PATTERNS)];

function canonical(candidate: string): string {
  try {
    return realpathSync(candidate);
  } catch {
    return candidate;
  }
}

function isSymlink(candidate: string): boolean {
  try {
    return lstatSync(candidate).isSymbolicLink();
  } catch {
    return false;
  }
}

function ioError(message: string): Error {
  return Object.assign(new Error(`config-io-error: ${message}`), { code: "config-io-error" });
}

/** The project config path, refusing anything that would isolate more than this project. */
function projectConfigPath(deps: DoctorDeps): string {
  const xdg = getEnvValue(deps.env, "XDG_CONFIG_HOME")?.trim();
  const api = pathApiFor(deps.platform, deps.workspaceDir, deps.homeDir, xdg);
  const directory = api.join(deps.workspaceDir, ".opencode");
  const path = api.join(directory, "opencode.json");
  if (isSymlink(directory) || isSymlink(path)) throw ioError(`refusing to write through a symlink: ${path}`);
  if (!isProjectConfigPathConfined(deps, path)) throw ioError(`refusing a path outside the workspace: ${path}`);
  const workspace = canonical(api.resolve(deps.workspaceDir));
  if (workspace === canonical(api.resolve(deps.homeDir))) {
    throw ioError("refusing the home directory; open a project folder first.");
  }
  const globalDirs = [xdg ? api.join(xdg, "opencode") : api.join(deps.homeDir, ".config", "opencode")];
  const appData = deps.platform === "win32" ? getEnvValue(deps.env, "APPDATA")?.trim() : undefined;
  if (appData) globalDirs.push(api.join(appData, "opencode"));
  if (globalDirs.some((dir) => isWithinRoot(api, canonical(api.resolve(dir)), workspace))) {
    throw ioError("refusing the global OpenCode config directory.");
  }
  return path;
}

/** Prepends the blocks not yet present, so existing user rules stay last and win. */
function addPolicies(input: string): { content: string; note: string } {
  const text = input.trim().length === 0 ? "{}\n" : input;
  const data = parseJsonc(text) as { policies?: unknown };
  if (typeof data !== "object" || data === null || Array.isArray(data)) {
    throw new Error("OpenCode config must be a JSON object.");
  }
  if (data.policies !== undefined && !Array.isArray(data.policies)) {
    throw new Error('"policies" is not an array.');
  }
  const existing = (data.policies ?? []) as Array<Partial<PolicyRule> | null>;
  const has = (rule: PolicyRule): boolean => existing.some((item) =>
    item?.action === rule.action && item.resource === rule.resource && item.effect === rule.effect);
  // A block whose "*" deny already exists is left as the user has it.
  const added = BLOCKS.filter(([deny]) => !has(deny!)).flat();
  const skipped = BLOCKS.filter(([deny]) => has(deny!)).flat().filter((rule) => !has(rule));
  const note = skipped.length > 0
    ? ` Existing deny rules were kept; not allowed there: ${skipped.map((rule) => `${rule.action} ${rule.resource}`).join(", ")}.`
    : "";
  if (added.length === 0) return { content: input, note };
  const root = scanJsonObject(text, skipJsonTrivia(text, 0));
  const prop = findJsonProperty(root, "policies");
  return {
    content: prop ? prependJsonArrayItems(text, prop, added, []) : insertJsonProperty(text, root, "policies", added),
    note,
  };
}

export async function applyStudioIsolation(deps: DoctorDeps): Promise<DoctorApplyAction> {
  const target = "studio-isolation" as const;
  try {
    const path = projectConfigPath(deps);
    const current = deps.existsSync(path) ? deps.readText(path) : "";
    if (current === undefined) throw ioError(`file exists but could not be read: ${path}`);
    const { content, note } = addPolicies(current);
    if (content === current) {
      return { target, status: "already_ok", message: `Studio isolation is already configured in ${path}.${note}` };
    }
    parseJsonc(content);
    writeFileAtomicSync(path, content);
    return {
      target,
      status: "fixed",
      message: `Added studio isolation policies to ${path}; reload OpenCode to apply them.${note}`,
    };
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    const code = (error as { code?: unknown }).code === "config-io-error" ? "config-io-error" : "config-invalid";
    return failedAction(target, `Unable to configure studio isolation: ${message}`, code);
  }
}
