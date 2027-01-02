/** Probes the OpenCode/agents skill roots for the upstream HyperFrames skills. */
import { HYPERFRAMES_CORE_SKILLS } from "../studio-allowlist.js";
import { missingItem } from "./doctor-probe-helper.js";
import { doctorTargetTitle } from "./doctor-types.js";
import { installSpec } from "./upstream-manifest.js";
import { brokenSkillSummary, scanSkillRoots, upstreamSkillRoots, WORKSPACE_OVERRIDE_NOTE } from "./upstream-skill-readiness.js";
/** Installed by `hyperframes skills update slideshow` (core set plus slideshow); Pro skills are never required. */
const HYPERFRAMES_REQUIRED_CORE_SKILLS = [
    "hyperframes",
    "hyperframes-cli",
    "hyperframes-registry",
    "media-use",
    "slideshow",
];
const REQUIRED_SET = new Set(HYPERFRAMES_REQUIRED_CORE_SKILLS);
/** Returns deduplicated OpenCode/agents skill root directories inspected for HyperFrames skills. */
export function hyperframesSkillRoots(deps) {
    return upstreamSkillRoots(deps);
}
/** Scans OpenCode and agents skill roots for installed upstream HyperFrames core skills (never deletes upstream skills). */
export async function probeHyperframesSkills(deps) {
    const copies = scanSkillRoots(deps, HYPERFRAMES_CORE_SKILLS);
    const found = new Set(copies.map((copy) => copy.name));
    const missingCore = HYPERFRAMES_REQUIRED_CORE_SKILLS.filter((name) => !found.has(name));
    const broken = copies.find((copy) => REQUIRED_SET.has(copy.name) && copy.brokenPath);
    const update = `Run npx --yes ${installSpec("hyperframes")} skills update slideshow with oc_doctor_apply (targets: ["hyperframes-skills"])`;
    const base = {
        id: "hyperframes-skills",
        target: "hyperframes-skills",
        title: doctorTargetTitle("hyperframes-skills"),
    };
    if (copies.length === 0) {
        return missingItem(base.id, base.target, base.title, `HyperFrames upstream skills were not found in OpenCode or agents skill directories. Missing core skills: ${missingCore.join(", ")}.`, `${update} to install: ${missingCore.join(", ")}.`);
    }
    const detail = copies.map((copy) => copy.dir).join("; ");
    if (missingCore.length > 0 || broken) {
        const problems = [
            ...(missingCore.length > 0
                ? [`HyperFrames core skills incomplete: found ${[...found].join(", ")}; missing ${missingCore.join(", ")}.`]
                : []),
            ...(broken ? [`HyperFrames skill ${broken.name} is broken: ${brokenSkillSummary(broken.brokenPath)}`] : []),
        ];
        return {
            ...base,
            status: "warning",
            fixable: true,
            summary: problems.join(" "),
            detail,
            path: broken?.dir ?? copies[0].dir,
            hint: missingCore.length > 0
                ? `${update} to restore missing core skills: ${missingCore.join(", ")}.`
                : `${update}. ${WORKSPACE_OVERRIDE_NOTE}`,
        };
    }
    const core = copies.find((copy) => copy.name === "hyperframes");
    return {
        ...base,
        status: "ok",
        fixable: false,
        summary: `HyperFrames skills found (${copies.length} path${copies.length === 1 ? "" : "s"}).`,
        path: core.dir,
        detail,
    };
}
//# sourceMappingURL=doctor-hyperframes-skills.js.map