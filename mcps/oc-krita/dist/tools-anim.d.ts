/** Animation timeline and keyframe MCP tool for oc-krita; frame-sequence export is injected by the export module. */
import type { DocumentSession, JsonObject, KritaAnimationOpKind, ToolContext, ToolDefinition, ToolResult } from "./types.js";
import { type OcKritaRuntime } from "./tools-doc.js";
export declare function validateFrameValue(value: number | undefined, key: string): void;
export declare function framePayload(docId: string, op: KritaAnimationOpKind, data: JsonObject, extra?: Record<string, unknown>): ToolResult;
export type FrameSequenceExporter = (args: JsonObject, context: ToolContext | undefined, session: DocumentSession) => Promise<ToolResult>;
export declare function createAnimTools(runtime: OcKritaRuntime, exportFrameSequence: FrameSequenceExporter): ToolDefinition[];
//# sourceMappingURL=tools-anim.d.ts.map