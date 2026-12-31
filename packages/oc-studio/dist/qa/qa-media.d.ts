/** ffprobe/ffmpeg argument building and output parsing for QA checks. */
import type { QaExpect, QaFileResult, QaFinding, QaMediaKind } from "./qa-types.js";
export declare const PLAYLIST_PATTERN: RegExp;
export declare const mediaKindOf: (path: string) => QaMediaKind;
export declare const inputArgs: (absPath: string) => string[];
export declare const probeArgs: (absPath: string) => string[];
export declare function decodeArgs(absPath: string, hasVideo: boolean, hasAudio: boolean): string[];
/**
 * Decodes without detection filters: one frame is enough for a still, an animation needs all of them.
 * Warning level, because FFmpeg reports unsupported features only as warnings.
 */
export declare const imageDecodeArgs: (absPath: string, animated?: boolean) => string[];
/** Formats that can carry transparency; a palette can too, so pal8 is verified by decoding. */
export declare const ALPHA_PIX_FMT: RegExp;
/**
 * Logs a bounding box only for frames holding a non-opaque pixel. The mask is binarized so the
 * threshold holds whether or not the gray range is scaled.
 */
export declare const alphaArgs: (absPath: string, animated: boolean) => string[];
export declare const hasTransparency: (stderr: string) => boolean;
type StreamInfo = Pick<QaFileResult, "width" | "height" | "durationSec" | "fps" | "codec" | "pixFmt" | "hasVideo" | "hasAudio">;
export declare function isAnimatedImage(stdout: string): boolean;
/** Returns undefined when the probe output describes no streams. */
export declare function parseProbe(stdout: string): StreamInfo | undefined;
export declare const blocker: (asset: string, code: string, message: string) => QaFinding;
export declare const warning: (asset: string, code: string, message: string, location?: string) => QaFinding;
export declare function detectionFindings(asset: string, stderr: string): QaFinding[];
/** Missing expected streams and `expect` mismatches. */
export declare function expectationFindings(file: QaFileResult, expected?: QaExpect): QaFinding[];
export {};
//# sourceMappingURL=qa-media.d.ts.map