import type { DoctorItem, DoctorReport, LanguageInstallPlan } from "./doctor-types.js";
import type { HardwareReport } from "./hardware-profile.js";
/** Report line shown while no production language is saved. */
export declare function languageChoiceLines(report: DoctorReport): string[];
export declare function buildLanguageInstallPlan(languages: string[] | undefined, _hardware: HardwareReport | undefined, items: DoctorItem[]): LanguageInstallPlan;
//# sourceMappingURL=language-plan.d.ts.map