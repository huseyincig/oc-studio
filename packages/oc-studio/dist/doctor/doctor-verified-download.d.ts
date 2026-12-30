import type { DoctorApplyAction, DoctorDeps, DoctorTargetId } from "./doctor-types.js";
import type { UpstreamAsset } from "./upstream-manifest.js";
export declare function downloadFailure(target: DoctorTargetId, error: unknown, manual: string): DoctorApplyAction;
/** Size and digest are checked before the bytes reach disk or the extractor. */
export declare function downloadVerified(deps: DoctorDeps, asset: Required<UpstreamAsset>, maxBytes: number, signal?: AbortSignal, allowedHost?: (host: string) => boolean): Promise<Buffer>;
export declare function writeExecutable(deps: DoctorDeps, path: string, data: Buffer): void;
//# sourceMappingURL=doctor-verified-download.d.ts.map