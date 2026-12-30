/**
 * What happens after a doctor run: environment findings are applied directly, and the role model
 * preset is the only question. Ids and labels are static; probe text never enters them.
 */
import { DOCTOR_ALL_TARGETS, doctorTargetTitle } from "./doctor-types.js";
import type { DoctorItem, DoctorReport, DoctorTargetId } from "./doctor-types.js";

export interface DoctorChoiceOption {
  id: string;
  label: string;
}

export interface DoctorChoiceGroup {
  id: "models";
  title: string;
  multiple: boolean;
  options: DoctorChoiceOption[];
}

/** These change the user's role models or the checkout, so they are never applied unprompted. */
const SEPARATE: readonly DoctorTargetId[] = ["oc-studio-models", "repo-update"];

/** Every missing, outdated or broken tool that `oc_doctor_apply` can act on. */
export function autoFixableDoctorTargets(report: DoctorReport): DoctorTargetId[] {
  const applies = (item: DoctorItem, target: DoctorTargetId): boolean => {
    if (!item.fixable || SEPARATE.includes(target)) return false;
    // Isolation is opt-in: only refresh a block the project already has.
    if (target === "studio-isolation") return item.status === "outdated";
    return item.status !== "ok" && item.status !== "skipped";
  };
  return [...new Set(report.items.flatMap((item) =>
    item.target && applies(item, item.target) ? [item.target] : []))];
}

const modelsItem = (report: DoctorReport): DoctorItem | undefined =>
  report.items.find((item) => item.target === "oc-studio-models" && (item.fixable || item.replaceable));

export function buildDoctorChoices(report: DoctorReport): DoctorChoiceGroup[] {
  const models = modelsItem(report);
  if (!models) return [];
  const effect = models.replaceable ? "replaces your current role models and variants" : "fills unconfigured roles";
  return [{
    id: "models",
    title: doctorTargetTitle("oc-studio-models"),
    multiple: false,
    options: [
      { id: "keep", label: "Keep current models" },
      { id: "apply", label: `Apply the recommended preset (${effect})` },
    ],
  }];
}

const applyCall = (targets: readonly DoctorTargetId[], scope: string, overwriteModels = false): string =>
  `oc_doctor_apply({ confirm: true, targets: ${JSON.stringify(targets)}${
    overwriteModels ? ", overwriteModels: true" : ""
  }${scope === "all" ? "" : `, scope: "${scope}"`} })`;

/** The calls that follow a "yes" to the preset. */
function presetCalls(report: DoctorReport, targets: DoctorTargetId[]): string {
  const scope = modelsItem(report)?.replaceScope ?? report.scope;
  // One scope covers the whole call, and installs such as makemyclip add an opencode-config write to it.
  if (scope !== report.scope && targets.length > 0) {
    return `${applyCall(targets, report.scope)}, then ${applyCall(["oc-studio-models"], scope, true)}`;
  }
  return applyCall([...targets, "oc-studio-models"], scope, true);
}

/** A direct `oc_doctor` run may be the agent's own check, so it is not consent by itself. */
const DIRECT_RUN_BOUNDS =
  "when to act: follow the instruction below only when the user asked to run the doctor, set up, fix, install or update the environment. For a read-only question (\"what's missing?\") or an internal re-check, report the findings, ask nothing and make no apply call. Do not retry targets that already failed in this session. Delegated specialists report back to the coordinator instead of calling oc_doctor_apply.";

const ENVIRONMENT_TOOLS = DOCTOR_ALL_TARGETS.filter((target) => target !== "retired-tools").length;

export const FULL_SETUP_DIRECTIVE =
  `All ${ENVIRONMENT_TOOLS} environment tools are standard full-setup components — never describe or skip any missing tool as optional or 'installed on demand'.`;

/** The instruction shared by `oc_doctor` and `/oc-doctor`; empty when there is nothing to do. */
export function formatDoctorActionLines(report: DoctorReport, { userCommand = false } = {}): string[] {
  const targets = autoFixableDoctorTargets(report);
  const [group] = buildDoctorChoices(report);
  // `/oc-doctor` states the directive in its own summary rules.
  const bounds = userCommand ? [] : [DIRECT_RUN_BOUNDS, FULL_SETUP_DIRECTIVE];
  if (!group) {
    const goAhead = userCommand ? ", and running the doctor is the user's go-ahead" : "";
    return targets.length === 0 ? [] : [
      ...bounds,
      `apply directly now: ${applyCall(targets, report.scope)}. These are missing, outdated or broken items${goAhead}: call it without asking, only once, then report what was installed or fixed, what failed and what was already OK.`,
    ];
  }
  const roles = modelsItem(report)?.replaceable
    ? " In that question, name the affected roles listed in the report."
    : "";
  return [
    ...bounds,
    `question first: before sending any chat text, invoke the native \`question\` tool. Then ask ONE consolidated question in the user's language, whether to keep the current role models or apply the recommended preset, with the options ${group.options.map((entry) => `${entry.id} = ${entry.label}`).join("; ")}.${roles} Preselect nothing, and never put the question in chat text or wait for a chat reply. If the tool is unavailable, treat it as keep.`,
    `on keep or dismissal: ${targets.length === 0 ? "no apply call" : applyCall(targets, report.scope)}`,
    `on apply: ${presetCalls(report, targets)}`,
    "Make the calls right after the answer, without further confirmation and only once, then report what was installed or fixed, what failed and what was already OK.",
  ];
}
