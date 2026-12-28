/** Choice groups offered after a doctor run. Ids and labels are static; probe text never enters them. */
import { DOCTOR_ALL_TARGETS, DOCTOR_OPTIONAL_TARGETS, doctorTargetTitle } from "./doctor-types.js";
import type { DoctorItem, DoctorReport, DoctorTargetId } from "./doctor-types.js";

export interface DoctorChoiceOption {
  id: string;
  label: string;
}

export interface DoctorChoiceGroup {
  id: "installs" | "languages" | "isolation" | "models";
  title: string;
  multiple: boolean;
  options: DoctorChoiceOption[];
}

/** These have their own group or are never offered unprompted. */
const SEPARATE: readonly DoctorTargetId[] = ["oc-studio-models", "studio-isolation", "repo-update"];

const option = (id: string, label: string): DoctorChoiceOption => ({ id, label });

function installGroup(report: DoctorReport): DoctorChoiceGroup | undefined {
  const offered = (item: DoctorItem, target: DoctorTargetId): boolean => {
    if (!item.fixable || SEPARATE.includes(target)) return false;
    if (DOCTOR_OPTIONAL_TARGETS.includes(target)) return true;
    return item.status !== "ok" && item.status !== "skipped";
  };
  const targets = [...new Set(report.items.flatMap((item) =>
    item.target && offered(item, item.target) ? [item.target] : []))];
  if (targets.length === 0) return undefined;
  const extended = DOCTOR_OPTIONAL_TARGETS.filter((target) => targets.includes(target));
  return {
    id: "installs",
    title: "Install or fix",
    multiple: true,
    options: [
      ...(targets.some((target) => DOCTOR_ALL_TARGETS.includes(target))
        ? [option("all", "Standard bundle (core apps, multilingual Edge TTS, Whisper, HyperFrames, MakeMyClip)")]
        : []),
      ...(extended.length > 0
        ? [option("extended", `Extended bundle (all remaining optional/TR tools: ${extended.join(", ")})`)]
        : []),
      ...targets.map((target) => option(target, doctorTargetTitle(target))),
    ],
  };
}

export function buildDoctorChoices(report: DoctorReport): DoctorChoiceGroup[] {
  const groups: DoctorChoiceGroup[] = [];
  const installs = installGroup(report);
  if (installs) groups.push(installs);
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
        option("replace", `Replace with the current preset (overwriteModels: true${
          models.replaceScope ? `, scope: "${models.replaceScope}"` : ""
        })`),
      ],
    });
  }
  return groups;
}

/** The instruction and groups shared by `oc_doctor` and `/oc-doctor`; empty when there is nothing to choose. */
export function formatDoctorChoiceLines(report: DoctorReport): string[] {
  const groups = buildDoctorChoices(report);
  if (groups.length === 0) return [];
  return [
    "choices: you MUST invoke the native question tool for these groups (multiple: true checkboxes where marked); only if the native question tool is unavailable, use one numbered text list. Preselect nothing, and make no apply call if dismissed or nothing is selected.",
    ...groups.map((group) =>
      `- ${group.id}${group.multiple ? " (multiple: true)" : ""}: ${group.options.map((entry) => `${entry.id} = ${entry.label}`).join("; ")}`),
  ];
}
