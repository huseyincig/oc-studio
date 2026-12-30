import type { DoctorReport, DoctorTargetId } from "./doctor-types.js";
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
/** Every missing, outdated or broken tool that `oc_doctor_apply` can act on. */
export declare function autoFixableDoctorTargets(report: DoctorReport): DoctorTargetId[];
export declare function buildDoctorChoices(report: DoctorReport): DoctorChoiceGroup[];
export declare const FULL_SETUP_DIRECTIVE: string;
/** The instruction shared by `oc_doctor` and `/oc-doctor`; empty when there is nothing to do. */
export declare function formatDoctorActionLines(report: DoctorReport, { userCommand }?: {
    userCommand?: boolean | undefined;
}): string[];
//# sourceMappingURL=doctor-choices.d.ts.map