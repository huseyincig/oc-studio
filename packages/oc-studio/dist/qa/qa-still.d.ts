import type { QaExpect, QaFileResult, QaFinding } from "./qa-types.js";
export declare function printFindings(path: string, absPath: string, expected?: QaExpect): {
    findings: QaFinding[];
    incomplete: boolean;
};
/** Undefined when the file is a PNG that cannot be read directly, such as an interlaced one. */
export declare function flatPngFindings(path: string, absPath: string): QaFinding[] | undefined;
/** FFmpeg argv that logs the range of every plane of the first frame; alpha is not covered. */
export declare const flatStatsArgs: (absPath: string) => string[];
/**
 * The delivery formats measured through FFmpeg. A format with alpha may hold its picture in the alpha plane
 * alone, so it is not judged.
 */
export declare const canMeasureFlat: (path: string, pixFmt: string | undefined) => boolean;
export declare function flatStatsFindings(path: string, stderr: string): QaFinding[];
/** Warns on the stills whose size differs from the most common one of the set. */
export declare function dimensionFindings(files: QaFileResult[]): Array<{
    path: string;
    finding: QaFinding;
}>;
//# sourceMappingURL=qa-still.d.ts.map