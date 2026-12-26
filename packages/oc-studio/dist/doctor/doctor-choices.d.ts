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
//# sourceMappingURL=doctor-choices.d.ts.map