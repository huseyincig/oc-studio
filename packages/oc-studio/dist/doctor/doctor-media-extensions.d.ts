import type { DoctorInstallStep } from "./doctor-install-catalog.js";
import type { DoctorApplyAction, DoctorDeps, DoctorItem } from "./doctor-types.js";
type NpmCli = "openpencil" | "gltf-transform";
type NpmLibrary = "three" | "echarts" | "katex" | "viz" | "zxing";
export type MediaTarget = NpmCli | NpmLibrary | "earshot" | "clip-onnx" | "deepfilternet" | "rhubarb";
export interface Plan {
    steps: DoctorInstallStep[];
    manualCommand: string;
}
export declare const hint: (target: MediaTarget) => string;
export declare const joinFor: (deps: DoctorDeps, base: string, ...parts: string[]) => string;
export declare function exists(deps: DoctorDeps, candidate: string): boolean;
/** Only the managed prefix is trusted: a client workspace's node_modules is never inspected. */
export declare function managedModule(deps: DoctorDeps, name: string): {
    dir: string;
    version: string;
} | undefined;
/** Classifies an installed version against the tested pin. */
export declare function versioned(target: MediaTarget, label: string, version: string, path: string): DoctorItem;
export declare function pending(target: MediaTarget, optionalState: "not-installed" | "needs-repair" | "update-available", summary: string, path?: string): DoctorItem;
/** No `path`: agents must not run an unverified binary that merely shares the name. */
export declare function unmanagedItem(target: MediaTarget, found: string, summary: string): DoctorItem;
/** A pinned, script-free install into the managed npm prefix. */
export declare function planNpmGlobalInstall(deps: DoctorDeps, target: NpmCli | NpmLibrary | "clip-onnx"): Plan;
export declare const probeOpenPencil: (deps: DoctorDeps) => Promise<DoctorItem>;
export declare const planOpenPencilInstall: (deps: DoctorDeps) => Plan;
export declare const probeGltfTransform: (deps: DoctorDeps) => Promise<DoctorItem>;
export declare const planGltfTransformInstall: (deps: DoctorDeps) => Plan;
export declare const findThree: (deps: DoctorDeps) => {
    dir: string;
    version: string;
} | undefined;
export declare const probeThree: (deps: DoctorDeps) => Promise<DoctorItem>;
export declare const planThreeInstall: (deps: DoctorDeps) => Plan;
export declare const probeECharts: (deps: DoctorDeps) => Promise<DoctorItem>;
export declare const planEChartsInstall: (deps: DoctorDeps) => Plan;
export declare const probeKatex: (deps: DoctorDeps) => Promise<DoctorItem>;
export declare const planKatexInstall: (deps: DoctorDeps) => Plan;
export declare const probeViz: (deps: DoctorDeps) => Promise<DoctorItem>;
export declare const planVizInstall: (deps: DoctorDeps) => Plan;
export declare const probeZxing: (deps: DoctorDeps) => Promise<DoctorItem>;
export declare const planZxingInstall: (deps: DoctorDeps) => Plan;
export declare const earshotVenvDir: (deps: DoctorDeps) => string;
export declare const earshotVenvPython: (deps: DoctorDeps) => string;
export declare const earshotCliPath: (deps: DoctorDeps) => string;
export declare function earshotUnsupported(deps: DoctorDeps): string | undefined;
export declare function probeEarshot(deps: DoctorDeps): Promise<DoctorItem>;
export declare function linkEarshot(deps: DoctorDeps): void;
/** Installs the MIT base package from the pinned source archive. `asset` is overridable for tests only. */
export declare function applyEarshotInstall(deps: DoctorDeps, signal?: AbortSignal, asset?: import("./upstream-manifest.js").UpstreamAsset & Required<import("./upstream-manifest.js").UpstreamAsset>): Promise<DoctorApplyAction>;
export {};
//# sourceMappingURL=doctor-media-extensions.d.ts.map