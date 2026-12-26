/** Read-only check for `opencode-lazy-skill-engine` settings that hide or auto-bind over the studio skills. */
import { parseJsonc } from "./doctor-jsonc.js";
import { isProjectConfigPathConfined, opencodeConfigCandidates } from "./doctor-opencode-paths.js";
import { pathApiFor } from "./doctor-path.js";
import type { DoctorDeps, DoctorItem, DoctorReport, DoctorScope } from "./doctor-types.js";

const ENGINE = "opencode-lazy-skill-engine";
const MAX_CONFIG_BYTES = 1024 * 1024;
const ENGINE_REF = new RegExp(`(?:^|/)${ENGINE}(?:@[^/]*)?/*$`);

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** Config files in ascending precedence: global first, then the project. */
function configPaths(deps: DoctorDeps, scope: DoctorScope): string[] {
  const { project, global } = opencodeConfigCandidates(deps, scope);
  const api = pathApiFor(deps.platform, deps.workspaceDir);
  const root = scope === "global" ? [] : ["opencode.json", "opencode.jsonc"]
    .map((name) => api.join(deps.workspaceDir, name))
    .filter((path) => isProjectConfigPathConfined(deps, path));
  return [...global, ...root, ...project];
}

/** Merged engine options; undefined when the engine is not configured. */
function engineOptions(deps: DoctorDeps, scope: DoctorScope): Record<string, unknown> | undefined {
  let options: Record<string, unknown> | undefined;
  for (const path of configPaths(deps, scope)) {
    let data: unknown;
    try {
      const text = deps.existsSync(path) ? deps.readText(path) : undefined;
      data = text && Buffer.byteLength(text, "utf8") <= MAX_CONFIG_BYTES ? parseJsonc(text) : undefined;
    } catch {
      // Broken configs are reported by the OpenCode config probe.
      continue;
    }
    if (!isRecord(data)) continue;
    for (const entry of [data.plugins, data.plugin].flatMap((value) => (Array.isArray(value) ? value : []))) {
      if (typeof entry === "string" && entry.startsWith("-") && ENGINE_REF.test(entry.slice(1))) {
        options = undefined;
        continue;
      }
      const [ref, given] = Array.isArray(entry)
        ? entry
        : isRecord(entry) ? [entry.package, entry.options] : [entry, undefined];
      if (typeof ref !== "string" || !ENGINE_REF.test(ref)) continue;
      options = { ...options, ...(isRecord(given) ? given : {}) };
    }
  }
  return options;
}

export function probeSkillEngineCoexistence(deps: DoctorDeps, scope: DoctorScope = "all"): DoctorItem {
  const base = { id: "skill-engine-coexistence", title: "Skill engine coexistence", fixable: false };
  const options = engineOptions(deps, scope);
  const conflicts = !options || options.coexistence === "respect" ? [] : [
    ...(options.nativeCatalog === "hide" ? ['nativeCatalog: "hide"'] : []),
    ...(options.autoBind === "on" ? ['autoBind: "on"'] : []),
  ];
  if (conflicts.length === 0) {
    return {
      ...base,
      status: "ok",
      summary: options
        ? `${ENGINE} settings do not conflict with the oc-studio skills.`
        : `${ENGINE} is not configured; nothing to check.`,
    };
  }
  return {
    ...base,
    status: "warning",
    summary: `${ENGINE} ${conflicts.join(" and ")} can override the oc-studio skills and skillScope.`,
    hint: 'Set nativeCatalog: "preserve" with coexistence: "respect", or autoBind: "off". Your config is not changed automatically.',
  };
}

/** Adds the advisory to a full report without affecting `ok` or any apply target. */
export function withSkillEngineCoexistence(deps: DoctorDeps, report: DoctorReport): DoctorReport {
  if (report.section === "hardware") return report;
  const item = probeSkillEngineCoexistence(deps, report.scope);
  if (item.status === "ok") return report;
  return {
    ...report,
    items: [...report.items, item],
    warnings: [...report.warnings, `${item.title}: ${item.summary}`],
  };
}
