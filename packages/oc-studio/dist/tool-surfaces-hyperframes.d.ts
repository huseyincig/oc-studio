import type { createCompositionLocator } from "./hyperframes-locator.js";
import type { ToolSurfaceInfo } from "./rpc-tool-surfaces.js";
export declare function hyperframesSurface(status: ToolSurfaceInfo["status"], fields?: Partial<ToolSurfaceInfo>): ToolSurfaceInfo;
/** The snapshot is per workspace, so its running preview may belong to a sibling project. */
export declare function isForeignPreview(surface: ToolSurfaceInfo, targetDir: string | undefined): boolean;
export declare function createHyperframesLifecycle(compositions: ReturnType<typeof createCompositionLocator>): {
    beginProbe: () => number;
    running: (workspace: string, dir: string | undefined) => void;
    stopped: (workspace: string, dir: string) => void;
    survives: (workspace: string, dir: string, answered: boolean, probe: number) => boolean;
    idle: (workspace: string, targetDir: string | undefined, fresh?: boolean) => ToolSurfaceInfo;
};
export declare function buildContextSummary(selection: unknown, context: unknown): string;
//# sourceMappingURL=tool-surfaces-hyperframes.d.ts.map