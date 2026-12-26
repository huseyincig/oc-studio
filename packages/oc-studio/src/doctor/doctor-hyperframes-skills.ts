/** Probes the OpenCode/agents skill roots for the upstream HyperFrames skills. */
import { realpathSync, statSync } from "node:fs";
import type { posix, win32 as win32Path } from "node:path";
import { win32 } from "node:path";
import { HYPERFRAMES_CORE_SKILLS } from "../studio-allowlist.js";
import { pathApiFor } from "./doctor-path.js";
import { missingItem } from "./doctor-probe-helper.js";
import { getEnvValue } from "./doctor-proc.js";
import { doctorTargetTitle } from "./doctor-types.js";
import type { DoctorDeps, DoctorItem } from "./doctor-types.js";
import { installSpec } from "./upstream-manifest.js";

/** Core skills always refreshed by `hyperframes skills update`. */
const HYPERFRAMES_REQUIRED_CORE_SKILLS = [
  "hyperframes",
  "hyperframes-cli",
  "hyperframes-registry",
  "media-use",
] as const;
const HYPERFRAMES_CORE_SET = new Set<string>(
  HYPERFRAMES_CORE_SKILLS.map((name) => name.toLowerCase()),
);

type HyperframesPathApi = typeof posix | typeof win32Path;

function hyperframesSkillRootCandidates(deps: DoctorDeps): {
  api: HyperframesPathApi;
  roots: string[];
} {
  const xdg = getEnvValue(deps.env, "XDG_CONFIG_HOME")?.trim();
  const api = pathApiFor(deps.platform, deps.workspaceDir, deps.homeDir, xdg);
  const appData = deps.platform === "win32" ? getEnvValue(deps.env, "APPDATA")?.trim() : undefined;
  const raw = [
    api.join(deps.workspaceDir, ".opencode", "skills"),
    api.join(deps.homeDir, ".config", "opencode", "skills"),
    ...(xdg ? [api.join(xdg, "opencode", "skills")] : []),
    ...(appData ? [api.join(appData, "opencode", "skills")] : []),
    api.join(deps.homeDir, ".agents", "skills"),
  ];
  const seen = new Set<string>();
  const roots: string[] = [];
  for (const root of raw) {
    const key = deps.platform === "win32" || api === win32 ? root.toLowerCase() : root;
    if (seen.has(key)) continue;
    seen.add(key);
    roots.push(root);
  }
  return { api, roots };
}

/** Returns deduplicated OpenCode/agents skill root directories inspected for HyperFrames skills. */
export function hyperframesSkillRoots(deps: DoctorDeps): string[] {
  return hyperframesSkillRootCandidates(deps).roots;
}

/** Existing skill roots, following symlinks (dotfile managers) since the probe only reads. */
function readableHyperframesSkillRoots(deps: DoctorDeps): { api: HyperframesPathApi; roots: string[] } {
  const { api, roots } = hyperframesSkillRootCandidates(deps);
  const seen = new Set<string>();
  return {
    api,
    roots: roots.filter((root) => {
      try {
        const real = realpathSync(root);
        if (seen.has(real) || !statSync(real).isDirectory()) return false;
        seen.add(real);
        return true;
      } catch {
        return false;
      }
    }),
  };
}

/** Scans OpenCode and agents skill roots for installed upstream HyperFrames core skills (never deletes upstream skills). */
export async function probeHyperframesSkills(deps: DoctorDeps): Promise<DoctorItem> {
  const matches: string[] = [];
  const foundCore = new Set<string>();
  const { api: rootApi, roots } = readableHyperframesSkillRoots(deps);
  for (const root of roots) {
    let entries: string[];
    try {
      entries = deps.readDir(root);
    } catch {
      continue;
    }
    for (const entry of entries) {
      const lower = entry.toLowerCase();
      if (!HYPERFRAMES_CORE_SET.has(lower)) continue;
      matches.push(rootApi.join(root, entry));
      const canonical = HYPERFRAMES_CORE_SKILLS.find((name) => name.toLowerCase() === lower);
      if (canonical) foundCore.add(canonical);
    }
  }
  const missingCore = HYPERFRAMES_REQUIRED_CORE_SKILLS.filter((name) => !foundCore.has(name));
  if (foundCore.size === 0) {
    return missingItem(
      "hyperframes-skills",
      "hyperframes-skills",
      doctorTargetTitle("hyperframes-skills"),
      `HyperFrames upstream skills were not found in OpenCode or agents skill directories. Missing core skills: ${missingCore.join(", ")}.`,
      `Run npx --yes ${installSpec("hyperframes")} skills update with oc_doctor_apply (targets: ["hyperframes-skills"]) to install: ${missingCore.join(", ")}.`,
    );
  }
  if (missingCore.length > 0) {
    return {
      id: "hyperframes-skills",
      target: "hyperframes-skills",
      title: doctorTargetTitle("hyperframes-skills"),
      status: "warning",
      fixable: true,
      summary: `HyperFrames core skills incomplete: found ${[...foundCore].join(", ")}; missing ${missingCore.join(", ")}.`,
      detail: matches.join("; "),
      path: matches[0]!,
      hint: `Run npx --yes ${installSpec("hyperframes")} skills update with oc_doctor_apply (targets: ["hyperframes-skills"]) to restore missing core skills: ${missingCore.join(", ")}.`,
    };
  }
  return {
    id: "hyperframes-skills",
    target: "hyperframes-skills",
    title: doctorTargetTitle("hyperframes-skills"),
    status: "ok",
    fixable: false,
    summary: `HyperFrames skills found (${matches.length} path${matches.length === 1 ? "" : "s"}).`,
    path: matches[0]!,
    detail: matches.join("; "),
  };
}
