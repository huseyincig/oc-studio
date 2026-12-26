/** Explicit-only `studio-isolation` target: project policies that hide foreign skills and MCP servers. */
import { lstatSync, realpathSync } from "node:fs";
import { writeFileAtomicSync } from "./doctor/atomic-write.js";
import { failedAction } from "./doctor/doctor-apply-results.js";
import {
  findJsonProperty, insertJsonArrayItemsAfter, insertJsonProperty, parseJsonc, prependJsonArrayItems,
  scanJsonObject, skipJsonTrivia,
} from "./doctor/doctor-jsonc.js";
import { isProjectConfigPathConfined, isWithinRoot } from "./doctor/doctor-opencode-paths.js";
import { pathApiFor } from "./doctor/doctor-path.js";
import { getEnvValue } from "./doctor/doctor-proc.js";
import { doctorTargetTitle } from "./doctor/doctor-types.js";
import type { DoctorApplyAction, DoctorDeps, DoctorItem, DoctorScope } from "./doctor/doctor-types.js";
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

type ExistingRules = Array<Partial<PolicyRule> | null>;

function readPolicies(text: string): ExistingRules {
  const data = parseJsonc(text) as { policies?: unknown };
  if (typeof data !== "object" || data === null || Array.isArray(data)) {
    throw new Error("OpenCode config must be a JSON object.");
  }
  if (data.policies !== undefined && !Array.isArray(data.policies)) {
    throw new Error('"policies" is not an array.');
  }
  return (data.policies ?? []) as ExistingRules;
}

const matches = (item: ExistingRules[number] | undefined, rule: PolicyRule): boolean =>
  item?.action === rule.action && item.resource === rule.resource && item.effect === rule.effect;

/** Position of the `oc-*` allow in a block this target wrote (`*` deny right before it), or -1. */
function managedAllowIndex(existing: ExistingRules, [deny, allow]: PolicyRule[]): number {
  const index = existing.findIndex((item, at) => matches(item, deny!) && matches(existing[at + 1], allow!));
  return index < 0 ? -1 : index + 1;
}

/** Allows with no rule at all; a user's own deny for a pattern counts as a decision. */
function unruled(existing: ExistingRules, rules: PolicyRule[]): PolicyRule[] {
  return rules.slice(1).filter((rule) =>
    !existing.some((item) => item?.action === rule.action && item.resource === rule.resource));
}

/**
 * Refreshes managed blocks in place and prepends absent ones, so later user rules still win.
 * A `*` deny the user wrote by hand is left alone.
 */
function addPolicies(input: string): { content: string; note: string } {
  let text = input.trim().length === 0 ? "{}\n" : input;
  const existing = readPolicies(text);
  const policiesProp = () => findJsonProperty(scanJsonObject(text, skipJsonTrivia(text, 0)), "policies");
  const absent: PolicyRule[] = [];
  const skipped: PolicyRule[] = [];
  let changed = false;
  for (const rules of BLOCKS) {
    const allowAt = managedAllowIndex(readPolicies(text), rules);
    if (allowAt >= 0) {
      const missing = unruled(existing, rules);
      if (missing.length === 0) continue;
      text = insertJsonArrayItemsAfter(text, policiesProp()!, allowAt, missing);
      changed = true;
    } else if (existing.some((item) => matches(item, rules[0]!))) {
      skipped.push(...rules.filter((rule) => !existing.some((item) => matches(item, rule))));
    } else {
      absent.push(...rules);
    }
  }
  const note = skipped.length > 0
    ? ` Existing deny rules were kept; not allowed there: ${skipped.map((rule) => `${rule.action} ${rule.resource}`).join(", ")}.`
    : "";
  if (absent.length > 0) {
    const prop = policiesProp();
    text = prop
      ? prependJsonArrayItems(text, prop, absent, [])
      : insertJsonProperty(text, scanJsonObject(text, skipJsonTrivia(text, 0)), "policies", absent);
    changed = true;
  }
  return { content: changed ? text : input, note };
}

/** Reports whether an isolation block written by an older version lacks current allows. */
export function probeStudioIsolation(deps: DoctorDeps, scope: DoctorScope = "all"): DoctorItem | undefined {
  if (scope === "global") return undefined;
  let path: string;
  let existing: ExistingRules;
  try {
    path = projectConfigPath(deps);
    const text = deps.existsSync(path) ? deps.readText(path) : undefined;
    if (!text) return undefined;
    existing = readPolicies(text);
  } catch {
    // Unconfined or unreadable configs are reported by the OpenCode config probe.
    return undefined;
  }
  if (!BLOCKS.some((rules) => managedAllowIndex(existing, rules) >= 0)) return undefined;
  const missing = BLOCKS
    .filter((rules) => managedAllowIndex(existing, rules) >= 0 || !existing.some((item) => matches(item, rules[0]!)))
    .flatMap((rules) => unruled(existing, rules));
  const base = {
    id: "studio-isolation",
    target: "studio-isolation" as const,
    title: doctorTargetTitle("studio-isolation"),
    path,
  };
  if (missing.length === 0) {
    return { ...base, status: "ok", fixable: false, summary: "Studio isolation policies are up to date." };
  }
  const names = missing.map((rule) => `${rule.action} ${rule.resource}`).join(", ");
  return {
    ...base,
    status: "outdated",
    fixable: true,
    summary: `Studio isolation is missing allows: ${names}.`,
    hint: 'Refresh with oc_doctor_apply (targets: ["studio-isolation"], confirm: true); your own later rules still win.',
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
      message: `Updated studio isolation policies in ${path}; reload OpenCode to apply them.${note}`,
    };
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    const code = (error as { code?: unknown }).code === "config-io-error" ? "config-io-error" : "config-invalid";
    return failedAction(target, `Unable to configure studio isolation: ${message}`, code);
  }
}
