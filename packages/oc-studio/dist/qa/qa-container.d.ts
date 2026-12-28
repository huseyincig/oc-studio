import type { QaFinding } from "./qa-types.js";
export declare const isContainer: (path: string) => boolean;
/** A sound container is still unverified: a signature is not a visual render. */
export declare function checkContainer(absPath: string, path: string): {
    findings: QaFinding[];
    incomplete: boolean;
};
//# sourceMappingURL=qa-container.d.ts.map