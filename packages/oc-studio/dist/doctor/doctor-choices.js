/** Choice groups offered after a doctor run. Ids and labels are static; probe text never enters them. */
import { DOCTOR_ALL_TARGETS, DOCTOR_OPTIONAL_TARGETS, doctorTargetTitle } from "./doctor-types.js";
/** These have their own group or are never offered unprompted. */
const SEPARATE = ["oc-studio-models", "studio-isolation", "repo-update"];
const option = (id, label) => ({ id, label });
function installGroup(report) {
    const recommended = new Set(report.languagePlan?.recommendedTargets ?? []);
    const offered = (item, target) => {
        if (!item.fixable || SEPARATE.includes(target))
            return false;
        if (DOCTOR_OPTIONAL_TARGETS.includes(target))
            return recommended.has(target);
        return item.status !== "ok" && item.status !== "skipped";
    };
    const targets = [...new Set(report.items.flatMap((item) => item.target && offered(item, item.target) ? [item.target] : []))];
    if (targets.length === 0)
        return undefined;
    return {
        id: "installs",
        title: "Install or fix",
        multiple: true,
        options: [
            ...(targets.some((target) => DOCTOR_ALL_TARGETS.includes(target))
                ? [option("all", "All actionable targets")]
                : []),
            ...targets.map((target) => option(target, doctorTargetTitle(target))),
        ],
    };
}
export function buildDoctorChoices(report) {
    const groups = [];
    const installs = installGroup(report);
    if (installs)
        groups.push(installs);
    if (report.languagePlan?.configured === false) {
        groups.push({
            id: "languages",
            title: "Production languages",
            multiple: true,
            options: [
                option("tr", "Turkish"), option("en", "English"), option("de", "German"),
                option("other", "Another language (by name)"), option("undecided", "Not sure yet"),
            ],
        });
    }
    const isolation = report.items.find((item) => item.target === "studio-isolation");
    if (isolation?.status === "outdated") {
        groups.push({
            id: "isolation",
            title: doctorTargetTitle("studio-isolation"),
            multiple: false,
            options: [option("studio-isolation", "Refresh isolation policies"), option("keep", "Keep as is")],
        });
    }
    const models = report.items.find((item) => item.target === "oc-studio-models");
    if (models && (models.fixable || models.replaceable)) {
        groups.push({
            id: "models",
            title: doctorTargetTitle("oc-studio-models"),
            multiple: false,
            options: [
                option("keep", "Keep current models"),
                ...(models.fixable ? [option("fill", "Fill unconfigured roles only")] : []),
                option("replace", `Replace with the current preset (overwriteModels: true${models.replaceScope ? `, scope: "${models.replaceScope}"` : ""})`),
            ],
        });
    }
    return groups;
}
//# sourceMappingURL=doctor-choices.js.map