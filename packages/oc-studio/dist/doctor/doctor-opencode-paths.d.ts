import { posix, win32 } from "node:path";
import type { DoctorDeps, DoctorScope } from "./doctor-types.js";
export declare function isWithinRoot(api: typeof posix | typeof win32, root: string, target: string): boolean;
export declare function isProjectConfigPathConfined(deps: DoctorDeps, candidatePath: string): boolean;
/** Lists project/global opencode.json(c) candidates in stable order for the chosen scope. */
export declare function opencodeConfigCandidates(deps: DoctorDeps, scope: DoctorScope): {
    project: string[];
    global: string[];
};
/** True when the selected config path is one of the project-local config candidates. */
export declare function isProjectConfigPath(deps: DoctorDeps, candidatePath: string): boolean;
/** Selects the file `opencode-config` patches: existing project, else existing global, else project default. */
export declare function selectOpenCodeConfigPath(deps: DoctorDeps, scope: DoctorScope): string;
//# sourceMappingURL=doctor-opencode-paths.d.ts.map