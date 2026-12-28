import type { DoctorReport } from "./doctor-types.js";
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
export declare function buildDoctorChoices(report: DoctorReport): DoctorChoiceGroup[];
/** The instruction and groups shared by `oc_doctor` and `/oc-doctor`; empty when there is nothing to choose. */
export declare function formatDoctorChoiceLines(report: DoctorReport): string[];
//# sourceMappingURL=doctor-choices.d.ts.map