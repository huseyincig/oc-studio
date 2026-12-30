/** Flattens free text so configured or probed values cannot forge report lines or markers. */
import type { DoctorApplyResult, DoctorReport } from "./doctor-types.js";

const MAX_MARKER_PASSES = 8;

function sanitizeField(value: string): string {
  let clean = value.replace(/[\p{Cc}\p{Cf}\u2028\u2029]+/gu, " ");
  for (let pass = 0; pass < MAX_MARKER_PASSES; pass += 1) {
    const next = clean.replace(/<<<OC_DOCTOR_REPORT_(?:BEGIN|END)>>>/gi, "[marker]");
    if (next === clean) break;
    clean = next;
  }
  return clean;
}

function sanitizeLanguagePlan(plan: NonNullable<DoctorReport["languagePlan"]>): NonNullable<DoctorReport["languagePlan"]> {
  const downloads = (entries: typeof plan.upfrontDownloads) =>
    entries.map((entry) => ({ ...entry, label: sanitizeField(entry.label) }));
  return {
    ...plan,
    languages: plan.languages.map(sanitizeField),
    notes: plan.notes.map(sanitizeField),
    upfrontDownloads: downloads(plan.upfrontDownloads),
    firstUseDownloads: downloads(plan.firstUseDownloads),
  };
}

export function sanitizeReport(report: DoctorReport): DoctorReport {
  const { hardware, languagePlan } = report;
  return {
    ...report,
    ...(hardware
      ? { hardware: { ...hardware, notes: hardware.notes.map(sanitizeField), warnings: hardware.warnings.map(sanitizeField) } }
      : {}),
    ...(languagePlan ? { languagePlan: sanitizeLanguagePlan(languagePlan) } : {}),
    platform: sanitizeField(report.platform) as DoctorReport["platform"],
    workspaceDir: sanitizeField(report.workspaceDir),
    ...(report.capabilityInventoryPath !== undefined
      ? { capabilityInventoryPath: sanitizeField(report.capabilityInventoryPath) }
      : {}),
    ...(report.modelProfilesPath !== undefined
      ? { modelProfilesPath: sanitizeField(report.modelProfilesPath) }
      : {}),
    items: report.items.map((item) => ({
      ...item,
      id: sanitizeField(item.id),
      title: sanitizeField(item.title),
      summary: sanitizeField(item.summary),
      ...(item.version !== undefined ? { version: sanitizeField(item.version) } : {}),
      ...(item.path !== undefined ? { path: sanitizeField(item.path) } : {}),
      ...(item.detail !== undefined ? { detail: sanitizeField(item.detail) } : {}),
      ...(item.hint !== undefined ? { hint: sanitizeField(item.hint) } : {}),
      ...(item.errorCode !== undefined
        ? {
            errorCode: sanitizeField(item.errorCode) as NonNullable<
              DoctorReport["items"][number]["errorCode"]
            >,
          }
        : {}),
      ...(item.installCommand !== undefined
        ? { installCommand: sanitizeField(item.installCommand) }
        : {}),
    })),
    missing: report.missing.map((id) => sanitizeField(id) as typeof id),
    outdated: report.outdated.map((id) => sanitizeField(id) as typeof id),
    warnings: report.warnings.map(sanitizeField),
  };
}

/** Covers the fields an apply result prints; `before` and `after` are not printed as text. */
export function sanitizeApplyResult(result: DoctorApplyResult): DoctorApplyResult {
  const saved = result.productionLanguages;
  return {
    ...result,
    actions: result.actions.map((action) => ({ ...action, message: sanitizeField(action.message) })),
    ...(saved
      ? {
          productionLanguages: {
            ...saved,
            path: sanitizeField(saved.path),
            languages: saved.languages.map(sanitizeField),
            effective: saved.effective.map(sanitizeField),
          },
        }
      : {}),
  };
}
