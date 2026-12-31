import type { ToolDefinition } from "./types.js";
import type { OcInkscapeRuntime } from "./tools-doc.js";
/** Embed an sRGB chunk in a freshly exported PNG via a same-directory temp file + rename (never follows a symlink target). */
export declare function embedPngSrgbChunk(filePath: string): void;
/** Build preview and export tools bound to one runtime. */
export declare function createExportTools(runtime: OcInkscapeRuntime): ToolDefinition[];
//# sourceMappingURL=tools-export.d.ts.map