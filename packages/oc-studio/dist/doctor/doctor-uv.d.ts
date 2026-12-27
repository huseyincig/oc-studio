import { uvBinaryName, uvInstallDir } from "./doctor-probe-helper.js";
import type { DoctorApplyAction, DoctorDeps, DoctorItem, DoctorReport, DoctorTargetId } from "./doctor-types.js";
export { uvBinaryName, uvInstallDir };
/** Targets whose installers can use uv; yt-dlp only on Linux, where winget and Homebrew are not the route. */
export declare const PYTHON_UV_CONSUMERS: readonly DoctorTargetId[];
/** Any existing uv is kept as is; only a broken managed copy is offered for repair. */
export declare function probeUv(deps: DoctorDeps): Promise<DoctorItem>;
export declare function applyUvInstall(deps: DoctorDeps, signal?: AbortSignal): Promise<DoctorApplyAction>;
/** Whether a batch should get uv first although nobody asked for it. */
export declare function shouldAutoInjectUv(selected: ReadonlySet<DoctorTargetId>, before: DoctorReport, explicitTargets: ReadonlySet<DoctorTargetId>): boolean;
/** An unrequested uv is a convenience: its failure must not fail tools that have their own fallback. */
export declare function softenAutoUvFailure(deps: DoctorDeps, action: DoctorApplyAction): Promise<DoctorApplyAction>;
//# sourceMappingURL=doctor-uv.d.ts.map